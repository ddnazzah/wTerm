import { ipcMain } from 'electron'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { IPC, type SessionActivityPayload, type TerminalRecord } from '@shared/types'
import type { PtyManager, PtySink } from '../pty/manager'
import { createTerminal, registerTerminalIpc } from './terminal'

const mocks = vi.hoisted(() => ({
  projects: [] as { id: string; path: string; terminals: TerminalRecord[] }[],
}))

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }))
vi.mock('../store/state', () => {
  const findProject = (id: string) => mocks.projects.find((p) => p.id === id)
  return {
    getState: () => ({ projects: mocks.projects }),
    getProject: findProject,
    getProjectIdForTerminal: (tid: string) =>
      mocks.projects.find((p) => p.terminals.some((t) => t.id === tid))?.id,
    upsertTerminal: (pid: string, record: TerminalRecord) => {
      const project = findProject(pid)
      const existing = project?.terminals.find((t) => t.id === record.id)
      if (existing) Object.assign(existing, record)
    },
    mutate: vi.fn(),
    removeTerminal: vi.fn(),
  }
})

/** A PtyManager that only records the sinks registered on it. */
function fakePty(): { pty: PtyManager; emitTitle: (id: string, title?: string) => void } {
  const sinks: PtySink[] = []
  const pty = { addSink: (s: PtySink) => (sinks.push(s), () => {}) } as unknown as PtyManager
  const emitTitle = (id: string, title?: string): void => {
    const payload = { id, status: 'idle', title, changedAt: 0 } as SessionActivityPayload
    for (const s of sinks) s.onActivity?.(payload)
  }
  return { pty, emitTitle }
}

const terminal = (over: Partial<TerminalRecord> = {}): TerminalRecord => ({
  id: 't1',
  name: 'Terminal 1',
  shell: '/bin/zsh',
  ...over,
})
const record = (): TerminalRecord => mocks.projects[0].terminals[0]

describe('agent task titles are saved as the tab name', () => {
  let emitTitle: (id: string, title?: string) => void

  beforeEach(() => {
    mocks.projects.length = 0
    mocks.projects.push({ id: 'p1', path: '/repo', terminals: [terminal()] })
    const fake = fakePty()
    emitTitle = fake.emitTitle
    registerTerminalIpc(fake.pty)
  })

  test('an agent task title renames an auto-named tab and marks it auto', () => {
    emitTitle('t1', '◐ Fix login redirect')
    expect(record()).toMatchObject({ name: 'Fix login redirect', nameSource: 'auto' })
  })

  test('the restart sequence keeps the task name: placeholder and silence do not erase it', () => {
    emitTitle('t1', '✳ Fix login redirect')
    // App restarts: the resumed agent shows its placeholder, then nothing.
    emitTitle('t1', '✳ Claude Code')
    emitTitle('t1', undefined)
    expect(record().name).toBe('Fix login redirect')
  })

  test('a newer task title replaces the older one', () => {
    emitTitle('t1', '✳ Fix login redirect')
    emitTitle('t1', '◑ Write release notes')
    expect(record().name).toBe('Write release notes')
  })

  test('a name the user set by hand is never overwritten', () => {
    mocks.projects[0].terminals[0] = terminal({ name: 'API server', nameSource: 'user' })
    emitTitle('t1', '✳ Fix login redirect')
    expect(record()).toMatchObject({ name: 'API server', nameSource: 'user' })
  })

  test('undecorated shell and editor titles do not rename the tab', () => {
    emitTitle('t1', 'vim notes.md')
    emitTitle('t1', 'me@host: ~/repo')
    expect(record().name).toBe('Terminal 1')
  })

  test('a title for an unknown terminal is ignored without throwing', () => {
    expect(() => emitTitle('ghost', '✳ Fix login redirect')).not.toThrow()
    expect(record().name).toBe('Terminal 1')
  })
})

describe('createTerminal on the restore path', () => {
  const RESUME = 'claude --resume owned-1'
  let create: ReturnType<typeof vi.fn>
  let pty: PtyManager

  beforeEach(() => {
    mocks.projects.length = 0
    mocks.projects.push({ id: 'p1', path: '/repo', terminals: [terminal()] })
    create = vi.fn()
    pty = { create } as unknown as PtyManager
  })

  test('starts the shell but holds the agent command when the restore plan defers it', () => {
    createTerminal(pty, { projectId: 'p1', id: 't1', startupCommand: RESUME, deferStartup: true })

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't1', startupCommand: RESUME, deferStartup: true })
    )
  })

  test('runs the startup command straight away when the plan does not defer it', () => {
    createTerminal(pty, { projectId: 'p1', id: 't1', startupCommand: RESUME })

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't1', startupCommand: RESUME, deferStartup: false })
    )
  })
})

describe('a tab back at its prompt forgets its agent', () => {
  const AGENT = { command: 'claude --dangerously-skip-permissions', cwd: '/repo' }
  type RunningCommandHandler = (event: unknown, id: string, agent: typeof AGENT | null) => void

  /** Register the IPC handlers and return the one the renderer's shell markers call. */
  function runningCommandHandler(dormantIds: string[]): RunningCommandHandler {
    vi.mocked(ipcMain.on).mockClear()
    const pty = {
      addSink: () => () => {},
      isDormant: (id: string) => dormantIds.includes(id),
    } as unknown as PtyManager
    registerTerminalIpc(pty)
    const registered = vi
      .mocked(ipcMain.on)
      .mock.calls.find(([channel]) => channel === IPC.terminals.runningCommand)
    return registered![1] as unknown as RunningCommandHandler
  }

  beforeEach(() => {
    mocks.projects.length = 0
    mocks.projects.push({ id: 'p1', path: '/repo', terminals: [terminal({ agent: AGENT })] })
  })

  test('once its agent has exited', () => {
    const reportRunningCommand = runningCommandHandler([])

    reportRunningCommand({}, 't1', null)

    expect(record().agent).toBeUndefined()
  })

  test('but a restored tab still waiting to be opened keeps the agent it will resume', () => {
    // Its shell is at a prompt only because the agent has not been relaunched
    // yet. Forgetting it here would turn the tab into a plain shell for good
    // if the app quits before anyone opens it.
    const reportRunningCommand = runningCommandHandler(['t1'])

    reportRunningCommand({}, 't1', null)

    expect(record().agent).toEqual(AGENT)
  })
})
