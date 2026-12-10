/** The documentation scanner: what it captures, and every noise source it must not. */

import { describe, expect, it } from 'vitest'
import { descends, isDocument, scanDocument } from '../src/docs-scan.ts'

describe('scanDocument', () => {
  it('captures an unchecked task box with its heading and line', () => {
    const text = ['# Plan', '', '## Phase 2', '', '- [ ] scan the docs', '- [x] already done'].join('\n')
    expect(scanDocument('guide/plan.md', text)).toEqual([
      { path: 'guide/plan.md', heading: 'Phase 2', line: 5, title: 'scan the docs' },
    ])
  })

  it('captures inline TODO and FIXME markers', () => {
    const text = ['# Notes', 'TODO: wire the gh source', 'some prose FIXME: rename this'].join('\n')
    const findings = scanDocument('NOTES.md', text)
    expect(findings.map(finding => finding.title)).toEqual(['TODO: wire the gh source', 'FIXME: rename this'])
    expect(findings.map(finding => finding.line)).toEqual([2, 3])
  })

  it('captures a heading that admits the section is not built', () => {
    const text = ['# Project', '## Implemented', '## Planned: issue sync', '## Deferred work'].join('\n')
    expect(scanDocument('README.md', text).map(finding => finding.title))
      .toEqual(['Planned: issue sync', 'Deferred work'])
  })

  it('ignores findings inside fenced code blocks, because an example is not a request', () => {
    const text = ['# Doc', '```md', '- [ ] example box', 'TODO: example marker', '```', '- [ ] real box'].join('\n')
    expect(scanDocument('guide/x.md', text).map(finding => finding.title)).toEqual(['real box'])
  })

  it('does not treat checked boxes or ordinary prose as work', () => {
    const text = ['# Doc', '- [x] done already', 'This sentence mentions nothing to do.'].join('\n')
    expect(scanDocument('guide/x.md', text)).toEqual([])
  })

  it('caps a long marker title so one line cannot bloat a card', () => {
    const long = `TODO: ${'x'.repeat(300)}`
    const [finding] = scanDocument('x.md', long)
    expect(finding?.title.length).toBeLessThanOrEqual(161)
    expect(finding?.title.endsWith('…')).toBe(true)
  })

  it('keeps findings ordered by line within one document', () => {
    const text = ['TODO: first', '- [ ] second', 'FIXME: third'].join('\n')
    const lines = scanDocument('x.md', text).map(finding => finding.line)
    expect(lines).toEqual([1, 2, 3])
  })
})

describe('repository paths', () => {
  it('descends into ordinary directories and skips dependency and build output', () => {
    expect(descends('guide')).toBe(true)
    expect(descends('node_modules')).toBe(false)
    expect(descends('dist')).toBe(false)
    expect(descends('.git')).toBe(false)
  })

  it('accepts Markdown documents outside skipped trees only', () => {
    expect(isDocument('guide/plan.md')).toBe(true)
    expect(isDocument('README.md')).toBe(true)
    expect(isDocument('guide/plan.txt')).toBe(false)
    expect(isDocument('node_modules/pkg/README.md')).toBe(false)
  })
})
