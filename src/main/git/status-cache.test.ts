import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GitFileStatusMap } from '@shared/types'
import { RepoStatusCache, type WatchDir } from './status-cache'

const PROJECT = join(tmpdir(), 'wterm-no-such-project')
const MODIFIED: GitFileStatusMap = { 'a.ts': 'modified' }
const ADDED: GitFileStatusMap = { 'b.ts': 'added' }

interface FakeWatch {
  dir: string
  recursive: boolean
  closed: boolean
  /** Deliver a file-system event the way node's fs.watch would. */
  emit: (filename: string | null) => void
  /** Deliver the watcher's own 'error' event (e.g. the directory was removed). */
  fail: () => void
}

/** A stand-in for fs.watch that records each watch and lets a test fire its events. */
function fakeWatcher(): { watchDir: WatchDir; watches: FakeWatch[] } {
  const watches: FakeWatch[] = []
  const watchDir: WatchDir = (dir, options, listener) => {
    let onError: () => void = () => {}
    const entry: FakeWatch = {
      dir,
      recursive: options.recursive,
      closed: false,
      emit: (filename) => listener('change', filename),
      fail: () => onError(),
    }
    watches.push(entry)
    return {
      on: (_event, cb) => {
        onError = cb
      },
      close: () => {
        entry.closed = true
      },
    }
  }
  return { watchDir, watches }
}

/** A `git status` stand-in returning the given maps in order, one per call. */
function loaderReturning(...maps: GitFileStatusMap[]): ReturnType<typeof vi.fn<() => Promise<GitFileStatusMap>>> {
  const load = vi.fn<() => Promise<GitFileStatusMap>>()
  for (const map of maps) load.mockResolvedValueOnce(map)
  return load
}

describe('RepoStatusCache', () => {
  it('reuses the last status while nothing in the repo has changed', async () => {
    const { watchDir } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)
    const load = loaderReturning(MODIFIED, ADDED)

    expect(await cache.read('api', load)).toEqual(MODIFIED)
    expect(await cache.read('api', load)).toEqual(MODIFIED)
    expect(await cache.read('api', load)).toEqual(MODIFIED)

    expect(load).toHaveBeenCalledTimes(1)
  })

  it('watches the whole project tree with a single recursive watch', async () => {
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)

    await cache.read('api', loaderReturning(MODIFIED))
    await cache.read('web', loaderReturning(MODIFIED))

    expect(watches.map((w) => ({ dir: w.dir, recursive: w.recursive }))).toEqual([
      { dir: PROJECT, recursive: true },
    ])
  })

  it('runs status again for a repo after a file inside it changes', async () => {
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)
    const load = loaderReturning(MODIFIED, ADDED)

    await cache.read('api', load)
    watches[0]!.emit(['api', 'src', 'b.ts'].join(sep))

    expect(await cache.read('api', load)).toEqual(ADDED)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('leaves other repos cached when only one repo changes', async () => {
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)
    const loadApi = loaderReturning(MODIFIED, ADDED)
    const loadWeb = loaderReturning(MODIFIED, ADDED)

    await cache.read('api', loadApi)
    await cache.read('web', loadWeb)
    watches[0]!.emit(['api', '.git', 'index'].join(sep))
    await cache.read('api', loadApi)
    await cache.read('web', loadWeb)

    expect(loadApi).toHaveBeenCalledTimes(2)
    expect(loadWeb).toHaveBeenCalledTimes(1)
  })

  it('treats any change under the project as a change to the root repo', async () => {
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)
    const load = loaderReturning(MODIFIED, ADDED)

    await cache.read('', load)
    watches[0]!.emit(['docs', 'notes.md'].join(sep))

    expect(await cache.read('', load)).toEqual(ADDED)
  })

  it('runs status again for every repo when an event does not say which file changed', async () => {
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)
    const loadApi = loaderReturning(MODIFIED, ADDED)
    const loadWeb = loaderReturning(MODIFIED, ADDED)

    await cache.read('api', loadApi)
    await cache.read('web', loadWeb)
    watches[0]!.emit(null)

    expect(await cache.read('api', loadApi)).toEqual(ADDED)
    expect(await cache.read('web', loadWeb)).toEqual(ADDED)
  })

  it('does not cache a status that a change overtook while git was still running', async () => {
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)
    let finishGit: (map: GitFileStatusMap) => void = () => {}
    const slowLoad = vi.fn(
      (): Promise<GitFileStatusMap> =>
        new Promise((resolve) => {
          finishGit = resolve
        })
    )

    const first = cache.read('api', slowLoad)
    await vi.waitFor(() => expect(slowLoad).toHaveBeenCalled())
    // the file is saved after git scanned it but before git exits
    watches[0]!.emit(['api', 'a.ts'].join(sep))
    finishGit(MODIFIED)
    await first

    const load = loaderReturning(ADDED)
    expect(await cache.read('api', load)).toEqual(ADDED)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('runs status on every read when the project cannot be watched', async () => {
    const watchDir: WatchDir = () => {
      throw new Error('recursive watch unavailable')
    }
    const cache = new RepoStatusCache(PROJECT, watchDir)
    const load = loaderReturning(MODIFIED, ADDED)

    expect(await cache.read('api', load)).toEqual(MODIFIED)
    expect(await cache.read('api', load)).toEqual(ADDED)
  })

  it('stops trusting cached status when the watcher fails, then watches again', async () => {
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)
    const load = loaderReturning(MODIFIED, ADDED)

    await cache.read('api', load)
    watches[0]!.fail()

    expect(watches[0]!.closed).toBe(true)
    expect(await cache.read('api', load)).toEqual(ADDED)
    expect(watches).toHaveLength(2)
  })

  it('closes its watchers on dispose', async () => {
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(PROJECT, watchDir)
    await cache.read('api', loaderReturning(MODIFIED))

    cache.dispose()

    expect(watches.every((w) => w.closed)).toBe(true)
  })
})

