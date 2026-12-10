/**
 * The board's only door to the Host: every read and mutation of the kanban
 * Remote face goes through here, so no presentation component ever holds a
 * transport call or a Cordis context.
 */

import type { StoreInstance } from '@deepseek-ai/dsh-client-store'
import type { SessionChoice } from './StartSessionDialog.tsx'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type {
  AcceptanceItem, BoardView, CardResult, ColumnId, CreateCardRequest, DeleteCardRequest,
  DeleteCardResult, MoveCardRequest, ScanBrowseEntry, ScanBrowseRequest, ScanBrowseResult,
  ScanDocsRequest, ScanDocsResult, ScanScope, UpdateCardRequest,
} from 'dsh-kanban/client'
import type { IssueSourceStatus, MirrorIssuesResult } from 'dsh-kanban-controller/client'
import type { KanbanActions, KanbanState } from './store.ts'

/** How one mutation settled: success carries nothing, failure carries the Host's sentence. */
export type KanbanOutcome = { readonly ok: true } | { readonly ok: false; readonly message: string }

/** The fields a create or edit form produces. */
export interface CardDraft {
  readonly title: string
  readonly description: string
  readonly acceptance: readonly AcceptanceItem[]
  readonly blockedReason: string
  readonly column: ColumnId
}

/** Transport operations, supplied by the plugin's apply so this module stays pure. */
export interface BoardDependencies {
  readonly read: (workspaceId: string) => Promise<RemoteResult<BoardView>>
  readonly create: (request: CreateCardRequest) => Promise<RemoteResult<CardResult>>
  readonly update: (request: UpdateCardRequest) => Promise<RemoteResult<CardResult>>
  readonly move: (request: MoveCardRequest) => Promise<RemoteResult<CardResult>>
  readonly remove: (request: DeleteCardRequest) => Promise<RemoteResult<DeleteCardResult>>
  readonly scan: (request: ScanDocsRequest) => Promise<RemoteResult<ScanDocsResult>>
  readonly browse: (request: ScanBrowseRequest) => Promise<RemoteResult<ScanBrowseResult>>
  readonly issueSource: (request: { readonly workspaceId: string }) => Promise<RemoteResult<IssueSourceStatus>>
  readonly mirror: (request: { readonly workspaceId: string }) => Promise<RemoteResult<MirrorIssuesResult>>
}

/** What one issue-mirror attempt reports back to the page. */
export interface MirrorOutcome {
  /** The source state after the attempt, so the page can keep showing why it is off. */
  readonly source: IssueSourceStatus
  /** Cards created, refreshed, and issues no longer open. */
  readonly created: number
  readonly updated: number
  readonly closed: number
}

/** Two results: the mirror outcome when it ran, or the source state that stopped it. */
export type SyncOutcome =
  | { readonly ok: true; readonly result: MirrorOutcome }
  | { readonly ok: false; readonly message: string; readonly source?: IssueSourceStatus }

/** Callbacks injected into the board page. */
export interface KanbanFace {
  readonly refresh: () => Promise<void>
  readonly selectWorkspace: (workspaceId: string) => Promise<void>
  readonly createCard: (draft: CardDraft) => Promise<KanbanOutcome>
  readonly updateCard: (cardId: string, draft: CardDraft) => Promise<KanbanOutcome>
  readonly moveCard: (cardId: string, column: ColumnId, beforeId?: string) => Promise<KanbanOutcome>
  readonly deleteCard: (cardId: string) => Promise<KanbanOutcome>
  /** Read the workspace's documents into Backlog candidates; safe to repeat. */
  readonly scanDocs: (scope?: ScanScope) => Promise<KanbanOutcome>
  /** List one directory level so the scope chooser can offer folders and files. */
  readonly browseDocs: (path?: string) => Promise<readonly ScanBrowseEntry[] | undefined>
  /** Report whether this workspace's GitHub issues can be read, and why not. */
  readonly issueSource: () => Promise<IssueSourceStatus | undefined>
  /** Mirror this workspace's open issues onto the board. */
  readonly syncIssues: () => Promise<SyncOutcome>
  /** Open sessions the operator may hand a card to. */
  readonly sessions: (boardWorkspaceId: string | null) => readonly SessionChoice[]
  /**
   * Put a card's prompt in a composer. A new session is created; an existing
   * one is opened and receives the text appended. Nothing is sent.
   */
  readonly prepareSession: (target: string | undefined, prompt: string) => Promise<KanbanOutcome>
}

/** What the plugin wires into the page. */
export interface KanbanBoardSource {
  readonly face: KanbanFace
}

/** Navigation and session facts the plugin owns, supplied by `apply`. */
export interface SessionDependencies {
  readonly list: (boardWorkspaceId: string | null) => readonly SessionChoice[]
  readonly prepare: (target: string | undefined, prompt: string) => Promise<KanbanOutcome>
}

/** Refusal sentence carried out of a failed Remote call. */
function messageOf<T>(result: RemoteResult<T>): string {
  return result.ok ? '' : result.error.message
}

/** The draft's blocked reason, absent when the form left it empty. */
function reasonOf(draft: CardDraft): { readonly blockedReason?: string } {
  const reason = draft.blockedReason.trim()
  return reason.length === 0 ? {} : { blockedReason: reason }
}

