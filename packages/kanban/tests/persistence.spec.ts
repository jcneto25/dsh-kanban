/**
 * The board a person and an agent share must survive the Host.
 *
 * Each case writes through the service, disposes that Context, and reads the
 * board back from a FRESH Context mounted over the same storage medium. A
 * board that only lived in the first Context's memory would pass a
 * same-Context read and fail here.
 */

import { describe, expect, it } from 'vitest'
import { MemoryMediaPool } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import { mountKanban } from './mount.ts'

const WS = 'ws-persist'

describe('board persistence', () => {
  it('keeps a created card across a Context dispose and remount', async () => {
    const pool = new MemoryMediaPool()

    const first = await mountKanban({ pool })
    let cardId: string
    try {
      const created = await first.service.createCard({ workspaceId: WS, title: 'Ship the board' })
      cardId = created.card.id
      expect(created.card.column).toBe('backlog')
    } finally {
      await first.ctx.fiber.dispose()
    }

    const second = await mountKanban({ pool })
    try {
      const board = await second.service.board({ workspaceId: WS })
      const backlog = board.columns.find(column => column.id === 'backlog')
      expect(backlog?.cards.map(card => card.title)).toEqual(['Ship the board'])
      expect(backlog?.cards[0]?.id).toBe(cardId)
    } finally {
      await second.ctx.fiber.dispose()
    }
  })

  it('keeps a move across a remount, so the column is durable not view-only', async () => {
    const pool = new MemoryMediaPool()

    const first = await mountKanban({ pool })
    let cardId: string
    try {
      const created = await first.service.createCard({
        workspaceId: WS,
        title: 'Write acceptance',
        acceptance: [{ text: 'the criterion is written', done: false }],
      })
      cardId = created.card.id
      await first.service.moveCard({ workspaceId: WS, cardId, column: 'todo' })
    } finally {
      await first.ctx.fiber.dispose()
    }

    const second = await mountKanban({ pool })
    try {
      const board = await second.service.board({ workspaceId: WS })
      const todo = board.columns.find(column => column.id === 'todo')
      expect(todo?.cards.map(card => card.id)).toEqual([cardId])
      expect(board.columns.find(column => column.id === 'backlog')?.cards).toEqual([])
    } finally {
      await second.ctx.fiber.dispose()
    }
  })

  it('refuses a gate-breaking move and leaves the stored board unchanged', async () => {
    const pool = new MemoryMediaPool()

    const first = await mountKanban({ pool })
    let cardId: string
    try {
      const created = await first.service.createCard({ workspaceId: WS, title: 'No acceptance yet' })
      cardId = created.card.id
      // TODO demands a written acceptance criterion; the refusal must not persist a move.
      await expect(first.service.moveCard({ workspaceId: WS, cardId, column: 'todo' }))
        .rejects.toMatchObject({ code: 'gateway/bad-request' })
    } finally {
      await first.ctx.fiber.dispose()
    }

    const second = await mountKanban({ pool })
    try {
      const board = await second.service.board({ workspaceId: WS })
      expect(board.columns.find(column => column.id === 'backlog')?.cards.map(card => card.id)).toEqual([cardId])
      expect(board.columns.find(column => column.id === 'todo')?.cards).toEqual([])
    } finally {
      await second.ctx.fiber.dispose()
    }
  })

  it('scopes boards by workspace, so one repository never reads another', async () => {
    const pool = new MemoryMediaPool()
    const { ctx, service } = await mountKanban({ pool })
    try {
      await service.createCard({ workspaceId: 'ws-a', title: 'Only A' })
      const boardB = await service.board({ workspaceId: 'ws-b' })
      expect(boardB.columns.flatMap(column => column.cards)).toEqual([])
      const boardA = await service.board({ workspaceId: 'ws-a' })
      expect(boardA.columns.flatMap(column => column.cards).map(card => card.title)).toEqual(['Only A'])
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
