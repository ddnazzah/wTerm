/**
 * Finds file paths in a line of terminal output, so the terminal can make them
 * clickable. Matching is deliberately generous — main checks each candidate
 * against the disk before it becomes a link, so a false positive here costs
 * one stat, while a miss leaves a real path unclickable.
 */
export interface FileLinkMatch {
  /** The matched text, including any `:line:col` suffix. */
  text: string
  /** The path alone, with the suffix removed and `file://` decoded. */
  path: string
  line?: number
  column?: number
  /** Index into the input where the match starts (inclusive). */
  start: number
  /** Index into the input where the match ends (exclusive). */
  end: number
}

/** A run of characters that may hold a path; quotes and brackets split runs. */
const TOKEN = /[^\s'"`()<>[\]{}|]+/g
/** Punctuation that ends a sentence rather than a path. */
const TRAILING_PUNCTUATION = /[.,;:!?]+$/
/** `:line` or `:line:col` at the end of a token, as compilers print it. */
const POSITION_SUFFIX = /:(\d+)(?::(\d+))?$/
/** `name.ext` where the extension starts with a letter (so `v1.2` is not a file). */
const BARE_FILE_NAME = /^[\w@+-][\w.@+-]*\.[A-Za-z][A-Za-z0-9]{0,9}$/
const FILE_URL_PREFIX = 'file://'
const PATH_PREFIXES = ['/', '~/', './', '../']

function looksLikePath(path: string): boolean {
  if (!/[A-Za-z0-9]/.test(path)) return false
  if (PATH_PREFIXES.some((p) => path.startsWith(p))) return !path.startsWith('//')
  if (path.includes('/')) return true
  return BARE_FILE_NAME.test(path)
}

function toPositive(n: string | undefined): number | undefined {
  const v = n === undefined ? NaN : Number(n)
  return Number.isInteger(v) && v > 0 ? v : undefined
}

function decodeFileUrl(path: string): string | null {
  try {
    return decodeURIComponent(path.slice(FILE_URL_PREFIX.length))
  } catch {
    return null
  }
}

function parseToken(token: string, start: number): FileLinkMatch | null {
  const text = token.replace(TRAILING_PUNCTUATION, '')
  const suffix = POSITION_SUFFIX.exec(text)
  const rawPath = suffix ? text.slice(0, suffix.index) : text
  const isFileUrl = rawPath.startsWith(FILE_URL_PREFIX)
  if (!isFileUrl && rawPath.includes('://')) return null
  const path = isFileUrl ? decodeFileUrl(rawPath) : rawPath
  if (!path || !looksLikePath(path)) return null
  return {
    text,
    path,
    line: toPositive(suffix?.[1]),
    column: toPositive(suffix?.[2]),
    start,
    end: start + text.length,
  }
}

export function findFileLinks(line: string): FileLinkMatch[] {
  const matches: FileLinkMatch[] = []
  for (const m of line.matchAll(TOKEN)) {
    const match = parseToken(m[0], m.index ?? 0)
    if (match) matches.push(match)
  }
  return matches
}
