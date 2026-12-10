/**
 * One shared way to mount the kanban plugin for a test.
 *
 * The plugin injects `storageDomain`, `workspaceRegistry`, and `fs`, so every
 * case needs the same Host furniture. Keeping it here means a new dependency
 * fails in one place with one message instead of in every suite at once.
 */

import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import { DomainFacility } from '@deepseek-ai/dsh-storage-domain'
import FileSystemLocal from '@deepseek-ai/dsh-fs-local'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import KanbanService from '../src/index.ts'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'

/** What a mounted fixture hands back. */
export interface Mounted {
  readonly ctx: Context
  readonly service: KanbanService
  readonly pool: MemoryMediaPool
}

/**
 * Mount a Context with storage, a filesystem, the workspace registry, and the plugin.
 * @param options - a shared pool so a second mount can see the first one's writes.
 * @returns the Context and its kanban service.
 */
export async function mountKanban(options: { pool?: MemoryMediaPool } = {}): Promise<Mounted> {
  const ctx = new Context()
  const pool = options.pool ?? new MemoryMediaPool()
  await ctx.plugin(Storage)
  const backend = new MemoryStorageBackend(pool)
  ctx.effect(() => ctx.storage.backend.register('fixture', backend))
  ctx.effect(() => async () => { await backend.close() })
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return async () => { await facility.closeAll(); unmount() }
  })
  await ctx.plugin(FileSystemLocal)
  // The registry resolves a Session's workspace from the store; a board test
  // has no Sessions, so the store reports none.
  ctx.provide('sessionPersistence', { list: async () => [] } as never)
  await ctx.plugin(WorkspaceRegistry)
  await ctx.plugin(KanbanService)
  const service = ctx.get('kanban')
  if (service === undefined) {
    throw new Error('kanban: the plugin mounted without providing ctx.kanban; check that its inject list is satisfied')
  }
  return { ctx, service, pool }
}
