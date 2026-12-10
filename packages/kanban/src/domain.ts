/**
 * Pure kanban rules: the durable record schema, the fractional-rank arithmetic,
 * and the column entry gates. No Context, no I/O — every function here is
 * cheap to reason about and to unit-test.
 * @module @deepseek-ai/dsh-kanban/domain
 */

import { z } from 'zod'
import { COLUMN_IDS, WIP_PER_ASSIGNEE, WIP_TOTAL } from './types.ts'
import type { AcceptanceItem, BoardRecord, Card, CardKind, CardLinks, CardOrigin, ColumnId } from './types.ts'

/** One refused kanban operation: the gate that failed, with its machine path. */
export class KanbanViolation extends Error {
  /** @param issues - one entry per failed rule, in evaluation order. */
  constructor(readonly issues: readonly KanbanIssue[]) {
    super(issues.map(issue => issue.message).join('; '))
    this.name = 'KanbanViolation'
  }
}

/** One failed rule, addressed by the field it concerns. */
export interface KanbanIssue {
  /** Field or column that the rule concerns, e.g. `card.blockedReason`. */
  readonly path: string
  /** Human-readable statement of what the rule requires. */
  readonly message: string
}

/** Canonical millisecond UTC instant, the only timestamp shape a card stores. */
const instantSchema = z.iso.datetime({ precision: 3 })

/** Non-empty text without surrounding whitespace. */
const trimmedText = z.string().min(1).refine(value => value.trim() === value, {
  message: 'Expected text without surrounding whitespace',
})

const acceptanceSchema = z.object({
  text: trimmedText,
  done: z.boolean(),
}).strict()

const linksSchema = z.object({
  sessionIds: z.array(trimmedText),
  issueNumber: z.number().int().positive().optional(),
  issueUrl: trimmedText.optional(),
  prNumbers: z.array(z.number().int().positive()),
  commitShas: z.array(trimmedText),
}).strict()

const assigneeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('human') }).strict(),
  z.object({ kind: z.literal('agent'), id: trimmedText }).strict(),
])

const kindSchema = z.enum(['task', 'bug', 'spike', 'doc'])

const originSchema = z.enum(['manual', 'docs', 'gh-issue', 'agent'])

const sourceRefSchema = z.object({
  path: trimmedText,
  heading: trimmedText.optional(),
  line: z.number().int().positive(),
}).strict()

const columnSchema = z.enum(COLUMN_IDS)

