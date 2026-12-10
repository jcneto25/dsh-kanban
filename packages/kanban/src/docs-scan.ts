/**
 * Reading a repository's own documents into Backlog candidates.
 *
 * Pure text analysis: given one file's path and contents, return what a human
 * should triage. No filesystem, no Context — the caller supplies the text, so
 * every rule here is testable without a repository.
 * @module @deepseek-ai/dsh-kanban/docs-scan
 */

/** One candidate the documentation offered. */
export interface DocFinding {
  /** Repository-relative path of the source document. */
  readonly path: string
  /** Heading the finding sits under, when one was found. */
  readonly heading?: string
  /** 1-based line the finding was read from. */
  readonly line: number
  /** What to put on the card. */
  readonly title: string
}

/** Documents a scan considers, in the order they are read. */
export const DEFAULT_DOC_GLOBS: readonly string[] = [
  'docs/**/*.md',
  'README.md',
  'CONTEXT.md',
  'AGENTS.md',
  '.agents/notes/**/*.md',
]

/** Directories never descended into: they hold no project intent. */
const SKIPPED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'lib', 'coverage', '.next', 'out', 'vendor',
])

/** Inline task markers that state work someone meant to do. */
const MARKERS = /\b(TODO|FIXME)\b\s*[:\-]?\s*(.*)$/u

/** An unchecked Markdown task box. */
const UNCHECKED = /^\s*[-*+]\s+\[ \]\s+(.*)$/u

/** A heading that declares the section is not built yet. */
const PENDING_HEADING = /^#{1,6}\s+(.*\b(?:pending|planned|not (?:yet )?implemented|future|todo|deferred|backlog)\b.*)$/iu

/** Cap on one finding's title, measured in characters. */
const MAX_TITLE = 160

/**
 * Trim a candidate into a card title.
 * @param text - raw captured text.
 * @param prefix - text the finished title carries, counted against the cap.
 * @returns the title, trimmed and capped including its prefix.
 */
function titleOf(text: string, prefix = ''): string {
  const clean = text.replace(/\s+/gu, ' ').trim()
  const full = `${prefix}${clean}`
  return full.length > MAX_TITLE ? `${full.slice(0, MAX_TITLE - 1).trimEnd()}…` : full
}

/**
 * Read one document into candidates.
 *
 * Three rules, each stating work someone wrote down: an unchecked task box, an
 * inline TODO/FIXME marker, and a heading admitting a section is not built.
 * Findings inside fenced code blocks are ignored — a document that shows
 * example Markdown is not asking for that example to be done.
 * @param path - repository-relative path the text came from.
 * @param text - the document's contents.
 * @returns every candidate found, in reading order.
 */
export function scanDocument(path: string, text: string): readonly DocFinding[] {
  const findings: DocFinding[] = []
  let heading: string | undefined
  let inFence = false
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string
    const lineNumber = index + 1
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence) continue

    const headingMatch = /^(#{1,6})\s+(.*)$/u.exec(line)
    if (headingMatch !== null) {
      heading = (headingMatch[2] as string).trim()
      const pending = PENDING_HEADING.exec(line)
      if (pending !== null) {
        findings.push({
          path,
          heading,
          line: lineNumber,
          title: titleOf(pending[1] as string),
        })
      }
      continue
    }

    const box = UNCHECKED.exec(line)
    if (box !== null) {
      const title = titleOf(box[1] as string)
      if (title.length > 0) findings.push({ path, ...heading === undefined ? {} : { heading }, line: lineNumber, title })
      continue
    }

    const marker = MARKERS.exec(line)
    if (marker !== null) {
      const label = `${marker[1] as string}: `
      const body = (marker[2] as string).replace(/^[`*_]+|[`*_]+$/gu, '').trim()
      if (body.length > 0) {
        findings.push({ path, ...heading === undefined ? {} : { heading }, line: lineNumber, title: titleOf(body, label) })
      }
    }
  }
  return findings
}

/**
 * Whether a directory name may be descended into.
 * @param name - one directory entry name.
 * @returns false for dependency, build, and VCS directories.
 */
export function descends(name: string): boolean {
  return !SKIPPED_DIRS.has(name) && !name.startsWith('.git')
}

/**
 * Whether one repository-relative path is a Markdown document a scan reads.
 * @param path - repository-relative path.
 * @returns true for a `.md` document outside a skipped directory.
 */
export function isDocument(path: string): boolean {
  if (!path.endsWith('.md')) return false
  return path.split('/').every(part => part === '' || descends(part))
}