/**
 * Build the board's callbacks over an instance of the viewing store.
 * @param instance - the store instance the page renders from.
 * @param deps - the Remote operations.
 * @returns the injected face and the localized-entry label.
 */
/**
 * Build the page's face over one store instance.
 * @param instance - the board store this panel renders from.
 * @param deps - transport operations from the plugin's apply.
 * @param session - session listing and preparation owned by the plugin.
 * @returns the face the page calls.
 */
export function createBoardSource(
  instance: StoreInstance<KanbanState, KanbanActions>,
  deps: BoardDependencies,
  session: SessionDependencies,
): KanbanBoardSource {
  /** Read one workspace's board into the store. */
  const read = async (workspaceId: string): Promise<void> => {
    instance.actions.loading()
    const result = await deps.read(workspaceId)
    if (result.ok) instance.actions.loaded(result.value)
    else instance.actions.failed(result.error.message)
  }

  /** Re-read after a settled mutation, so the page never renders a guess. */
  const settled = async (): Promise<void> => {
    const workspaceId = instance.getSnapshot().workspaceId
    if (workspaceId !== null) await read(workspaceId)
  }

  /** The workspace a mutation addresses; a mutation without one is unaddressable. */
  const current = (): string | null => instance.getSnapshot().workspaceId

  const face: KanbanFace = {
    refresh: async () => { await settled() },
    sessions: boardWorkspaceId => session.list(boardWorkspaceId),
    prepareSession: async (target, prompt) => session.prepare(target, prompt),
    selectWorkspace: async (workspaceId: string) => {
      instance.actions.selectWorkspace(workspaceId)
      await read(workspaceId)
    },
    createCard: async (draft: CardDraft): Promise<KanbanOutcome> => {
      const workspaceId = current()
      if (workspaceId === null) return { ok: false, message: 'no workspace selected' }
      const result = await deps.create({
        workspaceId,
        title: draft.title,
        description: draft.description,
        acceptance: draft.acceptance,
        column: draft.column,
        ...reasonOf(draft),
      })
      if (!result.ok) return { ok: false, message: messageOf(result) }
      await settled()
      return { ok: true }
    },
    updateCard: async (cardId: string, draft: CardDraft): Promise<KanbanOutcome> => {
      const workspaceId = current()
      if (workspaceId === null) return { ok: false, message: 'no workspace selected' }
      const result = await deps.update({
        workspaceId,
        cardId,
        title: draft.title,
        description: draft.description,
        acceptance: draft.acceptance,
        ...reasonOf(draft),
      })
      if (!result.ok) return { ok: false, message: messageOf(result) }
      await settled()
      return { ok: true }
    },
    moveCard: async (cardId: string, column: ColumnId, beforeId?: string): Promise<KanbanOutcome> => {
      const workspaceId = current()
      if (workspaceId === null) return { ok: false, message: 'no workspace selected' }
      const result = await deps.move({ workspaceId, cardId, column, ...beforeId === undefined ? {} : { beforeId } })
      if (!result.ok) return { ok: false, message: messageOf(result) }
      await settled()
      return { ok: true }
    },
    scanDocs: async (scope?: ScanScope): Promise<KanbanOutcome> => {
      const workspaceId = current()
      if (workspaceId === null) return { ok: false, message: 'no workspace selected' }
      const result = await deps.scan({ workspaceId, ...scope === undefined ? {} : { scope } })
      if (!result.ok) return { ok: false, message: messageOf(result) }
      await settled()
      return { ok: true }
    },
    issueSource: async (): Promise<IssueSourceStatus | undefined> => {
      const workspaceId = current()
      if (workspaceId === null) return undefined
      const result = await deps.issueSource({ workspaceId })
      return result.ok ? result.value : undefined
    },
    syncIssues: async (): Promise<SyncOutcome> => {
      const workspaceId = current()
      if (workspaceId === null) return { ok: false, message: 'no workspace selected' }
      const source = await deps.issueSource({ workspaceId })
      if (source.ok && source.value.kind !== 'ready') {
        return { ok: false, message: source.value.reason, source: source.value }
      }
      const result = await deps.mirror({ workspaceId })
      if (!result.ok) return { ok: false, message: messageOf(result) }
      await settled()
      return {
        ok: true,
        result: {
          source: result.value.source,
          created: result.value.created.length,
          updated: result.value.updated.length,
          closed: result.value.closed.length,
        },
      }
    },
    browseDocs: async (path?: string): Promise<readonly ScanBrowseEntry[] | undefined> => {
      const workspaceId = current()
      if (workspaceId === null) return undefined
      const result = await deps.browse({ workspaceId, ...path === undefined ? {} : { path } })
      return result.ok ? result.value.entries : undefined
    },
    deleteCard: async (cardId: string): Promise<KanbanOutcome> => {
      const workspaceId = current()
      if (workspaceId === null) return { ok: false, message: 'no workspace selected' }
      const result = await deps.remove({ workspaceId, cardId })
      if (!result.ok) return { ok: false, message: messageOf(result) }
      await settled()
      return { ok: true }
    },
  }

  return { face }
}
