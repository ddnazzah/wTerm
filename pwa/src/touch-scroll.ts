import type { Terminal } from '@xterm/xterm'

// xterm renders its content in `.xterm-screen`, a sibling of the scrollable
// `.xterm-viewport`. Desktop scrolls via wheel events; on touch there is no
// wheel and the screen we're dragging isn't a descendant of the viewport, so a
// native finger-drag never scrolls it. We translate vertical drags into scroll
// ourselves. The terminal area must have `touch-action: none` in CSS, otherwise
// the browser claims the gesture for page panning before these handlers run.

/** Most wheel steps one touchmove may send, so a fast fling can't flood the PTY. */
const MAX_WHEEL_STEPS = 40

/** The slice of xterm's Terminal that scrolling reads. */
export interface ScrollTarget {
  buffer: { active: { type: 'normal' | 'alternate' } }
  scrollLines(amount: number): void
}

/** Make one-finger vertical drags scroll the terminal. */
export function setupTouchScroll(t: Terminal): void {
  const el = t.element
  if (!el) return

  let lastY = 0
  let lastX = 0
  let startY = 0
  let accum = 0
  let active = false
  let scrolling = false

  // Pixels per row, used to convert a finger delta into whole lines.
  const cellHeight = (): number => {
    const viewport = el.querySelector('.xterm-viewport') as HTMLElement | null
    const h = viewport?.clientHeight ?? el.clientHeight
    return Math.max(1, h / Math.max(1, t.rows))
  }

  el.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) {
        active = false
        return
      }
      active = true
      scrolling = false
      startY = lastY = e.touches[0].clientY
      lastX = e.touches[0].clientX
      accum = 0
    },
    { passive: true }
  )

  el.addEventListener(
    'touchmove',
    (e) => {
      if (!active || e.touches.length !== 1) return
      // Own the gesture from the very first move. iOS Safari decides at gesture
      // start whether IT will pan the page; if we let the initial sub-threshold
      // moves through uncancelled, Safari grabs the gesture and scrolls the page
      // for its whole duration — even once we start cancelling later events.
      e.preventDefault() // suppress native rubber-band / page pan / text selection
      const y = e.touches[0].clientY
      // A small threshold lets a plain tap focus the terminal without scrolling.
      if (!scrolling && Math.abs(y - startY) < 8) return
      scrolling = true
      accum += lastY - y // finger up => positive => scroll toward newest output
      lastY = y
      const ch = cellHeight()
      const lines = Math.trunc(accum / ch)
      if (lines !== 0) {
        accum -= lines * ch
        scrollByLines(t, lines, (direction) => dispatchWheel(el, direction, lastX, lastY))
      }
    },
    { passive: false }
  )

  el.addEventListener(
    'touchend',
    () => {
      // A tap (no scroll) focuses the terminal so the device keyboard opens.
      if (active && !scrolling) t.focus()
      active = false
      scrolling = false
    },
    { passive: true }
  )
  el.addEventListener(
    'touchcancel',
    () => {
      active = false
      scrolling = false
    },
    { passive: true }
  )
}

/**
 * Synthesize one wheel notch on the terminal element. xterm handles it exactly
 * as a desktop wheel: an app with mouse reporting on (Claude Code) gets a wheel
 * report in whatever encoding it asked for, and an alt-screen app without it
 * (less, vim) gets the arrow key xterm sends for wheels there.
 */
function dispatchWheel(el: HTMLElement, direction: 1 | -1, clientX: number, clientY: number): void {
  el.dispatchEvent(
    new WheelEvent('wheel', {
      deltaY: direction,
      deltaMode: WheelEvent.DOM_DELTA_LINE,
      clientX,
      clientY,
      bubbles: true,
      cancelable: true,
    })
  )
}

/**
 * Scroll by whole lines: the normal screen scrolls its own scrollback; an
 * alt-screen app has none, so it gets wheel steps and scrolls itself. Never
 * raw arrow keys — those are prompt history to an agent like Claude Code.
 */
export function scrollByLines(
  t: ScrollTarget,
  lines: number,
  wheel: (direction: 1 | -1) => void
): void {
  if (t.buffer.active.type !== 'alternate') {
    t.scrollLines(lines)
    return
  }
  const steps = Math.min(Math.abs(lines), MAX_WHEEL_STEPS)
  for (let i = 0; i < steps; i++) wheel(lines > 0 ? 1 : -1)
}
