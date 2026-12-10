/** The sidebar's Kanban entry glyph; the sidebar owns the button, label, and selected state. */

import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the kanban glyph at the size the sidebar asks for.
 * @param props - the sidebar's icon share: the requested edge.
 * @returns the icon element.
 */
export function KanbanPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="1.5" y="2.5" width="3.6" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="6.2" y="2.5" width="3.6" height="7.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="10.9" y="2.5" width="3.6" height="9.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}
