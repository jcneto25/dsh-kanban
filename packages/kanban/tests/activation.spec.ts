/**
 * Activation smoke test: the plugin the boot patch names must actually mount.
 *
 * `ctx.plugin()` runs the same Loader path `dsh web` uses, so a plugin that
 * exports its service without a default export — or whose `inject`,
 * `Config`, or storage open is wrong — fails here instead of at the first
 * GUI start, where the only evidence is one "did not activate" line.
 */

import { describe, expect, it } from 'vitest'
import KanbanService from '../src/index.ts'
import { kanbanDomain } from '../src/storage.ts'
import { mountKanban } from './mount.ts'

describe('plugin activation', () => {
  it('exports the service as the module default the Loader imports', async () => {
    const mod = await import('../src/index.ts')
    expect(mod.default).toBe(KanbanService)
  })

  it('provides ctx.kanban through the Loader path', async () => {
    const { ctx } = await mountKanban()
    try {
      // `ctx.kanban` is reachable only from a Context that declares the service in
      // `inject`; a test reads the provision through `ctx.get`, the same door the
      // service registry hands a plugin.
      expect(ctx.get('kanban') instanceof KanbanService).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('opens the kanban storage domain on activation', async () => {
    const { ctx } = await mountKanban()
    try {
      const board = await (ctx.get('kanban') as KanbanService).board({ workspaceId: 'ws-activation' })
      expect(board.workspaceId).toBe('ws-activation')
      expect(Array.isArray(board.columns)).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('serves a board with the seven fixed columns, empty for a fresh workspace', async () => {
    const { ctx } = await mountKanban()
    try {
      const board = await (ctx.get('kanban') as KanbanService).board({ workspaceId: 'ws-fresh' })
      expect(board.columns.map(column => column.id)).toEqual([
        'backlog', 'todo', 'in-progress', 'blocked', 'review', 'bugs', 'done',
      ])
      expect(board.columns.every(column => column.cards.length === 0)).toBe(true)
      expect(kanbanDomain.name).toBe('kanban')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
