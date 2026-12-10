/**
 * Client-namespace projection of the kanban domain: a pure re-export of the
 * package's type outlet plus the two constant tables the board renders. Browser
 * code imports ONLY this namespace, never the Host service.
 * @module @deepseek-ai/dsh-kanban/client
 */

export type * from './types.ts'
export { COLUMN_IDS, COLUMN_TITLES, WIP_TOTAL } from './types.ts'
