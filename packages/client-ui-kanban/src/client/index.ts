/**
 * Kanban board plugin, browser half: the `main` panel and the sidebar entry
 * that selects it. The board is read and written only through the generated
 * kanban Remote face; the page renders from the plugin's own store.
 *
 * The panel appears once Remote access to it is granted, and disappears when
 * the Host withdraws it — the board has no offline answer and never renders a
 * stale one.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the generated Remote API and the ctx.remote merge.
import type {} from '@deepseek-ai/dsh-api-remotes/client'
// Type-only: pulls the generated kanbanIssues Remote face.
import type {} from 'dsh-kanban-controller/remote'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the layout service and its MainPanelId brand.
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the renderer-owned slots service.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the slot prop contract and the namespace merge point.
import type {} from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the sidebar slot that seats the panel entry.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: pulls the Workspace standard hook the page reads.
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
// Type-only: pulls the session service and its Context merge (ctx.sessions).
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: pulls the conversation service merge (ctx.conversation).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createBoardSource } from './board-source.ts'
import type { SessionChoice } from './StartSessionDialog.tsx'
import { boardSessions } from './start-session.ts'
import { KanbanPage } from './KanbanPage.tsx'
import { KanbanPanelIcon } from './KanbanPanelIcon.tsx'
import { createKanbanStore } from './store.ts'
import { en, pt, zh, type KanbanKey } from './locales.ts'

export { KanbanPage } from './KanbanPage.tsx'
export type { KanbanKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** The kanban board's copy. */
    kanban: KanbanKey
  }
}

/** Dictionary namespace owned by this plugin. */
const NS = 'kanban'

/** Stable panel identity; it doubles as the sidebar entry's id. */
const PANEL_ID = 'kanban' as MainPanelId

/** Required services: slots, copy, the kanban Remote face, and access gating. */
export const inject = [
  'slots', 'locale', 'remote', 'remote.kanban', 'remote.kanbanIssues', 'remoteAccess',
  'sessions', 'workspaces', 'uiWorkspace', 'conversation',
]

/**
 * Client plugin body: the board panel and its sidebar entry.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, pt }), 'ui-kanban: dictionaries')

  const handle = createKanbanStore()
  const instance = handle.create()
  // One instance serves every render of this panel; the handle itself stays the
  // registration's declared store, so the slot renderer owns its lifetime.
  const store: typeof handle = { ...handle, create: () => instance }
  const source = createBoardSource(instance, {
    read: async workspaceId => ctx.remote.kanban.board({ workspaceId }),
    create: async request => ctx.remote.kanban.createCard(request),
    update: async request => ctx.remote.kanban.updateCard(request),
    move: async request => ctx.remote.kanban.moveCard(request),
    remove: async request => ctx.remote.kanban.deleteCard(request),
    scan: async request => ctx.remote.kanban.scanDocs(request),
    browse: async request => ctx.remote.kanban.browseDocs(request),
    issueSource: async request => ctx.remote.kanbanIssues.source(request),
    mirror: async request => ctx.remote.kanbanIssues.mirror(request),
  }, {
    list: (boardWorkspaceId): readonly SessionChoice[] => {
      const snapshot = ctx.sessions.list.getSnapshot()
      if (snapshot.phase !== 'ready') return []
      const spaces = ctx.workspaces.list.getSnapshot()
      // Only this board's repository. The workspace's own accounting is the
      // authoritative membership: a session counts here because the registry
      // filed it here, not because its directory spells the same path.
      const item = boardWorkspaceId === null
        ? undefined
        : spaces.items.find(candidate => candidate.workspaceId === boardWorkspaceId)
      const summaryOf = (id: string) => snapshot.byId[id as keyof typeof snapshot.byId]
      const titles: Record<string, string | undefined> = {}
      for (const id of snapshot.ids) titles[id] = summaryOf(id)?.displayTitle
      return boardSessions(item, snapshot.ids, titles, spaces.archivedSessionIds)
    },
    prepare: (target, prompt) => {
      try {
        if (target === undefined) {
          // A fresh session; the prompt lands in its composer, unsent.
          ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'keep' })
          return Promise.resolve({ ok: true })
        }
        // An open session: reveal it, then append to whatever it already holds.
        const sessionId = target as Parameters<typeof ctx.sessions.binding>[0]
        ctx.uiWorkspace.openSession(sessionId)
        const binding = ctx.sessions.binding(sessionId)
        if (binding === undefined) return Promise.resolve({ ok: false, message: 'session is not open yet' })
        const applied = ctx.conversation.input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'append' })
        return Promise.resolve(applied === 'blocked'
          ? { ok: false, message: 'the session is busy; try again in a moment' }
          : { ok: true })
      } catch (error: unknown) {
        return Promise.resolve({ ok: false, message: error instanceof Error ? error.message : String(error) })
      }
    },
  })

  ctx.remoteAccess.whenAccess('kanban/board', function* () {
    yield ctx.slots.inject('main', function* () {
      yield ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        store,
        inject: () => source.face,
      }, KanbanPage)
    })
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 6,
      label: () => ctx.locale.bind(NS)('panel'),
      locale: NS,
    }, KanbanPanelIcon))
  })
}
