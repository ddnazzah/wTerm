import { describe, expect, test, vi } from 'vitest'
import type { ILink } from '@xterm/xterm'
import type { FileLinkTarget } from '@shared/types'
import { createFileLinkProvider, type FileLinkProviderDeps } from './file-link-provider'

/** Minimal stand-in for xterm's buffer: one string per (1-based) row. */
const fakeTerminal = (rows: string[]) => ({
  buffer: {
    active: {
      getLine: (y: number) =>
        y < rows.length ? { translateToString: () => rows[y] } : undefined,
    },
  },
})

const PROJECT_FILE: FileLinkTarget = { kind: 'project', projectId: 'p1', relPath: 'src/a.ts' }
const EXTERNAL_FILE: FileLinkTarget = { kind: 'external', absPath: '/tmp/log.txt' }

const makeDeps = (over: Partial<FileLinkProviderDeps> = {}): FileLinkProviderDeps => ({
  getCwd: () => '/repo/src',
  resolve: vi.fn(async (paths: string[]) => paths.map(() => PROJECT_FILE)),
  openProjectFile: vi.fn(),
  reveal: vi.fn(),
  ...over,
})

const links = (provider: ReturnType<typeof createFileLinkProvider>, y: number) =>
  new Promise<ILink[] | undefined>((done) => provider.provideLinks(y, done))

const click = (mod: { metaKey?: boolean; ctrlKey?: boolean }) =>
  ({ metaKey: false, ctrlKey: false, ...mod }) as MouseEvent

describe('createFileLinkProvider', () => {
  test('asks main to resolve every candidate on the row, with the shell cwd', async () => {
    const deps = makeDeps()
    const provider = createFileLinkProvider(fakeTerminal(['x src/a.ts and lib/b.ts:3']), deps)
    await links(provider, 1)
    expect(deps.resolve).toHaveBeenCalledWith(['src/a.ts', 'lib/b.ts'], '/repo/src')
  })

  test('reports 1-based, inclusive cell ranges covering just the path text', async () => {
    const provider = createFileLinkProvider(fakeTerminal(['x src/a.ts:12']), makeDeps())
    const [link] = (await links(provider, 1))!
    expect(link.text).toBe('src/a.ts:12')
    expect(link.range).toEqual({ start: { x: 3, y: 1 }, end: { x: 13, y: 1 } })
  })

  test('drops candidates that main says do not exist', async () => {
    const resolve = vi.fn(async () => [null, PROJECT_FILE])
    const provider = createFileLinkProvider(
      fakeTerminal(['and/or src/a.ts']),
      makeDeps({ resolve })
    )
    expect((await links(provider, 1))!.map((l) => l.text)).toEqual(['src/a.ts'])
  })

  test('returns undefined without calling main when the row has no candidates', async () => {
    const deps = makeDeps()
    const provider = createFileLinkProvider(fakeTerminal(['hello world']), deps)
    expect(await links(provider, 1)).toBeUndefined()
    expect(deps.resolve).not.toHaveBeenCalled()
  })

  test('returns undefined for a row outside the buffer', async () => {
    const provider = createFileLinkProvider(fakeTerminal([]), makeDeps())
    expect(await links(provider, 5)).toBeUndefined()
  })

  test('returns undefined when resolving fails, instead of leaving xterm waiting', async () => {
    const resolve = vi.fn(async () => {
      throw new Error('ipc down')
    })
    const provider = createFileLinkProvider(fakeTerminal(['src/a.ts']), makeDeps({ resolve }))
    expect(await links(provider, 1)).toBeUndefined()
  })

  test('⌘/Ctrl-click on a project file opens it at the parsed line and column', async () => {
    const deps = makeDeps()
    const provider = createFileLinkProvider(fakeTerminal(['src/a.ts:12:4']), deps)
    const [link] = (await links(provider, 1))!
    link.activate(click({ metaKey: true }), link.text)
    expect(deps.openProjectFile).toHaveBeenCalledWith('p1', 'src/a.ts', 12, 4)
    link.activate(click({ ctrlKey: true }), link.text)
    expect(deps.openProjectFile).toHaveBeenCalledTimes(2)
  })

  test('⌘-click on an external file reveals it in the OS file manager', async () => {
    const deps = makeDeps({ resolve: vi.fn(async () => [EXTERNAL_FILE]) })
    const provider = createFileLinkProvider(fakeTerminal(['/tmp/log.txt']), deps)
    const [link] = (await links(provider, 1))!
    link.activate(click({ metaKey: true }), link.text)
    expect(deps.reveal).toHaveBeenCalledWith('/tmp/log.txt')
    expect(deps.openProjectFile).not.toHaveBeenCalled()
  })

  test('a plain click does nothing, so selection keeps working', async () => {
    const deps = makeDeps()
    const provider = createFileLinkProvider(fakeTerminal(['src/a.ts']), deps)
    const [link] = (await links(provider, 1))!
    link.activate(click({}), link.text)
    expect(deps.openProjectFile).not.toHaveBeenCalled()
    expect(deps.reveal).not.toHaveBeenCalled()
  })
})
