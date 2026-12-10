/**
 * Public kanban vocabulary shared by the Host service, its generated Remote
 * face, and the browser board. Every value here crosses the Remote wire, so it
 * stays plain JSON: no classes, no brands, no Date instances.
 * @module @deepseek-ai/dsh-kanban/types
 */

/** The seven fixed columns, in display order. */
export const COLUMN_IDS = ['backlog', 'todo', 'in-progress', 'blocked', 'review', 'bugs', 'done'] as const

/** Identity of one board column. */
export type ColumnId = typeof COLUMN_IDS[number]

/** Human-facing column titles. */
export const COLUMN_TITLES: Readonly<Record<ColumnId, string>> = {
  'backlog': 'Backlog',
  'todo': 'TODO',
  'in-progress': 'In Progress',
  'blocked': 'Blocked',
  'review': 'Review',
  'bugs': 'Bugs',
  'done': 'Done',
}

/** Work an In Progress column admits at once, across the whole board. */
export const WIP_TOTAL = 3

/** Work an In Progress column admits at once, per assignee. */
export const WIP_PER_ASSIGNEE = 1

/** What kind of work a card carries; `bug` also pins the Bugs column. */
export type CardKind = 'task' | 'bug' | 'spike' | 'doc'

/** Where a card came from. */
export type CardOrigin = 'manual' | 'docs' | 'gh-issue' | 'agent'

/** The document a card was read from, precise enough to walk back to it. */
export interface SourceRef {
  /** Repository-relative path of the document. */
  readonly path: string
  /** Heading the finding sat under, when the document had one. */
  readonly heading?: string
  /** 1-based line the finding was read from. */
  readonly line: number
}

/** One acceptance criterion: what "done" means for the card. */
export interface AcceptanceItem {
  readonly text: string
  readonly done: boolean
}

/** Context a card points at, never owns. */
export interface CardLinks {
  readonly sessionIds: readonly string[]
  readonly issueNumber?: number
  /** The issue's URL, so a mirrored card can be opened where it lives. */
  readonly issueUrl?: string
  readonly prNumbers: readonly number[]
  readonly commitShas: readonly string[]
}

/** Who is on the card. */
export type Assignee = { readonly kind: 'human' } | { readonly kind: 'agent'; readonly id: string }

/** One unit of work on a board. */
export interface Card {
  readonly id: string
  readonly column: ColumnId
  /** Fractional rank inside the column: concurrent moves never renumber it. */
  readonly order: number
  readonly title: string
  readonly description: string
  readonly kind: CardKind
  readonly origin: CardOrigin
  /** For a card a document produced, where it was read from; absent for a manual card. */
  readonly sourceRef?: SourceRef
  readonly acceptance: readonly AcceptanceItem[]
  /** Why the card cannot proceed; mandatory while the card sits in Blocked. */
  readonly blockedReason?: string
  readonly links: CardLinks
  readonly labels: readonly string[]
  readonly assignee?: Assignee
  readonly createdAt: string
  readonly updatedAt: string
  readonly movedAt: string
}

/** Durable shape of one workspace's board. */
export interface BoardRecord {
  readonly workspaceId: string
  readonly name: string
  readonly cards: readonly Card[]
  readonly createdAt: string
  readonly updatedAt: string
}

/** One column as the board renders it. */
export interface ColumnView {
  readonly id: ColumnId
  readonly title: string
  readonly cards: readonly Card[]
  /** Present only on columns that enforce a limit. */
  readonly wipLimit?: number
}

/** One workspace's board, ready to render. */
export interface BoardView {
  readonly workspaceId: string
  readonly name: string
  readonly columns: readonly ColumnView[]
  readonly updatedAt: string
}

/** Address one workspace's board. */
export interface BoardRequest {
  readonly workspaceId: string
}

/** Create one card. Omitted fields take their declared defaults. */
export interface CreateCardRequest {
  readonly workspaceId: string
  readonly title: string
  readonly description?: string
  readonly kind?: CardKind
  readonly column?: ColumnId
  readonly acceptance?: readonly AcceptanceItem[]
  readonly labels?: readonly string[]
  readonly assignee?: Assignee
}

/** Replace the mutable fields of one card. Omitted fields stay unchanged. */
export interface UpdateCardRequest {
  readonly workspaceId: string
  readonly cardId: string
  readonly title?: string
  readonly description?: string
  readonly acceptance?: readonly AcceptanceItem[]
  readonly labels?: readonly string[]
  readonly blockedReason?: string
  readonly assignee?: Assignee
  /** Point the card at the issue it mirrors; merged into its existing links. */
  readonly links?: { readonly issueNumber?: number; readonly issueUrl?: string }
}

/** Move one card into a column, optionally before another card. */
export interface MoveCardRequest {
  readonly workspaceId: string
  readonly cardId: string
  readonly column: ColumnId
  /** Card the moved card lands in front of; absent means the column's end. */
  readonly beforeId?: string
}

/** Remove one card. */
export interface DeleteCardRequest {
  readonly workspaceId: string
  readonly cardId: string
}

/** Result of a card mutation: the card as it now stands. */
export interface CardResult {
  readonly card: Card
}

/** Where one scan looks: the whole repository, one subtree, or a named set of files. */
export type ScanScope =
  | { readonly kind: 'repository' }
  | { readonly kind: 'directory'; readonly path: string }
  | { readonly kind: 'files'; readonly paths: readonly string[] }

/** Ask one workspace's documents to be read. */
export interface ScanDocsRequest {
  readonly workspaceId: string
  /** What to read; omitted means the whole repository, keeping an older client working. */
  readonly scope?: ScanScope
  /** Cap on documents read in one pass. */
  readonly maxFiles?: number
}

/** One directory level a scope picker can show. */
export interface ScanBrowseRequest {
  readonly workspaceId: string
  /** Repository-relative directory to list; empty means the repository root. */
  readonly path?: string
}

/** One entry a scope picker can offer. */
export interface ScanBrowseEntry {
  /** Repository-relative path of the entry. */
  readonly path: string
  /** Basename shown to the operator. */
  readonly name: string
  readonly type: 'file' | 'directory'
  /** True when a file is one a scan would read. */
  readonly document: boolean
}

/** One directory level of a workspace, for choosing a scan scope. */
export interface ScanBrowseResult {
  /** Repository-relative directory that was listed; empty for the root. */
  readonly path: string
  readonly entries: readonly ScanBrowseEntry[]
}

/** What one scan found and what it did to the board. */
export interface ScanDocsResult {
  /** Every candidate the documents offered, including ones already on a card. */
  readonly findings: readonly { readonly path: string; readonly heading?: string; readonly line: number; readonly title: string }[]
  /** Cards this scan created, in creation order. */
  readonly created: readonly string[]
  /** Cards whose source moved, so their `sourceRef` was refreshed. */
  readonly updated: readonly string[]
  /** Cards whose source no longer yields a finding. Reported, never deleted. */
  readonly vanished: readonly string[]
  /** How many documents were read. */
  readonly documentsScanned: number
  /** Absolute path the scan read from. */
  readonly root: string
}

/** Result of a delete. */
export interface DeleteCardResult {
  readonly deleted: true
}
