/**
 * Workspace-scoped kanban boards over the Host storage domain.
 *
 * The service owns the durable board, the column gates, and the fractional
 * rank arithmetic; the browser reaches it only through the generated Remote
 * face. Every mutation serializes per workspace, so two agents and a human
 * moving cards at once cannot interleave a read-modify-write.
 * @module @deepseek-ai/dsh-kanban
 */

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
// Type-only plus the brand constructor: resolves a workspace identity to its repository path.
import { WorkspaceId } from '@deepseek-ai/dsh-workspace'
// Type-only: pulls the `ctx.fs` Context merge used to read documents.
import type {} from '@deepseek-ai/dsh-fs'
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import {
  assertEntry,
  columnCards,
  emptyBoard,
  KanbanViolation,
  needsRebalance,
  newCard,
  nowInstant,
  orderBetween,
  rebalanced,
} from './domain.ts'
import type { KanbanIssue } from './domain.ts'
import { descends, isDocument, scanDocument } from './docs-scan.ts'
import type { DocFinding } from './docs-scan.ts'
import { kanbanDomain } from './storage.ts'
import { COLUMN_IDS, COLUMN_TITLES, WIP_TOTAL } from './types.ts'
import type {
  AcceptanceItem,
  BoardRecord,
  BoardRequest,
  BoardView,
  Card,
  CardResult,
  ColumnId,
  ColumnView,
  CreateCardRequest,
  DeleteCardRequest,
  DeleteCardResult,
  MoveCardRequest,
  ScanBrowseRequest,
  ScanBrowseResult,
  ScanDocsRequest,
  ScanDocsResult,
  ScanScope,
  SourceRef,
  UpdateCardRequest,
} from './types.ts'

export type * from './types.ts'
export { KanbanViolation } from './domain.ts'
export type { KanbanIssue } from './domain.ts'
export { COLUMN_IDS, COLUMN_TITLES, WIP_PER_ASSIGNEE, WIP_TOTAL } from './types.ts'
export { kanbanDomain } from './storage.ts'

/** Documents one scan reads before it stops, so a huge repository cannot stall the board. */
const DEFAULT_SCAN_FILES = 200

/** Board title a workspace starts with; a later phase may read it from the repo. */
const DEFAULT_BOARD_NAME = 'Project board'

declare module '@deepseek-ai/cordis' {
  interface Context {
    kanban: KanbanService
  }
}

/** One workspace's durable board and the gates that guard it (`ctx.kanban`). */
export class KanbanService extends TypertRemoteService {
  static inject = ['storageDomain', 'workspaceRegistry', 'fs']

  /** Opened domain handle; absent until `[Service.init]` completes. */
  private domain?: Domain<typeof kanbanDomain>

  /** Per-workspace mutation chains, so concurrent moves apply one at a time. */
  private readonly chains = new Map<string, Promise<unknown>>()

  /**
   * @param ctx - Context of the service's plugin.
   */
  constructor(ctx: Context) {
    super(ctx, 'kanban')
  }

  /** Open the kanban domain and release it with this plugin. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(kanbanDomain)
    this.domain = domain
    this.ctx.effect(() => async () => {
      this.chains.clear()
      await domain.close()
    })
  }

  /**
   * Read one workspace's board.
   * @param request - the workspace to read.
   * @returns the board as it renders; a workspace with no board reads empty and writes nothing.
   */
  @Remote('board')
  board(request: BoardRequest): Promise<BoardView> {
    const workspaceId = this.workspaceIdOf(request.workspaceId)
    return this.serial(workspaceId, () => Promise.resolve(this.view(workspaceId)))
  }

