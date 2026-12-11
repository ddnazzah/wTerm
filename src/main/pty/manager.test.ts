import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { PtyManager } from './manager'

/** Fake node-pty: each spawn records its data/exit callbacks so tests can drive it. */
const ptys = vi.hoisted(
  () =>
    new Map<
      string,
      {
        data: (d: string) => void
        exit: (e: { exitCode: number }) => void
        /** Everything written to the shell's input, in order. */
        typed: string[]
      }
    >()
)

vi.mock('electron', () => ({}))
vi.mock('node-pty', () => ({
  spawn: (_shell: string, _args: string[], opts: { env: Record<string, string> }) => {
    const handlers = {
      data: (_d: string) => {},
      exit: (_e: { exitCode: number }) => {},
      typed: [] as string[],
    }
    ptys.set(opts.env.WTERM_TERMINAL_ID, handlers)
    return {
      pid: 1,
      onData: (cb: (d: string) => void) => (handlers.data = cb),
      onExit: (cb: (e: { exitCode: number }) => void) => (handlers.exit = cb),
      write: (d: string) => void handlers.typed.push(d),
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

/** OSC 133;D — the shell integration's "about to draw a prompt" marker. */
const PROMPT_READY = '\x1b]133;D\x07'
const RESUME = 'claude --resume abc'
/** How long the manager waits for a prompt marker before assuming the shell is ready. */
const NO_INTEGRATION_WAIT_MS = 1500

describe('PtyManager startup command', () => {
  let pty: PtyManager
  const typedInto = (id: string): string[] => ptys.get(id)!.typed

  beforeEach(() => {
    vi.useFakeTimers()
    ptys.clear()
    pty = new PtyManager()
  })
  afterEach(() => vi.useRealTimers())

  test('is typed at the first prompt when it is not deferred', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME })
    expect(typedInto('t1')).toEqual([])

    ptys.get('t1')!.data(PROMPT_READY)

    expect(typedInto('t1')).toEqual([`${RESUME}\r`])
  })

  test('is held back at the first prompt when deferred, leaving a plain shell', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })

    ptys.get('t1')!.data(PROMPT_READY)
    vi.advanceTimersByTime(NO_INTEGRATION_WAIT_MS * 10)

    expect(typedInto('t1')).toEqual([])
  })

  test('a deferred command is typed as soon as the tab is woken, once the shell is ready', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })
    ptys.get('t1')!.data(PROMPT_READY)

    pty.wake('t1')

    expect(typedInto('t1')).toEqual([`${RESUME}\r`])
  })

  test('a tab woken before its shell is ready waits for the first prompt', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })

    pty.wake('t1')
    expect(typedInto('t1')).toEqual([])

    ptys.get('t1')!.data(PROMPT_READY)
    expect(typedInto('t1')).toEqual([`${RESUME}\r`])
  })

  test('a shell without prompt markers counts as ready after the wait, and still holds a deferred command', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })
    ptys.get('t1')!.data('plain banner with no markers')
    vi.advanceTimersByTime(NO_INTEGRATION_WAIT_MS)
    expect(typedInto('t1')).toEqual([])

    pty.wake('t1')

    expect(typedInto('t1')).toEqual([`${RESUME}\r`])
  })

  test('waking again, or running more commands, never types it a second time', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })
    ptys.get('t1')!.data(PROMPT_READY)

    pty.wake('t1')
    pty.wake('t1')
    ptys.get('t1')!.data(PROMPT_READY)

    expect(typedInto('t1')).toEqual([`${RESUME}\r`])
  })

  test('waking only affects the tab that was woken', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })
    pty.create({ id: 't2', cwd: '/', startupCommand: RESUME, deferStartup: true })
    ptys.get('t1')!.data(PROMPT_READY)
    ptys.get('t2')!.data(PROMPT_READY)

    pty.wake('t2')

    expect(typedInto('t1')).toEqual([])
    expect(typedInto('t2')).toEqual([`${RESUME}\r`])
  })

  test('waking a tab with no startup command, or an unknown tab, does nothing', () => {
    pty.create({ id: 't1', cwd: '/' })
    ptys.get('t1')!.data(PROMPT_READY)

    pty.wake('t1')
    pty.wake('no-such-tab')

    expect(typedInto('t1')).toEqual([])
  })

  test('a tab is dormant only while it is holding back its startup command', () => {
    pty.create({ id: 'held', cwd: '/', startupCommand: RESUME, deferStartup: true })
    pty.create({ id: 'immediate', cwd: '/', startupCommand: RESUME })
    pty.create({ id: 'plain', cwd: '/', deferStartup: true })
    ptys.get('held')!.data(PROMPT_READY)

    expect(pty.isDormant('held')).toBe(true)
    expect(pty.isDormant('immediate')).toBe(false)
    expect(pty.isDormant('plain')).toBe(false)
    expect(pty.isDormant('no-such-tab')).toBe(false)

    pty.wake('held')
    expect(pty.isDormant('held')).toBe(false)
  })
})

describe('PtyManager — the title of a restored tab that has not been opened', () => {
  let pty: PtyManager
  /** What oh-my-zsh titles the window at every prompt. */
  const SHELL_TITLE = 'me@mac:~/Workspace/app'
  const liveTitles = (): (string | null)[] => {
    const seen: (string | null)[] = []
    pty.addSink({ onActivity: (p) => seen.push(p.title) })
    return seen
  }

  beforeEach(() => {
    vi.useFakeTimers()
    ptys.clear()
    pty = new PtyManager()
  })
  afterEach(() => vi.useRealTimers())

  test('the waiting shell\'s own title is not broadcast, so the saved task name stays the label', () => {
    const seen = liveTitles()
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })

    ptys.get('t1')!.data(PROMPT_READY + setTitle(SHELL_TITLE))

    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((title) => title === null)).toBe(true)
  })

  test('a reloaded window is not seeded with the waiting shell\'s title either', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })

    ptys.get('t1')!.data(PROMPT_READY + setTitle(SHELL_TITLE))

    expect(pty.activitySnapshot().map((p) => p.title)).toEqual([null])
  })

  test('a phone that connects is not seeded with the waiting shell\'s title (bridge reads activityFor)', () => {
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })

    ptys.get('t1')!.data(PROMPT_READY + setTitle(SHELL_TITLE))

    expect(pty.activityFor('t1')).toMatchObject({ title: null })
    pty.wake('t1')
    ptys.get('t1')!.data(setTitle('✳ Fix login redirect'))
    expect(pty.activityFor('t1')).toMatchObject({ title: '✳ Fix login redirect' })
  })

  test('once the tab is opened, the agent\'s titles are broadcast again', () => {
    const seen = liveTitles()
    pty.create({ id: 't1', cwd: '/', startupCommand: RESUME, deferStartup: true })
    ptys.get('t1')!.data(PROMPT_READY + setTitle(SHELL_TITLE))

    pty.wake('t1')
    ptys.get('t1')!.data(setTitle('◐ Fix login redirect'))

    expect(seen.at(-1)).toBe('◐ Fix login redirect')
    expect(pty.activitySnapshot().map((p) => p.title)).toEqual(['◐ Fix login redirect'])
  })

  test('a plain shell that holds nothing still broadcasts its title', () => {
    const seen = liveTitles()
    pty.create({ id: 't1', cwd: '/' })

    ptys.get('t1')!.data(PROMPT_READY + setTitle(SHELL_TITLE))

    expect(seen.at(-1)).toBe(SHELL_TITLE)
  })
})
