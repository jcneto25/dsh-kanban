/**
 * Choosing what one scan reads.
 *
 * The dialog offers the three scopes the Host actually implements: the whole
 * repository, one folder (navigable, and a folder is scoped to its subtree),
 * or a named set of files. GitHub issues are not a filter over this scan — they
 * are a separate source — so the dialog states that plainly instead of showing
 * a control that would do nothing.
 */

import { useEffect, useState, type ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ScanBrowseEntry, ScanScope } from 'dsh-kanban/client'
import css from './KanbanPage.module.css'

/** What the operator chose. */
export interface ScopeChoice {
  readonly scope: ScanScope
  /** Files or folders named by the choice, for the confirmation line. */
  readonly summary: string
}

/** Props the page hands the dialog. */
export interface ScopeDialogProps {
  readonly onCancel: () => void
  readonly onConfirm: (choice: ScopeChoice) => void
  readonly browseDocs: (path?: string) => Promise<readonly ScanBrowseEntry[] | undefined>
  readonly t: (key: 'scope.title' | 'scope.repository' | 'scope.repository.hint' | 'scope.directory'
    | 'scope.directory.hint' | 'scope.files' | 'scope.files.hint' | 'scope.up' | 'scope.selected'
    | 'scope.github.hint' | 'scope.empty' | 'action.cancel' | 'action.scan' | 'scope.loading') => string
}

/**
 * Render the scope chooser.
 * @param props - the browse callback, localized copy, and the settle callbacks.
 * @returns the dialog element.
 */
export function ScopeDialog({ onCancel, onConfirm, browseDocs, t }: ScopeDialogProps): ReactNode {
  const [mode, setMode] = useState<ScanScope['kind']>('repository')
  const [path, setPath] = useState('')
  const [entries, setEntries] = useState<readonly ScanBrowseEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [picked, setPicked] = useState<readonly string[]>([])
  const [directory, setDirectory] = useState<string | undefined>(undefined)

  // One read per visited directory; a stale answer never overwrites a newer one.
  useEffect(() => {
    let live = true
    setLoading(true)
    void browseDocs(path).then((result) => {
      if (!live) return
      setEntries(result ?? [])
      setLoading(false)
    })
    return () => { live = false }
  }, [browseDocs, path])

  const directories = entries.filter(entry => entry.type === 'directory')
  const files = entries.filter(entry => entry.type === 'file')

  const confirm = (): void => {
    if (mode === 'repository') { onConfirm({ scope: { kind: 'repository' }, summary: t('scope.repository') }); return }
    if (mode === 'directory' && directory !== undefined) {
      onConfirm({ scope: { kind: 'directory', path: directory }, summary: directory })
      return
    }
    if (mode === 'files' && picked.length > 0) {
      onConfirm({ scope: { kind: 'files', paths: picked }, summary: picked.join(', ') })
    }
  }

  const canConfirm = mode === 'repository'
    || (mode === 'directory' && directory !== undefined)
    || (mode === 'files' && picked.length > 0)

  return (
    <div className={css.backdrop} onKeyDown={(event) => { if (event.key === 'Escape') onCancel() }}>
      <div className={css.dialog} role="dialog" aria-modal="true" aria-label={t('scope.title')}>
        <h2 className={css.title}>{t('scope.title')}</h2>

        <label className={css.optionRow}>
          <input type="radio" name="scope" checked={mode === 'repository'} onChange={() => { setMode('repository') }} />
          <span>
            <strong>{t('scope.repository')}</strong>
            <span className={css.hint}>{t('scope.repository.hint')}</span>
          </span>
        </label>

        <label className={css.optionRow}>
          <input type="radio" name="scope" checked={mode === 'directory'} onChange={() => { setMode('directory') }} />
          <span>
            <strong>{t('scope.directory')}</strong>
            <span className={css.hint}>{t('scope.directory.hint')}</span>
          </span>
        </label>

        <label className={css.optionRow}>
          <input type="radio" name="scope" checked={mode === 'files'} onChange={() => { setMode('files') }} />
          <span>
            <strong>{t('scope.files')}</strong>
            <span className={css.hint}>{t('scope.files.hint')}</span>
          </span>
        </label>

        {mode === 'repository'
          ? null
          : (
            <div className={css.browser}>
              <div className={css.browserHead}>
                <button type="button" className={css.mini} onClick={() => { setPath(''); setPicked([]) }}>
                  {`/${path}`}
                </button>
                {path === ''
                  ? null
                  : (
                    <button type="button" className={css.mini} onClick={() => { setPath(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '') }}>
                      {t('scope.up')}
                    </button>
                  )}
              </div>
              {loading ? <p className={css.empty}>{t('scope.loading')}</p> : null}
              {!loading && directories.length === 0 && files.length === 0
                ? <p className={css.empty}>{t('scope.empty')}</p>
                : null}
              <ul className={css.browserList}>
                {directories.map(entry => (
                  <li key={entry.path}>
                    <button
                      type="button"
                      className={`${css.browserRow} ${mode === 'directory' && directory === entry.path ? css.browserRowOn : ''}`}
                      onClick={() => {
                        if (mode === 'directory') setDirectory(entry.path)
                        else setPath(entry.path)
                      }}
                    >
                      <span aria-hidden="true">▸</span>
                      {`${entry.name}/`}
                    </button>
                  </li>
                ))}
                {files.map(entry => (
                  <li key={entry.path}>
                    <label className={css.browserRow}>
                      {mode === 'files'
                        ? (
                          <input
                            type="checkbox"
                            checked={picked.includes(entry.path)}
                            onChange={() => {
                              setPicked(current => current.includes(entry.path)
                                ? current.filter(item => item !== entry.path)
                                : [...current, entry.path])
                            }}
                          />
                        )
                        : null}
                      {entry.name}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}

        <p className={css.hint}>{t('scope.github.hint')}</p>
        {mode !== 'repository' && canConfirm
          ? <p className={css.empty}>{`${t('scope.selected')}: ${mode === 'directory' ? directory : picked.join(', ')}`}</p>
          : null}

        <div className={css.dialogActions}>
          <button type="button" className={css.control} onClick={onCancel}>{t('action.cancel')}</button>
          <button type="button" className={css.primary} disabled={!canConfirm} onClick={confirm}>
            {t('action.scan')}
          </button>
        </div>
      </div>
    </div>
  )
}
