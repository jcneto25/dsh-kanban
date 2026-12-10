/**
 * One workspace's board: seven gated columns rendered side by side. A card
 * moves by dragging it onto a column or another card, and by the column
 * picker on the card itself — the same operation through the same Host gate,
 * reachable without a pointing device. Nothing here holds a Cordis context or
 * a transport call: reads arrive as props, writes are injected callbacks.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { AcceptanceItem, Card, ColumnId } from 'dsh-kanban/client'
import type { IssueSourceStatus } from 'dsh-kanban-controller/client'
import type { CardDraft, KanbanFace } from './board-source.ts'
import type { createKanbanStore } from './store.ts'
import { ScopeDialog, type ScopeChoice } from './ScopeDialog.tsx'
import { StartSessionDialog } from './StartSessionDialog.tsx'
import { promptForCard } from './start-session.ts'
import css from './KanbanPage.module.css'

/** Full component props assembled by the main slot renderer. */
export type KanbanPageProps =
  PropsRuntime<'main'>
  & PropsLocale<'kanban'>
  & PropsStore<ReturnType<typeof createKanbanStore>>
  & InjectFace<KanbanFace>

/** The card form, open for a new card (`cardId === null`) or an existing one. */
interface FormState {
  readonly cardId: string | null
  readonly title: string
  readonly description: string
  readonly acceptance: string
  readonly blockedReason: string
}

/** The seven columns in display order; the page's own copy of the Host's fixed set. */
const COLUMN_IDS: readonly ColumnId[] = ['backlog', 'todo', 'in-progress', 'blocked', 'review', 'bugs', 'done']

/**
 * Titles the board shows above each column, read from the dictionary so no copy is
 * hard-coded in the page.
 * @param t - the `kanban` namespace translator.
 * @returns one title per column identity.
 */
function columnTitles(t: KanbanPageProps['t']): Readonly<Record<ColumnId, string>> {
  return {
    'backlog': t('column.backlog'),
    'todo': t('column.todo'),
    'in-progress': t('column.in-progress'),
    'blocked': t('column.blocked'),
    'review': t('column.review'),
    'bugs': t('column.bugs'),
    'done': t('column.done'),
  }
}
/** Work the In Progress column admits at once. */
const WIP_TOTAL = 3

/** Read acceptance lines: `[x] ` marks a criterion already met. */
function parseAcceptance(text: string): readonly AcceptanceItem[] {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .map(line => line.startsWith('[x] ')
      ? { text: line.slice(4).trim(), done: true }
      : { text: line.replace(/^\[ ?\] ?/, '').trim(), done: false })
    .filter(item => item.text.length > 0)
}

/** Render acceptance back into the form's line format. */
function formatAcceptance(items: readonly AcceptanceItem[]): string {
  return items.map(item => `${item.done ? '[x]' : '[ ]'} ${item.text}`).join('\n')
}

/** The form for one card, or the empty form for a new one. */
function formOf(card: Card | null): FormState {
  return card === null
    ? { cardId: null, title: '', description: '', acceptance: '', blockedReason: '' }
    : {
      cardId: card.id,
      title: card.title,
      description: card.description,
      acceptance: formatAcceptance(card.acceptance),
      blockedReason: card.blockedReason ?? '',
    }
}

/**
 * Render the board of the selected workspace.
 * @param props - framework state, localized copy, and the injected write verbs.
 * @returns the board page.
 */
