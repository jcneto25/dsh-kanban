/**
 * Turning a card into the text of a session.
 *
 * The prompt is the card, restated for someone who will do the work: what to
 * build, why, and what "done" means. It is written to be edited — the operator
 * reads it in the composer before anything is sent.
 *
 * @module @deepseek-ai/dsh-client-ui-kanban/start-session
 */

import type { Card } from 'dsh-kanban/client'

/** The heading the generated prompt opens with, so it reads as one block. */
const HEADING = 'Task from the kanban board'

/**
 * Compose the prompt a card becomes.
 *
 * Empty sections are omitted rather than printed as blank: a card with no
 * acceptance items must not suggest that nothing has to be true.
 * @param card - the card the operator started from.
 * @param columnTitle - the localized name of the card's column.
 * @returns the prompt text, ready to be placed in a composer.
 */
export function promptForCard(card: Card, columnTitle: string): string {
  const lines: string[] = [`# ${HEADING}: ${card.title}`, '']

  if (card.description.trim().length > 0) {
    lines.push(card.description.trim(), '')
  }

  if (card.acceptance.length > 0) {
    lines.push('## Acceptance criteria', '')
    for (const item of card.acceptance) lines.push(`- [${item.done ? 'x' : ' '}] ${item.text}`)
    lines.push('')
  }

  if (card.blockedReason !== undefined && card.blockedReason.trim().length > 0) {
    lines.push('## Blocked', '', card.blockedReason.trim(), '')
  }

  const references: string[] = []
  if (card.sourceRef !== undefined) {
    const line = card.sourceRef.line
    references.push(`- Document: \`${card.sourceRef.path}\`${line > 0 ? `:${String(line)}` : ''}`)
  }
  if (card.links.issueNumber !== undefined) {
    references.push(`- GitHub issue: #${String(card.links.issueNumber)}${card.links.issueUrl === undefined ? '' : ` (${card.links.issueUrl})`}`)
  }
  for (const sha of card.links.commitShas) references.push(`- Commit: \`${sha}\``)
  if (references.length > 0) {
    lines.push('## References', '', ...references, '')
  }

  lines.push('## Where it stands', '', `Column: ${columnTitle} (card ${card.id})`)
  return lines.join('\n').trimEnd()
}

/**
 * The sessions an operator may hand a card to: every open one except archived.
 *
 * An archived session is hidden from the grouping surfaces the operator uses,
 * so offering it here would contradict the sidebar. Newest first, because the
 * session the operator was just in is the likeliest target.
 * @param ids - the sessions that belong to this board's repository, oldest first.
 * @param titles - a display title per session id.
 * @param archived - ids the registry has archived.
 * @returns the choices, newest first.
 */
export function offeredSessions(
  ids: readonly string[],
  titles: Readonly<Record<string, string | undefined>>,
  archived: Iterable<string>,
): readonly { readonly id: string; readonly title: string }[] {
  const hidden = new Set(archived)
  return [...ids].reverse()
    .filter(id => !hidden.has(id))
    .map(id => ({ id, title: titles[id] ?? id }))
}

/**
 * The sessions a board may offer: its workspace's own, unarchived, newest first.
 *
 * Membership comes from the workspace's session accounting — the registry filed
 * the session there — so a session in another repository never appears. An
 * archived one is hidden from every grouping surface, here included.
 * @param workspace - the board's workspace, as the registry reports it.
 * @param order - the Host session list, oldest first.
 * @param titles - a display title per session id.
 * @param archived - ids the registry has archived.
 * @returns the choices, newest first; empty while no workspace is selected.
 */
export function boardSessions(
  workspace: { readonly sessionIds: readonly string[] } | undefined,
  order: readonly string[],
  titles: Readonly<Record<string, string | undefined>>,
  archived: Iterable<string>,
): readonly { readonly id: string; readonly title: string }[] {
  if (workspace === undefined) return []
  // Keep the Host order for the sessions this workspace owns.
  const owned = order.filter(id => workspace.sessionIds.includes(id))
  return offeredSessions(owned, titles, archived)
}

/** Columns whose name a prompt can safely state, paired with their order. */
const COLUMN_ORDER = ['backlog', 'todo', 'in-progress', 'blocked', 'review', 'bugs', 'done'] as const

/**
 * The card's position in the board's own column order.
 * @param card - the card to place.
 * @returns a comparable index, or the length when the column is unknown.
 */
function rank(card: Card): number {
  const at = COLUMN_ORDER.indexOf(card.column)
  return at === -1 ? COLUMN_ORDER.length : at
}

/**
 * Cards the operator could reasonably start work from, earliest column first.
 * @param cards - every card on the board.
 * @returns a new list ordered by column, leaving the input untouched.
 */
export function startable(cards: readonly Card[]): readonly Card[] {
  return [...cards].sort((a, b) => rank(a) - rank(b))
}
