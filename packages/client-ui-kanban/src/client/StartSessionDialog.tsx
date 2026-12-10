/**
 * Choosing where a card's work begins.
 *
 * Two destinations: a fresh session, or one already open. The card becomes
 * text either way, and the text is placed in the composer rather than sent —
 * the operator reads it, edits it, and decides when the work starts.
 */

import { useEffect, useState, type ReactNode } from 'react'
import type { Card } from 'dsh-kanban/client'
import css from './KanbanPage.module.css'

/** One open session the operator may hand the card to. */
export interface SessionChoice {
  readonly id: string
  /** What the sidebar calls it; the id when no title is known yet. */
  readonly title: string
}

/** Props the page hands the dialog. */
export interface StartSessionDialogProps {
  readonly card: Card
  readonly sessions: readonly SessionChoice[]
  readonly prompt: string
  readonly onCancel: () => void
  readonly onConfirm: (target: { readonly kind: 'new' } | { readonly kind: 'existing'; readonly id: string }) => void
  readonly t: (key: 'start.title' | 'start.new' | 'start.new.hint' | 'start.existing'
    | 'start.existing.hint' | 'start.empty' | 'start.preview'
    | 'action.cancel' | 'action.prepare') => string
}

/**
 * Render the destination chooser.
 * @param props - the card, the sessions on offer, and the prompt to preview.
 * @returns the dialog.
 */
export function StartSessionDialog(props: StartSessionDialogProps): ReactNode {
  const { card, sessions, prompt, onCancel, onConfirm, t } = props
  const [target, setTarget] = useState<string>('new')

  // Escape closes, matching the other dialogs in this page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [onCancel])

  const chosen = sessions.find(session => session.id === target)

  return (
    <div className={css.backdrop} role="dialog" aria-modal="true" aria-label={t('start.title')}>
      <div className={css.dialog}>
        <h2 className={css.dialogTitle}>{t('start.title')}</h2>
        <p className={css.hint}>{card.title}</p>

        <label className={css.optionRow}>
          <input
            type="radio"
            name="start-target"
            checked={target === 'new'}
            onChange={() => { setTarget('new') }}
          />
          <span>
            {t('start.new')}
            <span className={css.hint}>{t('start.new.hint')}</span>
          </span>
        </label>

        {sessions.length === 0
          ? <p className={css.hint}>{t('start.empty')}</p>
          : (
            <div className={css.browserList}>
              {sessions.map(session => (
                <label key={session.id} className={css.optionRow}>
                  <input
                    type="radio"
                    name="start-target"
                    checked={target === session.id}
                    onChange={() => { setTarget(session.id) }}
                  />
                  <span>{session.title}</span>
                </label>
              ))}
            </div>
          )}

        <details className={css.browser}>
          <summary>{t('start.preview')}</summary>
          <pre className={css.promptPreview}>{prompt}</pre>
        </details>

        {chosen === undefined ? null : <p className={css.hint}>{t('start.existing.hint')}</p>}

        <div className={css.dialogActions}>
          <button type="button" className={css.control} onClick={onCancel}>{t('action.cancel')}</button>
          <button
            type="button"
            className={css.primary}
            onClick={() => {
              onConfirm(target === 'new' ? { kind: 'new' } : { kind: 'existing', id: target })
            }}
          >
            {t('action.prepare')}
          </button>
        </div>
      </div>
    </div>
  )
}
