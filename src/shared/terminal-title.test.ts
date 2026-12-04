import { describe, expect, test } from 'vitest'
import { agentTaskTitle, cleanTitle, stripSpinner } from './terminal-title'

describe('stripSpinner', () => {
  test('removes a leading braille spinner frame and separator', () => {
    expect(stripSpinner('⠋ · Refactoring the parser')).toBe('Refactoring the parser')
  })

  test('removes the ✳ marker prefix', () => {
    expect(stripSpinner('✳ Running tests')).toBe('Running tests')
  })

  test('removes the circle frames current Claude Code animates with', () => {
    // The regression: these are what 2.1.235 actually writes, and leaving them
    // in renders a half-black circle flickering beside the terminal name.
    expect(stripSpinner('◐ OK')).toBe('OK')
    expect(stripSpinner('◑ Exploring the codebase')).toBe('Exploring the codebase')
    expect(stripSpinner('◒ Claude Code')).toBe('Claude Code')
    expect(stripSpinner('◓ OK')).toBe('OK')
  })

  test('leaves an undecorated title untouched', () => {
    expect(stripSpinner('claude — main')).toBe('claude — main')
  })

  test('returns empty string when the title is only decoration', () => {
    expect(stripSpinner('⣿ ')).toBe('')
  })
})

describe('cleanTitle', () => {
  test('strips decoration and trims', () => {
    expect(cleanTitle('⠙ ·  Building  ')).toBe('Building')
  })

  test('collapses a decoration-only title to null so the name shows instead', () => {
    expect(cleanTitle('⠿')).toBeNull()
  })

  test('returns null for null, undefined, and empty input', () => {
    expect(cleanTitle(null)).toBeNull()
    expect(cleanTitle(undefined)).toBeNull()
    expect(cleanTitle('   ')).toBeNull()
  })

  test('passes through a plain title', () => {
    expect(cleanTitle('Terminal work')).toBe('Terminal work')
  })
})

describe('cleanTitle — the agent placeholder title', () => {
  test('treats the bare "Claude Code" placeholder as no title, so the saved name shows', () => {
    // A resumed session shows this until the next prompt; letting it win would
    // replace the restored task name with the product name.
    expect(cleanTitle('✳ Claude Code')).toBeNull()
    expect(cleanTitle('◐ Claude Code')).toBeNull()
    expect(cleanTitle('Claude Code')).toBeNull()
  })

  test('keeps a task title that merely mentions the product', () => {
    expect(cleanTitle('✳ Fix Claude Code hook')).toBe('Fix Claude Code hook')
  })
})

describe('agentTaskTitle', () => {
  test('returns the task text of a glyph-decorated agent title', () => {
    expect(agentTaskTitle('✳ Fix login redirect')).toBe('Fix login redirect')
    expect(agentTaskTitle('◑ Exploring the codebase')).toBe('Exploring the codebase')
    expect(agentTaskTitle('⠋ · Refactoring the parser')).toBe('Refactoring the parser')
  })

  test('ignores the placeholder title an agent shows before its first prompt', () => {
    expect(agentTaskTitle('✳ Claude Code')).toBeNull()
  })

  test('ignores undecorated titles, which shells and editors set', () => {
    expect(agentTaskTitle('vim notes.md')).toBeNull()
    expect(agentTaskTitle('me@host: ~/repo')).toBeNull()
  })

  test('ignores empty, decoration-only and missing titles', () => {
    expect(agentTaskTitle('✳ ')).toBeNull()
    expect(agentTaskTitle('')).toBeNull()
    expect(agentTaskTitle(null)).toBeNull()
    expect(agentTaskTitle(undefined)).toBeNull()
  })
})
