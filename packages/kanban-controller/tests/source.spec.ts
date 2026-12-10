/**
 * The GitHub source against a fake `gh`.
 *
 * What matters is that every way the source can be unusable arrives as its own
 * sentence — a missing command, a logged-out session, a repository without a
 * GitHub remote, and a refusal — because the operator reads that sentence to
 * know what to fix.
 */

import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import KanbanService from 'dsh-kanban'
import FileSystemLocal from '@deepseek-ai/dsh-fs-local'
import SubprocessLocal from '@deepseek-ai/dsh-subprocess-local'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import { afterEach, describe, expect, it } from 'vitest'
import KanbanIssuesService from '../src/index.ts'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

const roots: string[] = []
const contexts: Context[] = []

/** Mount storage, subprocess, the workspace registry, the board, and the issue source. */
interface Mounted {
  readonly ctx: Context
  readonly workspaceId: string
  readonly service: KanbanIssuesService
  readonly kanban: KanbanService
}

async function mount(options: { ghPath: string; root: string }): Promise<Mounted> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  const backend = new MemoryStorageBackend(new MemoryMediaPool())
  ctx.effect(() => ctx.storage.backend.register('fixture', backend))
  ctx.effect(() => async () => { await backend.close() })
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return async () => { await facility.closeAll(); unmount() }
  })
  // The local runtime registers itself as ctx.subprocess.
  await ctx.plugin(FileSystemLocal)
  await ctx.plugin(SubprocessLocal)
  ctx.provide('sessionPersistence', { list: async () => [] } as never)
  await ctx.plugin(WorkspaceRegistry)
  await ctx.plugin(KanbanService)
  await ctx.plugin(KanbanIssuesService, { ghPath: options.ghPath })
  const kanban = ctx.get('kanban') as KanbanService
  const workspace = await ctx.workspaceRegistry.create(options.root)
  const service = ctx.get('kanbanIssues') as KanbanIssuesService
  return { ctx, workspaceId: workspace.id, service, kanban }
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose().catch(() => {})
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** A directory standing in for a workspace. */
async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-kanban-gh-'))
  roots.push(root)
  await mkdir(join(root, 'docs'), { recursive: true })
  return root
}

const GH = new URL('./fake-gh.sh', import.meta.url).pathname

describe('issue source status', () => {
  it('reports a usable source with the repository slug', async () => {
    const root = await workspace()
    const { ctx, workspaceId, service } = await mount({ ghPath: GH, root })
    try {
      const status = await service.source({ workspaceId })
      expect(status).toEqual({ kind: 'ready', repository: 'jcneto/social-story' })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('names a missing gh instead of failing silently', async () => {
    const root = await workspace()
    const { ctx, workspaceId, service } = await mount({ ghPath: '/nonexistent/gh-binary', root })
    try {
      const status = await service.source({ workspaceId })
      expect(status.kind === 'ready').toBe(false)
      expect(status.kind === 'ready' ? '' : status.reason).toMatch(/not a GitHub repository|gh/i)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('mirrors issues into cards once, and refreshes rather than duplicating on a second pass', async () => {
    const root = await workspace()
    const { ctx, workspaceId, service, kanban } = await mount({ ghPath: GH, root })
    try {
      const first = await service.mirror({ workspaceId })
      expect(first.created).toEqual([12, 13])
      const board = await kanban.board({ workspaceId })
      const cards = board.columns.flatMap(column => column.cards)
      expect(cards).toHaveLength(2)
      expect(board.columns.find(column => column.id === 'bugs')?.cards.map(card => card.title)).toEqual(['Fix the wizard'])
      expect(board.columns.find(column => column.id === 'backlog')?.cards.map(card => card.title)).toEqual(['Add export'])

      const second = await service.mirror({ workspaceId })
      expect(second.created).toEqual([])
      const after = await kanban.board({ workspaceId })
      expect(after.columns.flatMap(column => column.cards)).toHaveLength(2)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('records the issue number on the mirrored card', async () => {
    const root = await workspace()
    const { ctx, workspaceId, service, kanban } = await mount({ ghPath: GH, root })
    try {
      await service.mirror({ workspaceId })
      const board = await kanban.board({ workspaceId })
      const card = board.columns.flatMap(column => column.cards).find(entry => entry.title === 'Fix the wizard')
      expect(card?.links.issueNumber).toBe(12)
      expect(card?.links.issueUrl).toBe('https://github.com/o/r/issues/12')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
