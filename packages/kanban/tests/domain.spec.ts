/** The board's pure rules: rank arithmetic, the durable schema, and the column gates. */

import { describe, expect, it } from 'vitest'
import {
  assertEntry, columnCards, decodeBoardRecord, emptyBoard, KanbanViolation, needsRebalance,
  nowInstant, orderBetween, rebalanced,
} from '../src/domain.ts'
import type { BoardRecord, Card } from '../src/types.ts'

/** Build a card directly, bypassing the seed helper, for gate cases. */
function made(overrides: Partial<Card> = {}): Card {
  const now = nowInstant()
  return {
    id: 'c1', column: 'backlog', order: 1024, title: 'T', description: '',
    kind: 'task', origin: 'manual', acceptance: [], links: { sessionIds: [], prNumbers: [], commitShas: [] },
    labels: [], createdAt: now, updatedAt: now, movedAt: now, ...overrides,
  }
}

/** The issues a refusal reports, or an empty list when the gate admitted the card. */
function issuesOf(enter: () => void): readonly { readonly path: string }[] {
  try {
    enter()
  } catch (error: unknown) {
    if (error instanceof KanbanViolation) return error.issues
    throw error
  }
  return []
}

describe('fractional rank', () => {
  it('ranks into an empty column, and around a single neighbour', () => {
    expect(orderBetween(undefined, undefined)).toBe(1024)
    expect(orderBetween(undefined, 1024)).toBe(0)
    expect(orderBetween(1024, undefined)).toBe(2048)
    expect(orderBetween(1024, 2048)).toBe(1536)
  })

  it('rebuilds a column only once the gap is exhausted', () => {
    expect(needsRebalance(1024, 2048)).toBe(false)
    expect(needsRebalance(1024, 1024 + 1e-9)).toBe(true)
    expect(needsRebalance(undefined, 5)).toBe(false)
    const rebuilt = rebalanced([made({ id: 'a' }), made({ id: 'b', order: 1024 + 1e-9 })])
    expect(rebuilt.get('a')).toBe(1024)
    expect(rebuilt.get('b')).toBe(2048)
  })
})

describe('column gates', () => {
  it('lets Backlog take anything, because triage has not happened yet', () => {
    expect(issuesOf(() => { assertEntry(made(), []) })).toEqual([])
  })

  it('refuses TODO without a written acceptance criterion', () => {
    const issues = issuesOf(() => { assertEntry(made({ column: 'todo' }), []) })
    expect(issues.map(issue => issue.path)).toEqual(['card.acceptance'])
    expect(issuesOf(() => {
      assertEntry(made({ column: 'todo', acceptance: [{ text: 'loads', done: false }] }), [])
    })).toEqual([])
  })

  it('refuses Blocked without the reason it cannot proceed', () => {
    expect(issuesOf(() => { assertEntry(made({ column: 'blocked' }), []) }).map(issue => issue.path))
      .toEqual(['card.blockedReason'])
    expect(issuesOf(() => { assertEntry(made({ column: 'blocked', blockedReason: 'waiting on API' }), []) }))
      .toEqual([])
  })

  it('refuses Done while an acceptance criterion is unchecked', () => {
    expect(issuesOf(() => {
      assertEntry(made({ column: 'done', acceptance: [{ text: 'loads', done: false }] }), [])
    }).map(issue => issue.path)).toEqual(['card.acceptance'])
    expect(issuesOf(() => {
      assertEntry(made({ column: 'done', acceptance: [{ text: 'loads', done: true }] }), [])
    })).toEqual([])
  })

  it('holds In Progress to three cards across the board', () => {
    const active = [made({ id: 'a', column: 'in-progress' }), made({ id: 'b', column: 'in-progress' }),
      made({ id: 'c', column: 'in-progress' })]
    expect(issuesOf(() => { assertEntry(made({ column: 'in-progress' }), active) })
      .map(issue => issue.path)).toEqual(['column.in-progress'])
    expect(issuesOf(() => { assertEntry(made({ column: 'in-progress' }), active.slice(0, 2)) })).toEqual([])
  })

  it('holds one In Progress card per agent', () => {
    const busy = [made({ id: 'a', column: 'in-progress', assignee: { kind: 'agent', id: 'x' } })]
    expect(issuesOf(() => {
      assertEntry(made({ column: 'in-progress', assignee: { kind: 'agent', id: 'x' } }), busy)
    }).map(issue => issue.path)).toEqual(['card.assignee'])
    expect(issuesOf(() => {
      assertEntry(made({ column: 'in-progress', assignee: { kind: 'agent', id: 'y' } }), busy)
    })).toEqual([])
  })

  it('does not gate Review or Bugs mechanically in this phase', () => {
    expect(issuesOf(() => { assertEntry(made({ column: 'review' }), []) })).toEqual([])
    expect(issuesOf(() => { assertEntry(made({ column: 'bugs', kind: 'bug' }), []) })).toEqual([])
  })
})

describe('durable record', () => {
  it('round-trips an empty board and orders one column by rank', () => {
    const board = emptyBoard('ws1', 'Board', nowInstant())
    expect(decodeBoardRecord(board)).toEqual(board)
    expect(columnCards([
      made({ id: 'b', order: 2048 }), made({ id: 'a', order: 1024 }), made({ id: 'z', column: 'todo' }),
    ], 'backlog').map(entry => entry.id)).toEqual(['a', 'b'])
  })

  it('rejects a record whose shape drifted', () => {
    const board: BoardRecord = { ...emptyBoard('ws1', 'Board', nowInstant()), cards: [made({ column: 'nope' as never })] }
    expect(() => decodeBoardRecord(board)).toThrow()
  })
})