  /**
   * Create one card.
   * @param request - the card to create; omitted fields take their defaults.
   * @returns the stored card.
   * @throws {RemoteError} `gateway/bad-request` when the request or the target column's gate refuses it.
   */
  @Remote('createCard')
  createCard(request: CreateCardRequest): Promise<CardResult> {
    const workspaceId = this.workspaceIdOf(request.workspaceId)
    return this.serial(workspaceId, () => this.guarded(async () => {
      const now = nowInstant()
      const board = this.boardOrEmpty(workspaceId, now)
      const column = request.column ?? 'backlog'
      const order = orderBetween(lastRank(board.cards, column), undefined)
      const assignee = request.assignee
      const card = newCard({
        id: randomUUID(),
        title: this.titleOf(request.title),
        description: request.description ?? '',
        kind: request.kind ?? 'task',
        column,
        acceptance: this.acceptanceOf(request.acceptance ?? []),
        labels: this.labelsOf(request.labels ?? []),
        order,
        ...(assignee === undefined ? {} : { assignee }),
      }, now)
      assertEntry(card, board.cards)
      await this.persist(board, [...board.cards, card], now)
      return { card }
    }))
  }

  /**
   * Replace the mutable fields of one card. Omitted fields stay unchanged.
   * @param request - the card and its new field values.
   * @returns the stored card.
   * @throws {RemoteError} `gateway/bad-request` when the card is unknown or a gate refuses the result.
   */
  @Remote('updateCard')
  updateCard(request: UpdateCardRequest): Promise<CardResult> {
    const workspaceId = this.workspaceIdOf(request.workspaceId)
    return this.serial(workspaceId, () => this.guarded(async () => {
      const now = nowInstant()
      const board = this.boardOrFail(workspaceId)
      const existing = this.cardOf(board, request.cardId)
      const others = board.cards.filter(card => card.id !== existing.id)
      const next = this.applied(existing, request, now)
      assertEntry(next, others)
      await this.persist(board, [...others, next], now)
      return { card: next }
    }))
  }

  /**
   * Move one card into a column, optionally in front of another card.
   * Leaving Blocked clears the blocked reason, so re-entering it argues afresh.
   * @param request - the card, its target column, and its landing neighbour.
   * @returns the stored card.
   * @throws {RemoteError} `gateway/bad-request` when the card is unknown or the target gate refuses it.
   */
  @Remote('moveCard')
  moveCard(request: MoveCardRequest): Promise<CardResult> {
    const workspaceId = this.workspaceIdOf(request.workspaceId)
    return this.serial(workspaceId, () => this.guarded(async () => {
      const now = nowInstant()
      const board = this.boardOrFail(workspaceId)
      const existing = this.cardOf(board, request.cardId)
      const target = request.column
      const candidate = this.moving(existing, target, now)
      const others = board.cards.filter(card => card.id !== existing.id)
      assertEntry(candidate, others)
      const column = columnCards(others, target)
      const position = this.positionOf(column, request.beforeId)
      const ordered = this.ranked(column, position)
      const moved: Card = {
        ...candidate,
        order: orderBetween(ordered[position - 1]?.order, ordered[position]?.order),
      }
      const ranks = new Map(ordered.map(card => [card.id, card.order]))
      const cards = others.map((card) => {
        const order = ranks.get(card.id)
        return order === undefined ? card : { ...card, order }
      })
      await this.persist(board, [...cards, moved], now)
      return { card: moved }
    }))
  }

