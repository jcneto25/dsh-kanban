/**
 * The GitHub issue source for the kanban board.
 *
 * A composing service: it reads the repository a workspace belongs to, asks
 * `gh` for its open issues, and mirrors them onto the board through
 * `ctx.kanban`. The board itself still owns the cards and the column gates;
 * this package owns only the conversation with GitHub.
 *
 * The source reports why it cannot work instead of failing quietly: a missing
 * `gh`, a logged-out `gh`, a repository with no GitHub remote, and a `gh`
 * refusal are four different sentences for the operator.
 * @module @deepseek-ai/dsh-api-kanban-controller
 */

import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from 'dsh-kanban'
// Type-only: pulls the `ctx.subprocess` Context merge used to run gh.
import type {} from '@deepseek-ai/dsh-subprocess'
import { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { columnFor, mirrors, parseIssueList, repositorySlug } from './issues.ts'
import type { IssueRecord, IssueSourceRequest, IssueSourceStatus, MirrorIssuesRequest, MirrorIssuesResult } from './types.ts'

export type * from './types.ts'
export { columnFor, mirrors, parseIssueList, repositorySlug } from './issues.ts'

/** Issues one mirror pass reads when the request names no cap. */
const DEFAULT_MAX_ISSUES = 100

/** Milliseconds one `gh` invocation may take before it is killed. */
const DEFAULT_TIMEOUT_MS = 20_000

/** Plugin configuration. */
export interface Config {
  /** Path of the `gh` executable. */
  readonly ghPath?: string
  /** Cap on issues read in one pass. */
  readonly maxIssues?: number
  /** Milliseconds a `gh` invocation may take. */
  readonly timeoutMs?: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The GitHub issue source the board mirrors from. */
    kanbanIssues: KanbanIssuesService
  }
}

/** One `gh` outcome: its stdout, or why it did not answer. */
type GhRun =
  | { readonly ok: true; readonly stdout: string }
  | { readonly ok: false; readonly reason: string }

/** The GitHub issue source (`ctx.kanbanIssues`). */
export class KanbanIssuesService extends TypertRemoteService {
  static inject = ['kanban', 'workspaceRegistry', 'subprocess']

  static Config: z<Config> = z.object({
    ghPath: z.string(),
    maxIssues: z.natural(),
    timeoutMs: z.natural(),
  })

  private readonly ghPath: string
  private readonly maxIssues: number
  private readonly timeoutMs: number

  /**
   * @param ctx - Context of this plugin.
   * @param config - executable path and limits.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'kanbanIssues', { namespace: 'kanbanIssues' })
    this.ghPath = config.ghPath ?? 'gh'
    this.maxIssues = config.maxIssues ?? DEFAULT_MAX_ISSUES
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  /**
   * Report whether one workspace's issues can be read, and why not when not.
   * @param request - the workspace to inspect.
   * @returns the source status; never throws for an unavailable source.
   */
  @Remote('source')
  async source(request: IssueSourceRequest): Promise<IssueSourceStatus> {
    const root = this.rootOf(request.workspaceId)
    if (root === undefined) {
      return { kind: 'no-repository', reason: `kanban: no workspace '${request.workspaceId}'` }
    }
    return this.probe(root)
  }

