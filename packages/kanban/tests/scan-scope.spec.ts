/**
 * Scan scope: the operator decides what a pass reads.
 *
 * The property that matters is containment — a scan asked for one folder must
 * not read the rest of the repository — plus the promise that an old client
 * that sends no scope keeps the repository-wide behaviour.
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
  const root = await mkdtemp(join(tmpdir(), 'dsh-kanban-scope-'))
  roots.push(root)
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path)
    await mkdir(join(full, '..'), { recursive: true })
    await writeFile(full, contents)
  }
  return root
}

/** Mount the plugin over one repository. */
async function mount(root: string): Promise<{ ctx: Context; workspaceId: string; service: KanbanService }> {
  const { ctx, service } = await mountKanban()
  contexts.push(ctx)
  const workspace = await ctx.workspaceRegistry.create(root)
  return { ctx, workspaceId: workspace.id, service }
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose().catch(() => {})
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const TREE = {
  'README.md': '- [ ] root task',
  'guide/a.md': '- [ ] alpha task',
  'guide/deep/b.md': '- [ ] beta task',
  'specs/c.md': '- [ ] gamma task',
}

describe('scan scope', () => {
  it('reads the whole repository when no scope is given, as an older client expects', async () => {
    const { ctx, workspaceId, service } = await mount(await repository(TREE))
    try {
      const result = await service.scanDocs({ workspaceId })
      expect(result.documentsScanned).toBe(4)
      expect(result.findings.map(finding => finding.title).sort())
        .toEqual(['alpha task', 'beta task', 'gamma task', 'root task'])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('confines a directory scope to that subtree', async () => {
    const { ctx, workspaceId, service } = await mount(await repository(TREE))
    try {
      const result = await service.scanDocs({ workspaceId, scope: { kind: 'directory', path: 'guide' } })
      expect(result.findings.map(finding => finding.title).sort()).toEqual(['alpha task', 'beta task'])
      // Nothing outside the folder was read, not merely not stored.
      expect(result.findings.every(finding => finding.path.startsWith('guide/'))).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reads a nested directory as its own root', async () => {
    const { ctx, workspaceId, service } = await mount(await repository(TREE))
    try {
      const result = await service.scanDocs({ workspaceId, scope: { kind: 'directory', path: 'guide/deep' } })
      expect(result.findings.map(finding => finding.title)).toEqual(['beta task'])
      expect(result.findings[0]?.path).toBe('guide/deep/b.md')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reads exactly the named files and ignores the rest', async () => {
    const { ctx, workspaceId, service } = await mount(await repository(TREE))
    try {
      const result = await service.scanDocs({
        workspaceId,
        scope: { kind: 'files', paths: ['README.md', 'specs/c.md'] },
      })
      expect(result.documentsScanned).toBe(2)
      expect(result.findings.map(finding => finding.title).sort()).toEqual(['gamma task', 'root task'])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('lists a directory level for the scope picker, directories first', async () => {
    const { ctx, workspaceId, service } = await mount(await repository(TREE))
    try {
      const listing = await service.browseDocs({ workspaceId })
      expect(listing.entries.map(entry => `${entry.type}:${entry.path}`)).toEqual([
        'directory:guide',
        'directory:specs',
        'file:README.md',
      ])
      expect(listing.entries.find(entry => entry.path === 'README.md')?.document).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses to browse a directory that does not exist', async () => {
    const { ctx, workspaceId, service } = await mount(await repository(TREE))
    try {
      await expect(service.browseDocs({ workspaceId, path: 'nope' }))
        .rejects.toMatchObject({ code: 'gateway/bad-request' })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
