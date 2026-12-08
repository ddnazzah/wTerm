import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PtyManager } from './manager'

/** Fake node-pty: each spawn records its data/exit callbacks so tests can drive it. */
const ptys = vi.hoisted(
  () =>
    new Map<
      string,
      { data: (d: string) => void; exit: (e: { exitCode: number }) => void }
    >()
)

vi.mock('electron', () => ({}))
vi.mock('node-pty', () => ({
  spawn: (_shell: string, _args: string[], opts: { env: Record<string, string> }) => {
    const handlers = { data: (_d: string) => {}, exit: (_e: { exitCode: number }) => {} }
    ptys.set(opts.env.WTERM_TERMINAL_ID, handlers)
    return {
      pid: 1,
      onData: (cb: (d: string) => void) => (handlers.data = cb),
      onExit: (cb: (e: { exitCode: number }) => void) => (handlers.exit = cb),
      write: () => {},
      resize: () => {},
      kill: () => {},
    }
  },
}))
vi.mock('./shell-integration', () => ({
  getDefaultShell: () => '/bin/zsh',
  prepareShellIntegration: (_shell: string, env: Record<string, string>) => ({ args: [], env }),
}))

/** OSC 0 — set window title — as an agent writes it. */
const setTitle = (title: string): string => `\x1b]0;${title}\x07`

describe('PtyManager.activitySnapshot — what a reloaded window is seeded with', () => {
  let pty: PtyManager

  beforeEach(() => {
    vi.useFakeTimers()
    ptys.clear()
    pty = new PtyManager()
  })
  afterEach(() => vi.useRealTimers())

  test('reports the latest title of every session that has one', () => {
    pty.create({ id: 't1', cwd: '/' })
    pty.create({ id: 't2', cwd: '/' })
    ptys.get('t1')!.data(setTitle('◐ Fix login redirect'))
    ptys.get('t2')!.data(setTitle('✳ Write release notes'))

    const byId = Object.fromEntries(pty.activitySnapshot().map((p) => [p.id, p]))
    expect(byId.t1).toMatchObject({ id: 't1', title: '◐ Fix login redirect' })
    expect(byId.t2).toMatchObject({ id: 't2', title: '✳ Write release notes' })
  })

  test('carries the same status a live activity event would', () => {
    const seen: unknown[] = []
    pty.addSink({ onActivity: (p) => seen.push(p) })
    pty.create({ id: 't1', cwd: '/' })
    ptys.get('t1')!.data(setTitle('◐ Fix login redirect'))

    expect(pty.activitySnapshot()).toEqual([seen.at(-1)])
  })

  test('omits sessions with no detected activity yet', () => {
    pty.create({ id: 't1', cwd: '/' })
    expect(pty.activitySnapshot()).toEqual([])
  })

  test('drops a session once its PTY exits', () => {
    pty.create({ id: 't1', cwd: '/' })
    ptys.get('t1')!.data(setTitle('◐ Fix login redirect'))
    ptys.get('t1')!.exit({ exitCode: 0 })
    expect(pty.activitySnapshot()).toEqual([])
  })
})
