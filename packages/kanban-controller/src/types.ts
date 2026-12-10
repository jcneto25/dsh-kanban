/**
 * Public vocabulary of the GitHub issue source.
 *
 * Every value crosses the Remote wire, so it stays plain JSON.
 * @module @deepseek-ai/dsh-api-kanban-controller/types
 */

/** Why the issue source cannot be used, or is usable. */
export type IssueSourceStatus =
  | { readonly kind: 'ready'; readonly repository: string }
  | { readonly kind: 'no-repository'; readonly reason: string }
  | { readonly kind: 'gh-missing'; readonly reason: string }
  | { readonly kind: 'gh-unauthenticated'; readonly reason: string }
  | { readonly kind: 'gh-failed'; readonly reason: string }

/** Ask one workspace whether its repository issues can be read. */
export interface IssueSourceRequest {
  readonly workspaceId: string
}

/** One issue as GitHub reported it. */
export interface IssueRecord {
  readonly number: number
  readonly title: string
  readonly url: string
  readonly labels: readonly string[]
  readonly state: string
  /** First lines of the body, already trimmed for a card. */
  readonly body: string
}

/** Ask one workspace's issues to be mirrored onto its board. */
export interface MirrorIssuesRequest {
  readonly workspaceId: string
  /** Cap on issues read in one pass. */
  readonly maxIssues?: number
}

/** What one mirror pass found and did. */
export interface MirrorIssuesResult {
  readonly source: IssueSourceStatus
  /** Issue numbers this pass created cards for. */
  readonly created: readonly number[]
  /** Issue numbers whose mirrored card was refreshed. */
  readonly updated: readonly number[]
  /** Mirrored cards whose issue no longer appears open. Reported, never deleted. */
  readonly closed: readonly number[]
  /** Issues read in this pass. */
  readonly scanned: number
}
