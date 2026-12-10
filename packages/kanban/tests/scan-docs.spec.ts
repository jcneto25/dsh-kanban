/**
 * The documentation scan end to end: a real repository tree on disk, read
 * through the filesystem seam, stored on the board, and safe to run twice.
 *
 * A scan that duplicated a candidate on every pass would bury the board; these
 * cases run it repeatedly and count the cards, which is the property a user
 * notices first.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import type KanbanService from '../src/index.ts'
import { mountKanban } from './mount.ts'

const roots: string[] = []
const contexts: Context[] = []

/** Write a repository tree from one path → contents map. */
async function repository(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-kanban-docs-'))
  roots.push(root)
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path)
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(full, contents)
  }
  return root
}

/** Mount the plugin over one repository and return its workspace identity. */
async function mount(root: string): Promise<{ ctx: Context; workspaceId: string; service: KanbanService }> {
  const { ctx, service } = await mountKanban()
  const workspace = await ctx.workspaceRegistry.create(root)
  return { ctx, workspaceId: workspace.id, service }
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose().catch(() => {})
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const TREE = {
  'README.md': ['# Project', '## Planned: issue sync', '- [ ] document the CLI'].join('\n'),
  'guide/design.md': ['# Design', '## Phase 2', 'TODO: pick a scanner library'].join('\n'),
  'node_modules/pkg/README.md': '- [ ] noise from a dependency',
  'guide/example.md': ['# Example', '```md', '- [ ] example box', '```'].join('\n'),
}

describe('scanDocs', () => {
  it('reads the repository documents into Backlog cards carrying their source', async () => {
    const root = await repository(TREE)
    const { ctx, workspaceId, service } = await mount(root)
    try {
      const result = await service.scanDocs({ workspaceId })
      expect(result.documentsScanned).toBe(3)

      const board = await service.board({ workspaceId })
      const backlog = board.columns.find(column => column.id === 'backlog')
      // Three findings: the "Planned:" heading is itself work, the box under it,
      // and the inline TODO. "## Phase 2" is a name, not a promise to build.
      expect(backlog?.cards.map(card => card.title).sort()).toEqual([
        'Planned: issue sync',
        'TODO: pick a scanner library',
        'document the CLI',
      ].sort())

      const cli = backlog?.cards.find(card => card.title === 'document the CLI')
      expect(cli?.origin).toBe('docs')
      expect(cli?.sourceRef).toEqual({ path: 'README.md', heading: 'Planned: issue sync', line: 3 })
      expect(cli?.kind).toBe('doc')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('never reads dependency or build directories', async () => {
    const root = await repository(TREE)
    const { ctx, workspaceId, service } = await mount(root)
    try {
      await service.scanDocs({ workspaceId })
      const board = await service.board({ workspaceId })
      const titles = board.columns.flatMap(column => column.cards).map(card => card.title)
      expect(titles).not.toContain('noise from a dependency')
      expect(titles).not.toContain('example box')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('is idempotent: a second scan creates nothing', async () => {
    const root = await repository(TREE)
    const { ctx, workspaceId, service } = await mount(root)
    try {
      const first = await service.scanDocs({ workspaceId })
      expect(first.created.length).toBeGreaterThan(0)
      const second = await service.scanDocs({ workspaceId })
      expect(second.created).toEqual([])
      expect(second.updated).toEqual([])
      expect(second.findings.length).toBe(first.findings.length)

      const board = await service.board({ workspaceId })
      const count = board.columns.flatMap(column => column.cards).length
      expect(count).toBe(first.created.length)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refreshes the source line when the document moves, without duplicating the card', async () => {
    const root = await repository(TREE)
    const { ctx, workspaceId, service } = await mount(root)
    try {
      await service.scanDocs({ workspaceId })
      // Add a paragraph above the box: its line moves, the finding is the same work.
      await writeFile(join(root, 'README.md'), ['# Project', '', 'A new paragraph.', '## Planned: issue sync', '- [ ] document the CLI'].join('\n'))
      await writeFile(join(root, 'guide/design.md'), ['# Design', 'An intro.', '## Phase 2', 'TODO: pick a scanner library'].join('\n'))
      const again = await service.scanDocs({ workspaceId })
      expect(again.created).toEqual([])
      // Two README findings plus the TODO moved; nothing was created twice.
      expect(again.updated.length).toBe(3)

      const board = await service.board({ workspaceId })
      const cli = board.columns.flatMap(column => column.cards).find(card => card.title === 'document the CLI')
      expect(cli?.sourceRef?.line).toBe(5)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reports a vanished source instead of deleting work', async () => {
    const root = await repository(TREE)
    const { ctx, workspaceId, service } = await mount(root)
    try {
      await service.scanDocs({ workspaceId })
      await writeFile(join(root, 'README.md'), '# Project\n')
      const again = await service.scanDocs({ workspaceId })
      expect(again.vanished.length).toBe(2)
      const board = await service.board({ workspaceId })
      expect(board.columns.flatMap(column => column.cards).map(card => card.title)).toContain('document the CLI')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses an unknown workspace with an actionable failure', async () => {
    const root = await repository(TREE)
    const { ctx, service } = await mount(root)
    try {
      await expect(service.scanDocs({ workspaceId: 'missing-workspace' }))
        .rejects.toMatchObject({ code: 'gateway/bad-request' })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
