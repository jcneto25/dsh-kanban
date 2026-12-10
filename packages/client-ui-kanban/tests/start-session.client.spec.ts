/**
 * The card-to-prompt composition: what the operator reads before sending.
 */

import { describe, expect, it } from 'vitest'
import type { Card } from 'dsh-kanban/client'
import { boardSessions, offeredSessions, promptForCard, startable } from '../src/client/start-session.ts'

/** A card with only what a case sets. */
function card(overrides: Partial<Card> = {}): Card {
  return {
    id: 'card-1',
    column: 'backlog',
    order: 1024,
    title: 'Ship the board',
    description: '',
    kind: 'task',
    origin: 'manual',
    acceptance: [],
    links: { sessionIds: [], prNumbers: [], commitShas: [] },
    labels: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    movedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('promptForCard', () => {
  it('opens with the card title and names the column', () => {
    const text = promptForCard(card(), 'Backlog')
    expect(text).toContain('Ship the board')
    expect(text).toContain('Column: Backlog')
  })

  it('omits empty sections instead of printing blank ones', () => {
    const text = promptForCard(card(), 'Backlog')
    // A card with nothing to say must not imply an empty requirement exists.
    expect(text).not.toContain('Acceptance criteria')
    expect(text).not.toContain('References')
    expect(text).not.toContain('Blocked')
  })

  it('lists acceptance items with their state', () => {
    const text = promptForCard(card({
      acceptance: [
        { text: 'It renders', done: false },
        { text: 'It saves', done: true },
      ],
    }), 'TODO')
    expect(text).toContain('- [ ] It renders')
    expect(text).toContain('- [x] It saves')
  })

  it('carries the document source with its line', () => {
    const text = promptForCard(card({
      sourceRef: { path: 'notes/setup.md', line: 42 },
    }), 'Backlog')
    expect(text).toContain('`notes/setup.md`:42')
  })

  it('carries the linked issue number', () => {
    const text = promptForCard(card({
      links: { sessionIds: [], prNumbers: [], commitShas: [], issueNumber: 7, issueUrl: 'https://example.test/7' },
    }), 'Bugs')
    expect(text).toContain('#7')
    expect(text).toContain('https://example.test/7')
  })

  it('states why a card is blocked', () => {
    const text = promptForCard(card({ column: 'blocked', blockedReason: 'Waiting on the API' }), 'Blocked')
    expect(text).toContain('Waiting on the API')
  })
})

describe('startable', () => {
  it('orders cards by column, earliest first', () => {
    const ordered = startable([
      card({ id: 'd', column: 'done' }),
      card({ id: 'b', column: 'todo' }),
      card({ id: 'a', column: 'backlog' }),
    ])
    expect(ordered.map(entry => entry.id)).toEqual(['a', 'b', 'd'])
  })

  it('leaves the input untouched', () => {
    const input = [card({ id: 'x', column: 'done' }), card({ id: 'y', column: 'backlog' })]
    startable(input)
    expect(input.map(entry => entry.id)).toEqual(['x', 'y'])
  })
})

describe('offeredSessions', () => {
  it('hides archived sessions, which the sidebar hides too', () => {
    const offered = offeredSessions(['a', 'b', 'c'], { a: 'Alpha', b: 'Beta', c: 'Gamma' }, ['b'])
    expect(offered.map(entry => entry.id)).toEqual(['c', 'a'])
  })

  it('lists newest first, because that is the likely target', () => {
    const offered = offeredSessions(['old', 'new'], {}, [])
    expect(offered.map(entry => entry.id)).toEqual(['new', 'old'])
  })

  it('falls back to the id when a session has no title yet', () => {
    const offered = offeredSessions(['x'], {}, [])
    expect(offered[0]?.title).toBe('x')
  })

  it('offers nothing when every session is archived', () => {
    expect(offeredSessions(['a', 'b'], {}, ['a', 'b'])).toEqual([])
  })
})

describe('offeredSessions in one repository', () => {
  it('keeps only the sessions the board repository owns', () => {
    // Membership is decided before this call: the page passes the ids whose
    // cwd is the board's path, so an id from elsewhere never arrives.
    const offered = offeredSessions(['given'], { given: 'Mine' }, [])
    expect(offered.map(entry => entry.id)).toEqual(['given'])
  })

  it('excludes an archived session even inside the repository', () => {
    const offered = offeredSessions(['given', 'archived-here'], { given: 'Mine' }, ['archived-here'])
    expect(offered.map(entry => entry.id)).toEqual(['given'])
  })

  it('offers nothing when the repository has no sessions', () => {
    expect(offeredSessions([], {}, [])).toEqual([])
  })
})

describe('boardSessions', () => {
  const titles = { a: 'Alpha', b: 'Beta', c: 'Gamma' }

  it('offers only the sessions the board workspace owns', () => {
    // `c` belongs to another repository, so it never appears here.
    const offered = boardSessions({ sessionIds: ['a', 'b'] }, ['a', 'b', 'c'], titles, [])
    expect(offered.map(entry => entry.id)).toEqual(['b', 'a'])
  })

  it('drops an archived session the workspace still owns', () => {
    const offered = boardSessions({ sessionIds: ['a', 'b'] }, ['a', 'b'], titles, ['b'])
    expect(offered.map(entry => entry.id)).toEqual(['a'])
  })

  it('offers nothing while no workspace is selected', () => {
    expect(boardSessions(undefined, ['a'], titles, [])).toEqual([])
  })

  it('offers nothing when the workspace owns no session', () => {
    expect(boardSessions({ sessionIds: [] }, ['a', 'b'], titles, [])).toEqual([])
  })
})
