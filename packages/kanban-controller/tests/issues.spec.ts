/** Reading a remote URL and a `gh` payload: the pure half of the GitHub source. */

import { describe, expect, it } from 'vitest'
import { columnFor, mirrors, parseIssueList, repositorySlug } from '../src/issues.ts'

describe('repositorySlug', () => {
  it('reads every remote shape git accepts', () => {
    expect(repositorySlug('git@github.com:jcneto/social-story.git')).toBe('jcneto/social-story')
    expect(repositorySlug('https://github.com/jcneto/social-story.git')).toBe('jcneto/social-story')
    expect(repositorySlug('https://github.com/jcneto/social-story')).toBe('jcneto/social-story')
    expect(repositorySlug('ssh://git@github.com/jcneto/social-story.git')).toBe('jcneto/social-story')
    expect(repositorySlug('https://user:token@github.com/jcneto/social-story.git')).toBe('jcneto/social-story')
  })

  it('refuses a remote that is not a GitHub repository', () => {
    expect(repositorySlug('git@gitlab.com:owner/name.git')).toBeUndefined()
    expect(repositorySlug('https://example.com/a/b.git')).toBeUndefined()
    expect(repositorySlug('')).toBeUndefined()
    expect(repositorySlug('/local/path/repo')).toBeUndefined()
  })
})

const GH_OUTPUT = JSON.stringify([
  { number: 12, title: 'Fix the wizard', url: 'https://github.com/o/r/issues/12', state: 'OPEN', body: 'steps', labels: [{ name: 'bug' }, { name: 'ui' }] },
  { number: 13, title: 'Add export', url: 'https://github.com/o/r/issues/13', state: 'OPEN', body: '', labels: [{ name: 'enhancement' }] },
])

describe('parseIssueList', () => {
  it('reads number, title, url, labels, and body', () => {
    const issues = parseIssueList(GH_OUTPUT)
    expect(issues.map(issue => issue.number)).toEqual([12, 13])
    expect(issues[0]?.labels).toEqual(['bug', 'ui'])
    expect(issues[1]?.title).toBe('Add export')
  })

  it('throws instead of reporting zero issues when the payload is not an array', () => {
    expect(() => parseIssueList('{"message":"not found"}')).toThrow(/no issue array/)
    expect(() => parseIssueList('not json')).toThrow(/did not return JSON/)
  })

  it('throws when an issue lacks its identity', () => {
    expect(() => parseIssueList('[{"title":"x"}]')).toThrow(/without number, title, or url/)
  })
})

describe('board mapping', () => {
  it('sends a bug-labelled issue to Bugs and anything else to Backlog', () => {
    const [bug, feature] = parseIssueList(GH_OUTPUT)
    expect(columnFor(bug as never)).toBe('bugs')
    expect(columnFor(feature as never)).toBe('backlog')
  })

  it('recognizes a mirrored card by its issue number', () => {
    expect(mirrors({ issueNumber: 12 }, 12)).toBe(true)
    expect(mirrors({ issueNumber: 12 }, 13)).toBe(false)
    expect(mirrors({}, 12)).toBe(false)
  })
})
