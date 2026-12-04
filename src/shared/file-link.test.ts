import { describe, expect, test } from 'vitest'
import { findFileLinks } from './file-link'

const paths = (text: string): string[] => findFileLinks(text).map((m) => m.path)

describe('findFileLinks — what counts as a path', () => {
  test('finds an absolute path', () => {
    expect(paths('error in /Users/me/app/src/main.ts here')).toEqual(['/Users/me/app/src/main.ts'])
  })

  test('finds home-relative, dot-relative and parent-relative paths', () => {
    expect(paths('~/notes/todo.md ./a/b.ts ../c/d.ts')).toEqual([
      '~/notes/todo.md',
      './a/b.ts',
      '../c/d.ts',
    ])
  })

  test('finds a bare project-relative path containing a slash', () => {
    expect(paths('Updated src/renderer/app.tsx')).toEqual(['src/renderer/app.tsx'])
  })

  test('finds a bare file name with an extension', () => {
    expect(paths('see README.md for details')).toEqual(['README.md'])
  })

  test('ignores plain words, version numbers and lone slashes', () => {
    expect(paths('hello world v0.9.1 1.2 / // ...')).toEqual([])
  })

  test('ignores web URLs, which the web-links addon already handles', () => {
    expect(paths('open https://example.com/a/b.html now')).toEqual([])
  })

  test('decodes a file:// URL into its path', () => {
    expect(paths('file:///Users/me/My%20Docs/a.txt')).toEqual(['/Users/me/My Docs/a.txt'])
  })
})

describe('findFileLinks — trimming surrounding punctuation', () => {
  test('drops quotes, brackets and trailing sentence punctuation', () => {
    expect(paths(`'src/a.ts', (src/b.ts). "src/c.ts"; [src/d.ts]`)).toEqual([
      'src/a.ts',
      'src/b.ts',
      'src/c.ts',
      'src/d.ts',
    ])
  })

  test('reports the span of the path text only, not the punctuation around it', () => {
    const text = 'at (src/a.ts:3)'
    const [m] = findFileLinks(text)
    expect(text.slice(m.start, m.end)).toBe('src/a.ts:3')
    expect(m.text).toBe('src/a.ts:3')
  })
})

describe('findFileLinks — line and column suffixes', () => {
  test('parses path:line', () => {
    expect(findFileLinks('src/a.ts:42')[0]).toMatchObject({ path: 'src/a.ts', line: 42 })
  })

  test('parses path:line:column, including a trailing colon from compiler output', () => {
    expect(findFileLinks('src/a.ts:42:7: error TS2322')[0]).toMatchObject({
      path: 'src/a.ts',
      line: 42,
      column: 7,
    })
  })

  test('leaves line and column unset when there is no suffix', () => {
    const [m] = findFileLinks('src/a.ts')
    expect(m.line).toBeUndefined()
    expect(m.column).toBeUndefined()
  })

  test('ignores a zero line number', () => {
    expect(findFileLinks('src/a.ts:0')[0]).toMatchObject({ path: 'src/a.ts', line: undefined })
  })
})

describe('findFileLinks — positions', () => {
  test('reports correct start/end for every match on a line', () => {
    const text = 'M  src/a.ts -> lib/b.ts'
    const spans = findFileLinks(text).map((m) => text.slice(m.start, m.end))
    expect(spans).toEqual(['src/a.ts', 'lib/b.ts'])
  })
})
