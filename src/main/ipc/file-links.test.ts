import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IPC, type FileLinkTarget } from '@shared/types'
import { registerFileLinksIpc, resolveFileLinkTarget } from './file-links'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  showItemInFolder: vi.fn(),
  projects: [] as { id: string; path: string; terminals: { id: string }[] }[],
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: never) => mocks.handlers.set(channel, handler) },
  shell: { showItemInFolder: mocks.showItemInFolder },
}))
vi.mock('../store/state', () => ({
  getProject: (id: string) => mocks.projects.find((p) => p.id === id),
  getProjectIdForTerminal: (tid: string) =>
    mocks.projects.find((p) => p.terminals.some((t) => t.id === tid))?.id,
}))

let base: string
let project: string
let outside: string
let home: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'wterm-file-links-'))
  project = join(base, 'project')
  outside = join(base, 'elsewhere')
  home = join(base, 'home')
  await mkdir(join(project, 'src', 'nested'), { recursive: true })
  await mkdir(outside, { recursive: true })
  await mkdir(join(home, 'notes'), { recursive: true })
  await writeFile(join(project, 'src', 'a.ts'), 'a')
  await writeFile(join(project, 'src', 'nested', 'b.ts'), 'b')
  await writeFile(join(project, 'README.md'), 'r')
  await writeFile(join(outside, 'log.txt'), 'l')
  await writeFile(join(home, 'notes', 'todo.md'), 't')
  mocks.projects.push({ id: 'p1', path: project, terminals: [{ id: 't1' }] })
  registerFileLinksIpc()
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(() => mocks.showItemInFolder.mockClear())

describe('resolveFileLinkTarget — against a real directory tree', () => {
  const ctx = (cwd: string | null = null) => ({ projectId: 'p1', projectRoot: project, cwd, home })

  test('resolves a project-relative path against the project root when no cwd is known', async () => {
    expect(await resolveFileLinkTarget('src/a.ts', ctx())).toEqual<FileLinkTarget>({
      kind: 'project',
      projectId: 'p1',
      relPath: 'src/a.ts',
    })
  })

  test('resolves a relative path against the shell cwd, not the project root', async () => {
    expect(await resolveFileLinkTarget('b.ts', ctx(join(project, 'src', 'nested')))).toEqual({
      kind: 'project',
      projectId: 'p1',
      relPath: 'src/nested/b.ts',
    })
  })

  test('resolves ../ relative to the shell cwd', async () => {
    expect(await resolveFileLinkTarget('../a.ts', ctx(join(project, 'src', 'nested')))).toEqual({
      kind: 'project',
      projectId: 'p1',
      relPath: 'src/a.ts',
    })
  })

  test('resolves an absolute path inside the project to a project file', async () => {
    expect(await resolveFileLinkTarget(join(project, 'README.md'), ctx())).toEqual({
      kind: 'project',
      projectId: 'p1',
      relPath: 'README.md',
    })
  })

  test('expands ~ to the home directory and treats it as external', async () => {
    expect(await resolveFileLinkTarget('~/notes/todo.md', ctx())).toEqual({
      kind: 'external',
      absPath: join(home, 'notes', 'todo.md'),
    })
  })

  test('treats a file outside the project as external', async () => {
    expect(await resolveFileLinkTarget(join(outside, 'log.txt'), ctx())).toEqual({
      kind: 'external',
      absPath: join(outside, 'log.txt'),
    })
  })

  test('treats a directory as external, even inside the project', async () => {
    expect(await resolveFileLinkTarget('src', ctx())).toEqual({
      kind: 'external',
      absPath: join(project, 'src'),
    })
  })

  test('returns null for a path that does not exist', async () => {
    expect(await resolveFileLinkTarget('src/missing.ts', ctx())).toBeNull()
  })

  test('ignores a relative (untrusted) cwd and falls back to the project root', async () => {
    expect(await resolveFileLinkTarget('src/a.ts', ctx('src/nested'))).toEqual({
      kind: 'project',
      projectId: 'p1',
      relPath: 'src/a.ts',
    })
  })

  test('does not treat a sibling folder sharing the project name prefix as inside', async () => {
    const sibling = `${project}-other`
    await mkdir(sibling, { recursive: true })
    await writeFile(join(sibling, 'x.ts'), 'x')
    expect(await resolveFileLinkTarget(join(sibling, 'x.ts'), ctx())).toEqual({
      kind: 'external',
      absPath: join(sibling, 'x.ts'),
    })
  })
})

describe('file-links IPC', () => {
  const resolveHandler = () => mocks.handlers.get(IPC.fileLinks.resolve)!
  const revealHandler = () => mocks.handlers.get(IPC.fileLinks.reveal)!

  test('resolve maps each candidate to a target or null, in order', async () => {
    const out = await resolveHandler()({}, 't1', join(project, 'src'), ['a.ts', 'nope.ts'])
    expect(out).toEqual([{ kind: 'project', projectId: 'p1', relPath: 'src/a.ts' }, null])
  })

  test('resolve returns all nulls for an unknown terminal', async () => {
    expect(await resolveHandler()({}, 'ghost', null, ['src/a.ts'])).toEqual([null])
  })

  test('resolve rejects malformed input instead of throwing', async () => {
    expect(await resolveHandler()({}, 't1', null, 'src/a.ts')).toEqual([])
    expect(await resolveHandler()({}, 't1', null, [42, 'src/a.ts'])).toEqual([
      null,
      { kind: 'project', projectId: 'p1', relPath: 'src/a.ts' },
    ])
  })

  test('resolve caps how many candidates one call may stat', async () => {
    const many = Array.from({ length: 500 }, () => 'src/a.ts')
    const out = (await resolveHandler()({}, 't1', null, many)) as unknown[]
    expect(out.length).toBeLessThan(500)
  })

  test('reveal shows an existing absolute path in the OS file manager', async () => {
    await revealHandler()({}, join(outside, 'log.txt'))
    expect(mocks.showItemInFolder).toHaveBeenCalledWith(join(outside, 'log.txt'))
  })

  test('reveal ignores relative, missing and non-string paths', async () => {
    await revealHandler()({}, 'log.txt')
    await revealHandler()({}, join(outside, 'missing.txt'))
    await revealHandler()({}, 7)
    expect(mocks.showItemInFolder).not.toHaveBeenCalled()
  })
})