  /**
   * Read the workspace's own documents into Backlog candidates.
   *
   * A candidate carries the path, heading, and line it was read from. Asking
   * again is safe: a finding whose source path and title are already on a
   * card updates that card's `sourceRef` (line and heading drift) instead of
   * creating a second one, and a card whose source no longer yields a finding
   * is reported as vanished rather than deleted — the board never destroys
   * work an agent or a person may have advanced.
   * @param request - the workspace whose documents to read.
   * @returns the findings, the cards created, updated, and vanished.
   * @throws {RemoteError} `gateway/bad-request` when the workspace is unknown.
   */
  @Remote('scanDocs')
  scanDocs(request: ScanDocsRequest): Promise<ScanDocsResult> {
    const workspaceId = this.workspaceIdOf(request.workspaceId)
    return this.serial(workspaceId, () => this.guarded(async () => {
      const root = this.rootOf(workspaceId)
      const documents = await this.documents(root, request.maxFiles ?? DEFAULT_SCAN_FILES, request.scope)
      const now = nowInstant()
      const board = this.boardOrEmpty(workspaceId, now)
      const findings: DocFinding[] = []
      for (const path of documents) {
        const text = await this.readOrSkip(root, path)
        if (text === undefined) continue
        findings.push(...scanDocument(path, text))
      }

      const key = (path: string, title: string): string => `${path}\u0000${title}`
      const existing = new Map<string, Card>()
      for (const card of board.cards) {
        if (card.sourceRef !== undefined) existing.set(key(card.sourceRef.path, card.title), card)
      }

      const created: string[] = []
      const updated: string[] = []
      const keep = new Set<string>()
      let cards = [...board.cards]
      for (const finding of findings) {
        const found = existing.get(key(finding.path, finding.title))
        const ref = { path: finding.path, ...finding.heading === undefined ? {} : { heading: finding.heading }, line: finding.line }
        if (found === undefined) {
          const order = orderBetween(lastRank(cards, 'backlog'), undefined)
          const card = newCard({
            id: randomUUID(),
            title: finding.title,
            description: '',
            kind: 'doc',
            column: 'backlog',
            acceptance: [],
            labels: ['docs'],
            order,
            origin: 'docs',
          }, now)
          const withRef: Card = { ...card, sourceRef: ref }
          cards = [...cards, withRef]
          created.push(withRef.id)
          keep.add(withRef.id)
          continue
        }
        keep.add(found.id)
        const previous = found.sourceRef as SourceRef
        const drifted = previous.line !== ref.line || previous.heading !== ref.heading
        if (drifted) {
          cards = cards.map(card => card.id === found.id ? { ...card, sourceRef: ref, updatedAt: now } : card)
          updated.push(found.id)
        }
      }
      const vanished = board.cards
        .filter(card => card.sourceRef !== undefined && !keep.has(card.id))
        .map(card => card.id)

      if (created.length > 0 || updated.length > 0) await this.persist(board, cards, now)
      return { findings, created, updated, vanished, documentsScanned: documents.length, root }
    }))
  }

  /**
   * List one directory level of the workspace, so the board can offer a scope.
   * @param request - the workspace and repository-relative directory to list.
   * @returns the entries that level holds, directories first then documents.
   * @throws {RemoteError} `gateway/bad-request` when the workspace or the directory is unknown.
   */
  @Remote('browseDocs')
  browseDocs(request: ScanBrowseRequest): Promise<ScanBrowseResult> {
    const workspaceId = this.workspaceIdOf(request.workspaceId)
    return this.guarded(async () => {
      const root = this.rootOf(workspaceId)
      const relative = (request.path ?? '').replace(/^\/+|\/+$/gu, '')
      const listing = await this.ctx.fs.resolve(relative === '' ? root : join(root, relative), { cwd: root })
        .then(target => this.ctx.fs.listDir(target))
        .catch(() => undefined)
      if (listing === undefined) {
        throw this.badRequest(`kanban: cannot read '${relative === '' ? '.' : relative}' in this workspace`)
      }
      const entries = listing
        .filter(entry => entry.type === 'file' || entry.type === 'directory')
        .map((entry) => {
          const path = relative === '' ? entry.name : `${relative}/${entry.name}`
          const directory = entry.type === 'directory'
          return {
            path,
            name: entry.name,
            type: directory ? 'directory' as const : 'file' as const,
            document: !directory && isDocument(path),
          }
        })
        .filter(entry => entry.type === 'directory' ? descends(entry.name) : entry.document)
        .sort((left, right) => left.type === right.type
          ? left.name.localeCompare(right.name)
          : left.type === 'directory' ? -1 : 1)
      return { path: relative, entries }
    })
  }

  /** Repository-relative Markdown files to read, breadth-first under the scan roots. */
  private async documents(root: string, limit: number, scope: ScanScope = { kind: 'repository' }): Promise<readonly string[]> {
    if (scope.kind === 'files') {
      return scope.paths.filter(path => isDocument(path)).slice(0, limit).sort((left, right) => left.localeCompare(right))
    }
    const start = scope.kind === 'directory' ? scope.path.replace(/^\/+|\/+$/gu, '') : ''
    const collected: string[] = []
    const queue: string[] = [start]
    while (queue.length > 0 && collected.length < limit) {
      const relative = queue.shift() as string
      const listing = await this.ctx.fs.resolve(relative === '' ? root : relative, { cwd: root })
        .then(target => this.ctx.fs.listDir(target))
        .catch(() => undefined)
      if (listing === undefined) continue
      for (const entry of listing) {
        const path = relative === '' ? entry.name : `${relative}/${entry.name}`
        if (entry.type === 'directory') {
          if (descends(entry.name)) queue.push(path)
          continue
        }
        if (isDocument(path) && collected.length < limit) collected.push(path)
      }
    }
    return collected.sort((left, right) => left.localeCompare(right))
  }