describe('RepoStatusCache with a linked worktree', () => {
  let project = ''
  afterEach(async () => {
    await fs.rm(project, { recursive: true, force: true })
  })

  /** A worktree's `.git` is a file pointing at a git dir outside the worktree. */
  async function makeLinkedWorktree(): Promise<string> {
    project = await fs.mkdtemp(join(tmpdir(), 'wterm-linked-'))
    const gitDir = join(project, 'main-repo', '.git', 'worktrees', 'task')
    await fs.mkdir(gitDir, { recursive: true })
    await fs.mkdir(join(project, 'task'))
    await fs.writeFile(join(project, 'task', '.git'), `gitdir: ${gitDir}\n`)
    return gitDir
  }

  it('runs status again when the worktree commits, which only touches its git dir', async () => {
    const gitDir = await makeLinkedWorktree()
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(project, watchDir)
    const load = loaderReturning(MODIFIED, {})

    await cache.read('task', load)
    const gitDirWatch = watches.find((w) => w.dir === gitDir)
    expect(gitDirWatch).toMatchObject({ recursive: false })
    gitDirWatch!.emit('index')

    expect(await cache.read('task', load)).toEqual({})
  })

  it('does not add a git dir watch for a repo whose .git is a plain directory', async () => {
    project = await fs.mkdtemp(join(tmpdir(), 'wterm-plain-repo-'))
    await fs.mkdir(join(project, 'api', '.git'), { recursive: true })
    const { watchDir, watches } = fakeWatcher()
    const cache = new RepoStatusCache(project, watchDir)

    await cache.read('api', loaderReturning(MODIFIED))

    expect(watches.map((w) => w.dir)).toEqual([project])
  })
})

describe('RepoStatusCache on the real file system', () => {
  let project = ''
  let cache: RepoStatusCache | null = null
  afterEach(async () => {
    cache?.dispose()
    await fs.rm(project, { recursive: true, force: true })
  })

  it('serves from memory until a real file write, then runs status again', async () => {
    // realpath: macOS reports events against /private/var, not the /var symlink
    project = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'wterm-watch-')))
    await fs.mkdir(join(project, 'api'))
    cache = new RepoStatusCache(project)
    const load = vi.fn<() => Promise<GitFileStatusMap>>().mockResolvedValue(MODIFIED)

    // The OS can deliver the event for the mkdir above just after the first
    // read; wait until a read is served from memory before making a change.
    await vi.waitFor(
      async () => {
        load.mockClear()
        await cache!.read('api', load)
        expect(load).not.toHaveBeenCalled()
      },
      { timeout: 5000, interval: 50 }
    )

    await fs.writeFile(join(project, 'api', 'a.ts'), 'changed')
    await vi.waitFor(
      async () => {
        await cache!.read('api', load)
        expect(load).toHaveBeenCalledTimes(1)
      },
      { timeout: 5000, interval: 50 }
    )

  })
})
