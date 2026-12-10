/** Board viewing state: which workspace is open, what was read, and why a read failed. */

import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { BoardView } from 'dsh-kanban/client'

/** How far the board read has got. */
export type BoardStatus = 'idle' | 'loading' | 'ready' | 'error'

/** Board state the page renders. Cards live in the authoritative read, never in a second copy. */
export interface KanbanState {
  workspaceId: string | null
  status: BoardStatus
  board: BoardView | null
  error: string
}

/** Write verbs the source and the page call. A type alias, not an interface: `ActionsDecl` is a `Record`. */
export type KanbanActions = {
  selectWorkspace: (draft: KanbanState, workspaceId: string) => void
  loading: (draft: KanbanState) => void
  loaded: (draft: KanbanState, board: BoardView) => void
  failed: (draft: KanbanState, message: string) => void
}

/**
 * Create the board's viewing state before the first page render.
 * @returns the registration-owned store handle.
 */
export function createKanbanStore(): EngineStoreHandle<KanbanState, KanbanActions> {
  return defineStore({
    init: (): KanbanState => ({ workspaceId: null, status: 'idle', board: null, error: '' }),
    actions: {
      selectWorkspace: (draft, workspaceId: string) => {
        draft.workspaceId = workspaceId
        draft.board = null
        draft.error = ''
      },
      loading: (draft) => { draft.status = 'loading' },
      loaded: (draft, board: BoardView) => {
        draft.status = 'ready'
        draft.board = board
        draft.error = ''
      },
      failed: (draft, message: string) => {
        draft.status = 'error'
        draft.error = message
      },
    },
  })
}