  /** The absolute directory a workspace's board belongs to. */
  private rootOf(workspaceId: string): string {
    const workspace = this.ctx.workspaceRegistry.get(WorkspaceId(workspaceId))
    if (workspace === undefined) {
      throw this.badRequest(`kanban: no workspace '${workspaceId}' to read documents from`)
    }
    return workspace.path
  }

  /** One document's text, or undefined when it cannot be read. */
  private async readOrSkip(root: string, path: string): Promise<string | undefined> {
    return this.ctx.fs.resolve(path, { cwd: root })
      .then(target => this.ctx.fs.readText(target))
      .catch(() => undefined)
  }

  /**
   * Remove one card.
   * @param request - the card to remove.
   * @returns the deletion acknowledgement.
   * @throws {RemoteError} `gateway/bad-request` when the card is unknown.
   */
  @Remote('deleteCard')
  deleteCard(request: DeleteCardRequest): Promise<DeleteCardResult> {
    const workspaceId = this.workspaceIdOf(request.workspaceId)
    return this.serial(workspaceId, () => this.guarded(async () => {
      const now = nowInstant()
      const board = this.boardOrFail(workspaceId)
      const existing = this.cardOf(board, request.cardId)
      await this.persist(board, board.cards.filter(card => card.id !== existing.id), now)
      return { deleted: true as const }
    }))
  }

  /** The persisted board table, or a loud failure when `[Service.init]` never ran. */
  private table(): KvTable<string, BoardRecord> {
    if (this.domain === undefined) {
      throw new RemoteError('gateway/internal', 'kanban: the storage domain is not open', {})
    }
    return this.domain.table('boards')
  }

  /** One workspace's stored board, or the empty board a first read shows. */
  private boardOrEmpty(workspaceId: string, now: string): BoardRecord {
    return this.table().get(workspaceId) ?? emptyBoard(workspaceId, DEFAULT_BOARD_NAME, now)
  }

  /** One workspace's stored board; a mutation cannot invent one. */
  private boardOrFail(workspaceId: string): BoardRecord {
    const board = this.table().get(workspaceId)
    if (board === undefined) {
      throw this.badRequest('kanban: this workspace has no board yet')
    }
    return board
  }

  /** One card of a board, or a refusal naming the unknown identity. */
  private cardOf(board: BoardRecord, cardId: string): Card {
    const card = board.cards.find(candidate => candidate.id === cardId)
    if (card === undefined) throw this.badRequest(`kanban: no card '${cardId}' on this board`)
    return card
  }

  /** Render one board, grouping its cards into the seven fixed columns. */
  private view(workspaceId: string): BoardView {
    const board = this.boardOrEmpty(workspaceId, nowInstant())
    const columns = COLUMN_IDS.map((id): ColumnView => ({
      id,
      title: COLUMN_TITLES[id],
      cards: columnCards(board.cards, id),
      ...(id === 'in-progress' ? { wipLimit: WIP_TOTAL } : {}),
    }))
    return { workspaceId, name: board.name, columns, updatedAt: board.updatedAt }
  }

  /** Apply an update request onto one card, field by field. */
  private applied(existing: Card, request: UpdateCardRequest, now: string): Card {
    const { blockedReason: previousReason, ...rest } = existing
    const assignee = request.assignee
    const reason = request.blockedReason === undefined
      ? previousReason
      : this.textOf(request.blockedReason, 'card.blockedReason')
    return {
      ...rest,
      ...(request.title === undefined ? {} : { title: this.titleOf(request.title) }),
      ...(request.description === undefined ? {} : { description: request.description }),
      ...(request.acceptance === undefined ? {} : { acceptance: this.acceptanceOf(request.acceptance) }),
      ...(request.labels === undefined ? {} : { labels: this.labelsOf(request.labels) }),
      ...(reason === undefined ? {} : { blockedReason: reason }),
      ...(assignee === undefined ? {} : { assignee }),
      ...(request.links === undefined ? {} : { links: { ...existing.links, ...request.links } }),
      updatedAt: now,
    }
  }