  /**
   * Mirror one workspace's open issues onto its board.
   *
   * Pull, one way. The board never closes an issue and never writes to the
   * repository. A card already mirroring an issue is refreshed rather than
   * duplicated, and a card whose issue no longer appears open is reported in
   * `closed` and left where it is: a human decides what happens to work that
   * already exists.
   * @param request - the workspace to mirror.
   * @returns the source status and the numbers created, updated, and closed.
   * @throws {RemoteError} `gateway/bad-request` when the source is unavailable.
   */
  @Remote('mirror')
  async mirror(request: MirrorIssuesRequest): Promise<MirrorIssuesResult> {
    const root = this.rootOf(request.workspaceId)
    if (root === undefined) {
      throw new RemoteError('gateway/bad-request', `kanban: no workspace '${request.workspaceId}'`, {})
    }
    const status = await this.probe(root)
    if (status.kind !== 'ready') {
      throw new RemoteError('gateway/bad-request', status.reason, {})
    }
    const limit = request.maxIssues ?? this.maxIssues
    const listed = await this.run(root, [
      'issue', 'list', '--repo', status.repository, '--state', 'open',
      '--limit', String(limit), '--json', 'number,title,url,state,body,labels',
    ])
    if (!listed.ok) throw new RemoteError('gateway/bad-request', listed.reason, {})

    let issues: readonly IssueRecord[]
    try {
      issues = parseIssueList(listed.stdout)
    } catch (error: unknown) {
      throw new RemoteError('gateway/bad-request', String(error instanceof Error ? error.message : error), {})
    }

    const board = await this.ctx.kanban.board({ workspaceId: request.workspaceId })
    const cards = board.columns.flatMap(column => column.cards)
    const created: number[] = []
    const updated: number[] = []
    for (const issue of issues) {
      const existing = cards.find(card => mirrors(card.links, issue.number))
      if (existing === undefined) {
        await this.ctx.kanban.createCard({
          workspaceId: request.workspaceId,
          title: issue.title,
          description: issue.body,
          column: columnFor(issue),
          labels: issue.labels,
        })
        // Link the new card to its issue so the next pass refreshes it instead of duplicating it.
        const refreshed = await this.ctx.kanban.board({ workspaceId: request.workspaceId })
        const added = refreshed.columns.flatMap(column => column.cards)
          .find(card => card.title === issue.title && card.links.issueNumber === undefined)
        if (added !== undefined) {
          await this.ctx.kanban.updateCard({
            workspaceId: request.workspaceId,
            cardId: added.id,
            links: { issueNumber: issue.number, issueUrl: issue.url },
          })
        }
        created.push(issue.number)
        continue
      }
      const moved = existing.column !== columnFor(issue)
      if (existing.title !== issue.title || existing.description !== issue.body || moved) {
        await this.ctx.kanban.updateCard({
          workspaceId: request.workspaceId,
          cardId: existing.id,
          ...existing.title === issue.title ? {} : { title: issue.title },
          ...existing.description === issue.body ? {} : { description: issue.body },
        })
        updated.push(issue.number)
      }
    }
    const open = new Set(issues.map(issue => issue.number))
    const closed = cards
      .filter(card => card.links.issueNumber !== undefined && !open.has(card.links.issueNumber))
      .map(card => card.links.issueNumber as number)
    return { source: status, created, updated, closed, scanned: issues.length }
  }

  /** The absolute directory of one workspace, or undefined when it is unknown. */
  private rootOf(workspaceId: string): string | undefined {
    return this.ctx.workspaceRegistry.get(WorkspaceId(workspaceId))?.path
  }

  /** Decide whether `gh` can read this repository's issues. */
  private async probe(root: string): Promise<IssueSourceStatus> {
    const remote = await this.run(root, ['repo', 'view', '--json', 'url', '-q', '.url'])
    if (!remote.ok) {
      return { kind: 'no-repository', reason: `kanban: this workspace is not a GitHub repository (${remote.reason})` }
    }
    const slug = repositorySlug(remote.stdout.trim())
    if (slug === undefined) {
      return { kind: 'no-repository', reason: `kanban: the remote '${remote.stdout.trim()}' is not a GitHub repository` }
    }
    const auth = await this.run(root, ['auth', 'status'])
    if (!auth.ok) {
      const missing = /command not found|ENOENT|no such file/iu.test(auth.reason)
      return missing
        ? { kind: 'gh-missing', reason: 'kanban: the gh command is not installed' }
        : { kind: 'gh-unauthenticated', reason: `kanban: gh is not logged in (${auth.reason.trim()})` }
    }
    return { kind: 'ready', repository: slug }
  }

  /** Run one `gh` invocation, never throwing for an ordinary refusal. */
  private async run(cwd: string, argv: readonly string[]): Promise<GhRun> {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, this.timeoutMs)
    try {
      const handle = this.ctx.subprocess.spawn({
        argv: [this.ghPath, ...argv],
        cwd,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 1 << 20 }, stderr: { maxBytes: 1 << 16 } },
        graceMs: 2000,
        signal: controller.signal,
      })
      const outcome = await handle.done
      // `readFrom` returns the stream text with its resume offset; only the text is wanted here.
      const stdout = handle.collected.stdout?.readFrom(0).text ?? ''
      const stderr = handle.collected.stderr?.readFrom(0).text ?? ''
      if (outcome.exitCode !== 0) {
        return { ok: false, reason: stderr.trim().length > 0 ? stderr.trim() : `gh exited ${String(outcome.exitCode)}` }
      }
      return { ok: true, stdout }
    } catch (error: unknown) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    } finally {
      clearTimeout(timer)
    }
  }
}

/** The loader entry point: the Cordis service this plugin activates. */
export default KanbanIssuesService
