/**
 * Durable kanban boards, one record per workspace, independent of Session
 * activation. The record schema lives in `domain.ts` so the same validation
 * serves the durable boundary and the unit tests.
 * @module @deepseek-ai/dsh-kanban/storage
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { decodeBoardRecord } from './domain.ts'
import type { BoardRecord } from './types.ts'

/** Wraps the record decoder so a stored record that no longer matches fails the open. */
const boardRecordSchema = z.unknown().transform((value, context): BoardRecord => {
  try {
    return decodeBoardRecord(value)
  } catch (error: unknown) {
    context.addIssue({ code: 'custom', message: String(error) })
  }
  return z.NEVER
})

/**
 * The kanban storage domain: one `boards` table keyed by workspace identity.
 * A workspace that never opened a board owns no record at all.
 */
export const kanbanDomain = defineDomain({
  name: 'kanban',
  version: 2,
  compatibleVersions: [1],
  tables: {
    boards: domainTable<string, BoardRecord>(boardRecordSchema),
  },
})
