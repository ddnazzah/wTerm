import { describe, expect, test, vi } from 'vitest'
import { scrollByLines, type ScrollTarget } from './touch-scroll'

const terminal = (type: 'normal' | 'alternate') => ({
  buffer: { active: { type } },
  scrollLines: vi.fn<ScrollTarget['scrollLines']>(),
})

describe('scrollByLines', () => {
  test('scrolls the scrollback directly on the normal screen', () => {
    const t = terminal('normal')
    const wheel = vi.fn()
    scrollByLines(t, -3, wheel)
    expect(t.scrollLines).toHaveBeenCalledWith(-3)
    expect(wheel).not.toHaveBeenCalled()
  })

  test('hands a full-screen app one wheel step per line, never raw arrow keys', () => {
    // Regression: arrows reached Claude Code (alt screen + mouse reporting) as
    // ↑/↓, which it reads as prompt history instead of scrolling its output.
    const t = terminal('alternate')
    const wheel = vi.fn()
    scrollByLines(t, -3, wheel)
    expect(wheel.mock.calls).toEqual([[-1], [-1], [-1]])
    expect(t.scrollLines).not.toHaveBeenCalled()
  })

  test('swipe direction maps to wheel direction: positive lines scroll down', () => {
    const wheel = vi.fn()
    scrollByLines(terminal('alternate'), 2, wheel)
    expect(wheel.mock.calls).toEqual([[1], [1]])
  })

  test('caps the wheel steps for one long fling', () => {
    const wheel = vi.fn()
    scrollByLines(terminal('alternate'), -500, wheel)
    expect(wheel).toHaveBeenCalledTimes(40)
  })

  test('does nothing for a zero-line move', () => {
    const t = terminal('alternate')
    const wheel = vi.fn()
    scrollByLines(t, 0, wheel)
    expect(wheel).not.toHaveBeenCalled()
  })
})
