/**
 * Reading a repository's GitHub issues through `gh`, and deciding what they
 * mean for the board.
 *
 * The parsing and the mapping are pure so they can be tested without a
 * network, a login, or a repository: the service hands them text.
 * @module @deepseek-ai/dsh-api-kanban-controller/issues
 */

import type { IssueRecord } from './types.ts'

/** Title of the label that sends an issue to the Bugs column. */
const BUG_LABEL = 'bug'

/** Cap on a card body taken from an issue. */
const MAX_BODY = 2000

/**
 * Read `owner/name` out of a Git remote URL.
 * @param url - the origin remote URL, in any of the shapes git accepts.
 * @returns the repository slug, or undefined when the URL names no GitHub repository.
 */
export function repositorySlug(url: string): string | undefined {
  const trimmed = url.trim()
  if (trimmed.length === 0) return undefined
  // ssh://git@github.com/owner/name(.git) | git@github.com:owner/name(.git) | https://github.com/owner/name(.git)
  const ssh = /^(?:ssh:\/\/)?(?:[^@/]+@)?github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/iu.exec(trimmed)
  const https = /^https?:\/\/(?:[^@/]+@)?(?:www\.)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/iu.exec(trimmed)
  const match = ssh ?? https
  if (match === null) return undefined
  const owner = match[1] as string
  const name = match[2] as string
  if (owner.length === 0 || name.length === 0) return undefined
  return `${owner}/${name}`
}

/** One issue exactly as the `gh` JSON reports it. */
interface GhIssueJson {
  readonly number?: unknown
  readonly title?: unknown
  readonly url?: unknown
  readonly state?: unknown
  readonly body?: unknown
  readonly labels?: unknown
}

/**
 * Read `gh issue list --json …` output into issue records.
 *
 * A malformed payload is a failure, not an empty list: reporting "no issues"
 * when `gh` printed something unexpected would hide a broken source.
 * @param text - the command's stdout.
 * @returns the issues it described, in the order gh listed them.
 * @throws {Error} when the text is not a JSON array of issue objects.
 */
export function parseIssueList(text: string): readonly IssueRecord[] {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error: unknown) {
    throw new Error(`kanban: gh did not return JSON: ${String(error)}`)
  }
  if (!Array.isArray(value)) throw new Error('kanban: gh returned no issue array')
  return (value as readonly unknown[]).map((raw): IssueRecord => {
    if (typeof raw !== 'object' || raw === null) throw new Error('kanban: gh returned a non-object issue')
    const entry = raw as GhIssueJson
    const number = entry.number
    const title = entry.title
    const url = entry.url
    if (typeof number !== 'number' || typeof title !== 'string' || typeof url !== 'string') {
      throw new Error('kanban: gh returned an issue without number, title, or url')
    }
    const labels: string[] = []
    if (Array.isArray(entry.labels)) {
      for (const label of entry.labels as readonly unknown[]) {
        if (typeof label === 'object' && label !== null && 'name' in label
          && typeof (label as { readonly name?: unknown }).name === 'string') {
          labels.push((label as { readonly name: string }).name)
        }
      }
    }
    const body = typeof entry.body === 'string' ? entry.body : ''
    return {
      number,
      title: title.trim(),
      url,
      labels,
      state: typeof entry.state === 'string' ? entry.state : 'OPEN',
      body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 1).trimEnd()}…` : body,
    }
  })
}

/**
 * The board column an issue belongs in on first sight.
 * @param issue - the issue as GitHub reported it.
 * @returns the Bugs column for a bug-labelled issue, Backlog otherwise.
 */
export function columnFor(issue: IssueRecord): 'bugs' | 'backlog' {
  return issue.labels.some(label => label.toLowerCase() === BUG_LABEL) ? 'bugs' : 'backlog'
}

/** Stable identity a mirrored card carries for one issue. */
export interface IssueIdentity {
  readonly issueNumber: number
}

/**
 * Whether a card is the mirror of one issue.
 * @param links - the card's link set.
 * @param issueNumber - the issue to compare.
 * @returns true when the card points at that issue number.
 */
export function mirrors(links: { readonly issueNumber?: number }, issueNumber: number): boolean {
  return links.issueNumber === issueNumber
}