  /** Build the card as it enters a column, clearing a stale blocked reason on the way out. */
  private moving(existing: Card, target: ColumnId, now: string): Card {
    const { blockedReason: previousReason, ...rest } = existing
    return {
      ...rest,
      column: target,
      ...(target === 'blocked' || previousReason === undefined ? {} : { blockedReason: previousReason }),
      updatedAt: now,
      movedAt: now,
    }
  }

  /** Index in the target column a moved card lands at. */
  private positionOf(column: readonly Card[], beforeId: string | undefined): number {
    if (beforeId === undefined) return column.length
    const index = column.findIndex(card => card.id === beforeId)
    if (index < 0) {
      throw this.badRequest(`kanban: '${beforeId}' is not a card of the target column`)
    }
    return index
  }

  /** The target column with fresh ranks when the insertion gap is exhausted. */
  private ranked(column: readonly Card[], position: number): readonly Card[] {
    if (!needsRebalance(column[position - 1]?.order, column[position]?.order)) return column
    const ranks = rebalanced(column)
    return column.map(card => ({ ...card, order: ranks.get(card.id) as number }))
  }

  /** Replace the stored board with the given card set. */
  private async persist(board: BoardRecord, cards: readonly Card[], now: string): Promise<void> {
    const next: BoardRecord = { ...board, cards, updatedAt: now }
    const table = this.table()
    if (table.get(board.workspaceId) === undefined) {
      await table.put(board.workspaceId, next)
      return
    }
    await table.update(board.workspaceId, () => next)
  }

  /** Run one job on the workspace's mutation chain. */
  private serial<T>(workspaceId: string, job: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(workspaceId) ?? Promise.resolve()
    const next = previous.then(job, job)
    this.chains.set(workspaceId, next.then(() => undefined, () => undefined))
    return next
  }

  /** Translate a gate refusal into the Remote failure the browser receives. */
  private async guarded<T>(job: () => Promise<T>): Promise<T> {
    try {
      return await job()
    } catch (error: unknown) {
      if (error instanceof KanbanViolation) {
        throw new RemoteError('gateway/bad-request', error.message, { issues: error.issues })
      }
      throw error
    }
  }

  /** One refused request, with the rules it failed. */
  private badRequest(message: string, issues: readonly KanbanIssue[] = []): RemoteError<'gateway/bad-request'> {
    return new RemoteError('gateway/bad-request', message, issues.length === 0 ? {} : { issues })
  }

  /** Validate the workspace identity a request addresses. */
  private workspaceIdOf(value: string): string {
    return this.textOf(value, 'request.workspaceId')
  }

  /** Trim and validate a required non-empty text field. */
  private textOf(value: string, path: string): string {
    const text = value.trim()
    if (text.length === 0) throw this.badRequest(`kanban: ${path} must not be empty`)
    return text
  }

  /** Validate a card title, storing it without surrounding whitespace. */
  private titleOf(value: string): string {
    return this.textOf(value, 'card.title')
  }

  /** Validate acceptance criteria, storing each text trimmed. */
  private acceptanceOf(value: readonly AcceptanceItem[]): readonly AcceptanceItem[] {
    return value.map(item => ({
      text: this.textOf(item.text, 'card.acceptance[].text'),
      done: item.done,
    }))
  }

  /** Validate labels, storing each trimmed. */
  private labelsOf(value: readonly string[]): readonly string[] {
    return value.map(label => this.textOf(label, 'card.labels[]'))
  }
}

/** The loader entry point: the Cordis service this plugin activates. */
export default KanbanService

/** Rank of the last card in one column, absent when the column is empty. */
function lastRank(cards: readonly Card[], column: ColumnId): number | undefined {
  const ordered = columnCards(cards, column)
  return ordered[ordered.length - 1]?.order
}