const cardSchema = z.object({
  id: trimmedText,
  column: columnSchema,
  order: z.number(),
  title: trimmedText,
  description: z.string(),
  kind: kindSchema,
  origin: originSchema,
  sourceRef: sourceRefSchema.optional(),
  acceptance: z.array(acceptanceSchema),
  blockedReason: trimmedText.optional(),
  links: linksSchema,
  labels: z.array(trimmedText),
  assignee: assigneeSchema.optional(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
  movedAt: instantSchema,
}).strict()

const boardSchema = z.object({
  workspaceId: trimmedText,
  name: trimmedText,
  cards: z.array(cardSchema),
  createdAt: instantSchema,
  updatedAt: instantSchema,
}).strict()

/**
 * Validate one stored board record at the durable boundary.
 * @param value - the record as the medium returned it.
 * @returns the record, typed and normalized.
 * @throws {z.ZodError} when the stored shape no longer matches this version.
 */
export function decodeBoardRecord(value: unknown): BoardRecord {
  return boardSchema.parse(value) as BoardRecord
}

/** Current instant in the canonical stored shape.
 * @returns the instant as a canonical millisecond UTC string.
 */
export function nowInstant(): string {
  return new Date().toISOString()
}

/** Empty link set: a manual card points at nothing until a human links it.
 * @returns a link set with no Session, issue, PR, or commit.
 */
export function noLinks(): CardLinks {
  return { sessionIds: [], prNumbers: [], commitShas: [] }
}

/**
 * The board a workspace has before it stores anything. Reading a board never
 * writes; the first mutation persists this shape.
 * @param workspaceId - workspace the board belongs to.
 * @param name - board title.
 * @param now - canonical instant of the read.
 * @returns an empty board record.
 */
export function emptyBoard(workspaceId: string, name: string, now: string): BoardRecord {
  return { workspaceId, name, cards: [], createdAt: now, updatedAt: now }
}

/** Rank distance below which inserting between two cards renumbers the column. */
const MIN_GAP = 1e-6

/** Rank distance between two neighbours written by a rebalance. */
const STEP = 1024

/**
 * Rank a card lands on when inserted between two neighbours.
 * @param previous - rank of the card before it, absent at the column's head.
 * @param next - rank of the card after it, absent at the column's tail.
 * @returns the new rank.
 */
export function orderBetween(previous: number | undefined, next: number | undefined): number {
  if (previous === undefined && next === undefined) return STEP
  if (previous === undefined) return (next as number) - STEP
  if (next === undefined) return previous + STEP
  return (previous + next) / 2
}

/**
 * Whether an insertion between two neighbours has exhausted its numeric gap.
 * @param previous - rank of the card before it, absent at the column's head.
 * @param next - rank of the card after it, absent at the column's tail.
 * @returns true when the column must be renumbered first.
 */
export function needsRebalance(previous: number | undefined, next: number | undefined): boolean {
  return previous !== undefined && next !== undefined && next - previous < MIN_GAP
}

/**
 * Renumber one column by {@link STEP}, preserving its visual order.
 * @param cards - that column's cards, in display order.
 * @returns the same cards with fresh ranks, keyed by card id.
 */
export function rebalanced(cards: readonly Card[]): Map<string, number> {
  return new Map(cards.map((card, index) => [card.id, (index + 1) * STEP]))
}

/**
 * One column's cards in display order.
 * @param cards - the whole board's cards.
 * @param column - column to select.
 * @returns the column's cards, ordered by rank then id for a stable tie-break.
 */
export function columnCards(cards: readonly Card[], column: ColumnId): readonly Card[] {
  return [...cards]
    .filter(card => card.column === column)
    .sort((left, right) => left.order === right.order
      ? left.id.localeCompare(right.id)
      : left.order - right.order)
}

/**
 * Enforce the entry gate of the column a card is moving into.
 *
 * The gates are the board's whole point: Backlog captures raw work freely, and
 * every later column states what must be true before work sits there. `review`
 * has no mechanical gate in phase 1 — a verdict is prose, not a field.
 * @param card - the card as it would enter, blocked reason already applied.
 * @param cards - the board's cards, excluding `card`'s previous position.
 * @throws {KanbanViolation} listing every failed rule.
 */
export function assertEntry(card: Card, cards: readonly Card[]): void {
  const issues: KanbanIssue[] = []
  switch (card.column) {
    case 'backlog':
    case 'bugs':
    case 'review':
      break
    case 'todo':
      if (card.acceptance.length === 0) {
        issues.push({
          path: 'card.acceptance',
          message: 'TODO needs at least one written acceptance criterion',
        })
      }
      break
    case 'in-progress': {
      const active = cards.filter(other => other.column === 'in-progress')
      if (active.length + 1 > WIP_TOTAL) {
        issues.push({
          path: 'column.in-progress',
          message: `In Progress is limited to ${String(WIP_TOTAL)} cards; finish or park one first`,
        })
      }
      const assignee = card.assignee
      if (assignee !== undefined) {
        const mine = active.filter(other => sameAssignee(other, assignee))
        if (mine.length + 1 > WIP_PER_ASSIGNEE) {
          issues.push({
            path: 'card.assignee',
            message: `An assignee may hold ${String(WIP_PER_ASSIGNEE)} card in In Progress; this one already holds ${String(mine.length)}`,
          })
        }
      }
      break
    }
    case 'blocked':
      if (card.blockedReason === undefined) {
        issues.push({
          path: 'card.blockedReason',
          message: 'Blocked needs the reason it cannot proceed',
        })
      }
      break
    case 'done':
      if (card.acceptance.some(item => !item.done)) {
        issues.push({
          path: 'card.acceptance',
          message: 'Done needs every acceptance criterion checked',
        })
      }
      break
  }
  if (issues.length > 0) throw new KanbanViolation(issues)
}

/**
 * Whether two assignees name the same holder.
 * @param card - card carrying the first assignee.
 * @param assignee - the second assignee.
 * @returns true when both name the same human or the same agent identity.
 */
function sameAssignee(card: Card, assignee: NonNullable<Card['assignee']>): boolean {
  if (card.assignee === undefined || card.assignee.kind !== assignee.kind) return false
  return card.assignee.kind === 'human'
    ? true
    : card.assignee.id === (assignee as { readonly id: string }).id
}

/** Defaults one created card takes when the request omits a field. */
export interface CardSeed {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly kind: CardKind
  readonly column: ColumnId
  readonly acceptance: readonly AcceptanceItem[]
  readonly labels: readonly string[]
  readonly order: number
  readonly origin?: CardOrigin
  readonly assignee?: Card['assignee']
}

/**
 * Build one card at its creation moment.
 * @param seed - the resolved fields.
 * @param now - canonical instant of creation.
 * @returns the card to persist.
 */
export function newCard(seed: CardSeed, now: string): Card {
  return {
    id: seed.id,
    column: seed.column,
    order: seed.order,
    title: seed.title,
    description: seed.description,
    kind: seed.kind,
    origin: seed.origin ?? 'manual',
    acceptance: seed.acceptance,
    ...(seed.assignee === undefined ? {} : { assignee: seed.assignee }),
    links: noLinks(),
    labels: seed.labels,
    createdAt: now,
    updatedAt: now,
    movedAt: now,
  }
}