export function KanbanPage(props: KanbanPageProps): ReactNode {
  const {
    t, useStore, useWorkspaces, refresh, selectWorkspace, createCard, updateCard,
    moveCard, deleteCard, scanDocs, browseDocs, issueSource, syncIssues, sessions, prepareSession,
  } = props
  const state = useStore(snapshot => snapshot)
  const workspaces = useWorkspaces(snapshot => snapshot.items)
  const [form, setForm] = useState<FormState | null>(null)
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [dragging, setDragging] = useState<string | null>(null)
  const [overColumn, setOverColumn] = useState<ColumnId | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [scanNotice, setScanNotice] = useState('')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [source, setSource] = useState<IssueSourceStatus | null>(null)
  const [starting, setStarting] = useState('')
  const titleRef = useRef<HTMLInputElement | null>(null)

  const columns = useMemo(() => state.board?.columns ?? [], [state.board])
  const startingCard = starting.length === 0
    ? null
    : columns.flatMap(column => column.cards).find(candidate => candidate.id === starting) ?? null
  const titles = useMemo(() => columnTitles(t), [t])

  // The page opens the first workspace's board once, so a fresh panel is never blank.
  useEffect(() => {
    const first = workspaces[0]
    if (state.workspaceId === null && first !== undefined) {
      void selectWorkspace(first.workspaceId)
    }
  }, [state.workspaceId, workspaces, selectWorkspace])

  useEffect(() => {
    if (form !== null) titleRef.current?.focus()
  }, [form])

  // The issue source is per repository, so it is asked again for each workspace
  // and reported even when it cannot work — the operator needs the reason.
  useEffect(() => {
    if (state.workspaceId === null) { setSource(null); return }
    let live = true
    void issueSource().then((result) => { if (live) setSource(result ?? null) })
    return () => { live = false }
  }, [issueSource, state.workspaceId])

  /** Run one write, keeping its refusal where the user is looking. */
  const run = async (write: () => Promise<{ readonly ok: boolean; readonly message?: string }>, onSuccess?: () => void): Promise<void> => {
    setBusy(true)
    setActionError('')
    const outcome = await write()
    setBusy(false)
    if (!outcome.ok) {
      const message = outcome.message ?? t('status.failed')
      if (form !== null) setFormError(message)
      else setActionError(message)
      return
    }
    setFormError('')
    onSuccess?.()
  }

  const submit = async (): Promise<void> => {
    if (form === null) return
    const draft: CardDraft = {
      title: form.title,
      description: form.description,
      acceptance: parseAcceptance(form.acceptance),
      blockedReason: form.blockedReason,
      column: 'backlog',
    }
    const editing = form.cardId
    await run(
      () => editing === null ? createCard(draft) : updateCard(editing, draft),
      () => { setForm(null) },
    )
  }

  const startCreate = (): void => { setFormError(''); setForm(formOf(null)) }
  const startEdit = (card: Card): void => { setFormError(''); setForm(formOf(card)) }
  const closeForm = (): void => { setForm(null); setFormError('') }

  const move = async (cardId: string, column: ColumnId, beforeId?: string): Promise<void> => {
    if (column === 'in-progress' || column === 'blocked' || column === 'todo' || column === 'done') {
      const card = columns.flatMap(entry => entry.cards).find(entry => entry.id === cardId)
      if (card?.column === column && beforeId === undefined) return
    }
    await run(() => moveCard(cardId, column, beforeId))
  }

  const remove = async (cardId: string): Promise<void> => {
    await run(() => deleteCard(cardId), () => { setConfirming(null) })
  }

  const board = state.board

  return (
    <div className={css.page}>
      <div className={css.header}>
        <h1 className={css.title}>{board?.name ?? t('panel')}</h1>
        <label className={css.field}>
          <span>{t('workspace')}</span>
          <select
            className={css.control}
            value={state.workspaceId ?? ''}
            onChange={(event) => { void selectWorkspace(event.target.value) }}
          >
            {workspaces.map(workspace => (
              <option key={workspace.workspaceId} value={workspace.workspaceId}>{workspace.title}</option>
            ))}
          </select>
        </label>
        <span className={css.spacer} />
        <button type="button" className={css.control} onClick={() => { void refresh() }} disabled={busy}>
          {t('action.refresh')}
        </button>
        <button
          type="button"
          className={css.control}
          disabled={busy || state.workspaceId === null}
          onClick={() => { setScanNotice(''); setScopeOpen(true) }}
        >
          {t('action.scan')}
        </button>
        <button
          type="button"
          className={css.control}
          disabled={busy || state.workspaceId === null || (source !== null && source.kind !== 'ready')}
          title={source === null || source.kind === 'ready' ? (source?.repository ?? '') : source.reason}
          onClick={() => {
            setScanNotice('')
            setActionError('')
            void (async () => {
              const outcome = await syncIssues()
              if (!outcome.ok) {
                setActionError(outcome.message)
                if (outcome.source !== undefined) setSource(outcome.source)
                return
              }
              setSource(outcome.result.source)
              setScanNotice(`${t('notice.issues')} ${String(outcome.result.created)}/${String(outcome.result.updated)}/${String(outcome.result.closed)}`)
            })()
          }}
        >
          {t('action.issues')}
        </button>
        <button type="button" className={css.primary} onClick={startCreate} disabled={state.workspaceId === null}>
          {t('action.new')}
        </button>
      </div>

      {actionError.length > 0 ? <p className={css.notice} role="alert">{actionError}</p> : null}
      {scanNotice.length > 0 ? <p className={css.empty} role="status">{scanNotice}</p> : null}
      {source !== null && source.kind !== 'ready'
        ? <p className={css.hint} role="status">{t('issues.unavailable')}: {source.reason}</p>
        : null}

      {state.status === 'error'
        ? (
          <div>
            <p className={css.notice} role="alert">{state.error || t('status.failed')}</p>
            <button type="button" className={css.control} onClick={() => { void refresh() }}>{t('action.retry')}</button>
          </div>
        )
        : state.workspaceId === null
          ? <p className={css.empty}>{workspaces.length === 0 ? t('card.noWorkspace') : t('status.loading')}</p>
          : state.status === 'loading' && board === null
            ? <p className={css.empty}>{t('status.loading')}</p>
            : board === null
              ? <p className={css.empty}>{t('board.empty')}</p>
              : (
                <div className={css.board}>
                  {columns.map(column => (
                    <section
                      key={column.id}
                      className={`${css.column} ${overColumn === column.id ? css.columnOver : ''}`}
                      aria-label={titles[column.id]}
                      onDragOver={(event) => {
                        if (dragging === null) return
                        event.preventDefault()
                        setOverColumn(column.id)
                      }}
                      onDragLeave={() => { setOverColumn(current => current === column.id ? null : current) }}
                      onDrop={(event) => {
                        event.preventDefault()
                        setOverColumn(null)
                        const cardId = event.dataTransfer.getData('text/plain') || dragging
                        setDragging(null)
                        if (cardId !== null) void move(cardId, column.id)
                      }}
                    >
                      <div className={css.columnHead}>
                        <span>{titles[column.id]}</span>
                        <span className={css.count}>
                          {column.wipLimit === undefined
                            ? String(column.cards.length)
                            : `${String(column.cards.length)}/${String(column.wipLimit)}`}
                        </span>
                      </div>
                      <ul className={css.cards} role="list">
                        {column.cards.map(card => (
                          <li
                            key={card.id}
                            className={`${css.card} ${dragging === card.id ? css.cardDragging : ''}`}
                            draggable
                            onDragStart={(event) => {
                              event.dataTransfer.setData('text/plain', card.id)
                              event.dataTransfer.effectAllowed = 'move'
                              setDragging(card.id)
                            }}
                            onDragEnd={() => { setDragging(null); setOverColumn(null) }}
                            onDragOver={(event) => {
                              if (dragging === null || dragging === card.id) return
                              event.preventDefault()
                              event.stopPropagation()
                            }}
                            onDrop={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                              const cardId = event.dataTransfer.getData('text/plain') || dragging
                              setDragging(null)
                              setOverColumn(null)
                              if (cardId !== null && cardId !== card.id) void move(cardId, column.id, card.id)
                            }}
                          >
                            <p className={css.cardTitle}>{card.title}</p>
                            <div className={css.cardMeta}>
                              {card.kind !== 'task' ? <span className={css.tag}>{card.kind}</span> : null}
                              {card.acceptance.length > 0
                                ? (
                                  <span>
                                    {t('card.acceptance')} {String(card.acceptance.filter(item => item.done).length)}/{String(card.acceptance.length)}
                                  </span>
                                )
                                : null}
                              {card.labels.map(label => <span key={label} className={css.tag}>{label}</span>)}
                              {card.sourceRef === undefined
                                ? null
                                : <span className={css.tag} title={card.sourceRef.heading}>{`${card.sourceRef.path}:${String(card.sourceRef.line)}`}</span>}
                            </div>
                            {card.blockedReason === undefined
                              ? null
                              : <p className={css.blocked}>{t('card.blocked')}: {card.blockedReason}</p>}
                            <div className={css.cardActions}>
                              <select
                                className={css.mini}
                                aria-label={`${t('action.move')}: ${card.title}`}
                                value={card.column}
                                disabled={busy}
                                onChange={(event) => { void move(card.id, event.target.value as ColumnId) }}
                              >
                                {COLUMN_IDS.map(id => (
                                  <option key={id} value={id}>{titles[id]}</option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className={css.mini}
                                onClick={() => { setStarting(card.id) }}
                              >
                                {t('action.start')}
                              </button>
                              <button type="button" className={css.mini} onClick={() => { startEdit(card) }}>{t('action.edit')}</button>
                              {confirming === card.id
                                ? (
                                  <button
                                    type="button"
                                    className={css.mini}
                                    disabled={busy}
                                    onClick={() => { void remove(card.id) }}
                                  >
                                    {t('action.delete')}?
                                  </button>
                                )
                                : (
                                  <button type="button" className={css.mini} onClick={() => { setConfirming(card.id) }}>
                                    {t('action.delete')}
                                  </button>
                                )}
                            </div>
                          </li>
                        ))}
                      </ul>
                      {column.cards.length === 0 ? <p className={css.empty}>{t('column.empty')}</p> : null}
                    </section>
                  ))}
                </div>
              )}

      {startingCard === null ? null : (
        <StartSessionDialog
          card={startingCard}
          sessions={sessions(state.workspaceId)}
          prompt={promptForCard(startingCard, titles[startingCard.column])}
          onCancel={() => { setStarting('') }}
          onConfirm={(target) => {
            const card = startingCard
            setStarting('')
            void (async () => {
              const outcome = await prepareSession(
                target.kind === 'existing' ? target.id : undefined,
                promptForCard(card, titles[card.column]),
              )
              if (!outcome.ok) setActionError(outcome.message)
              else setScanNotice(t('notice.prepared'))
            })()
          }}
          t={t}
        />
      )}

      {scopeOpen
        ? (
          <ScopeDialog
            t={t}
            browseDocs={browseDocs}
            onCancel={() => { setScopeOpen(false) }}
            onConfirm={(choice: ScopeChoice) => {
              setScopeOpen(false)
              void (async () => {
                const outcome = await scanDocs(choice.scope)
                if (!outcome.ok) { setActionError(outcome.message); return }
                setScanNotice(`${t('notice.scanned')} (${choice.summary})`)
              })()
            }}
          />
        )
        : null}

      {form === null
        ? null
        : (
          <div className={css.backdrop} onKeyDown={(event) => { if (event.key === 'Escape') closeForm() }}>
            <div className={css.dialog} role="dialog" aria-modal="true" aria-label={form.cardId === null ? t('form.new') : t('form.edit')}>
              <h2 className={css.title}>{form.cardId === null ? t('form.new') : t('form.edit')}</h2>
              <label className={css.field}>
                <span>{t('form.title')}</span>
                <input
                  ref={titleRef}
                  value={form.title}
                  onChange={(event) => { setForm({ ...form, title: event.target.value }) }}
                />
              </label>
              <label className={css.field}>
                <span>{t('form.description')}</span>
                <textarea
                  value={form.description}
                  onChange={(event) => { setForm({ ...form, description: event.target.value }) }}
                />
              </label>
              <label className={css.field}>
                <span>{t('form.acceptance')}</span>
                <textarea
                  value={form.acceptance}
                  onChange={(event) => { setForm({ ...form, acceptance: event.target.value }) }}
                />
              </label>
              <label className={css.field}>
                <span>{t('form.blockedReason')}</span>
                <input
                  value={form.blockedReason}
                  onChange={(event) => { setForm({ ...form, blockedReason: event.target.value }) }}
                />
              </label>
              {formError.length > 0 ? <p className={css.notice} role="alert">{formError}</p> : null}
              <div className={css.dialogActions}>
                <button type="button" className={css.control} onClick={closeForm}>{t('action.cancel')}</button>
                <button type="button" className={css.primary} disabled={busy} onClick={() => { void submit() }}>
                  {t('action.save')}
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  )
}

/** Columns the board shows; exported so a test can pin the fixed set. */
export const KANBAN_COLUMNS: readonly ColumnId[] = COLUMN_IDS

/** Work in progress the board admits. */
export const KANBAN_WIP = WIP_TOTAL
