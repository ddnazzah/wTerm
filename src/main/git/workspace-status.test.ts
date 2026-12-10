import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitFileStatusMap } from '@shared/types'

// Kept apart from workspace.test.ts: these tests replace the git layer to hold
// a status run open, while that file exercises real repositories.
vi.mock('./discover', () => ({ discoverRepos: vi.fn() }))
vi.mock('./local', () => ({ getFileStatus: vi.fn(), getGitInfo: vi.fn() }))

import { discoverRepos } from './discover'
import { getFileStatus } from './local'
import { getWorkspaceFileStatus } from './workspace'

// Neither path exists on disk, so they cannot be watched for changes and every
// status run goes to git — which is what the in-flight tests below rely on.
const PROJECT = '/projects/multi'
const OTHER_PROJECT = '/projects/other'
const REPOS = [
  { rel: 'api', name: 'api' },
  { rel: 'web', name: 'web' },
]

/** A `git status` that stays running until the test releases it. */
function holdStatusOpen(): { release: (map: GitFileStatusMap) => void } {
  const waiting: Array<(map: GitFileStatusMap) => void> = []
  vi.mocked(getFileStatus).mockImplementation(
    () => new Promise<GitFileStatusMap>((resolve) => waiting.push(resolve))
  )
  return { release: (map) => waiting.splice(0).forEach((resolve) => resolve(map)) }
}

/** Let the awaited repo discovery settle so the status calls have been made. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('getWorkspaceFileStatus', () => {
  beforeEach(() => {
    vi.mocked(getFileStatus).mockReset()
    vi.mocked(discoverRepos).mockReset().mockResolvedValue(REPOS)
  })

  it('does not start another git status while one is still running for the project', async () => {
    const status = holdStatusOpen()

    // the explorer polls on a timer; slow repos must not stack up a run per tick
    const polls = [1, 2, 3, 4, 5].map(() => getWorkspaceFileStatus(PROJECT))
    await flush()

    expect(getFileStatus).toHaveBeenCalledTimes(REPOS.length)

    status.release({ 'a.ts': 'modified' })
    const results = await Promise.all(polls)
    const expected = { 'api/a.ts': 'modified', 'web/a.ts': 'modified' }
    expect(results).toEqual(polls.map(() => expected))
  })

  it('runs git status again once the previous run has finished', async () => {
    const status = holdStatusOpen()

    const first = getWorkspaceFileStatus(PROJECT)
    await flush()
    status.release({ 'a.ts': 'modified' })
    await first

    const second = getWorkspaceFileStatus(PROJECT)
    await flush()
    status.release({ 'b.ts': 'added' })

    expect(await second).toEqual({ 'api/b.ts': 'added', 'web/b.ts': 'added' })
    expect(getFileStatus).toHaveBeenCalledTimes(REPOS.length * 2)
  })

  it('keeps runs for different projects independent', async () => {
    const status = holdStatusOpen()

    const polls = [getWorkspaceFileStatus(PROJECT), getWorkspaceFileStatus(OTHER_PROJECT)]
    await flush()

    expect(getFileStatus).toHaveBeenCalledTimes(REPOS.length * 2)
    expect(getFileStatus).toHaveBeenCalledWith(`${PROJECT}/api`)
    expect(getFileStatus).toHaveBeenCalledWith(`${OTHER_PROJECT}/api`)

    status.release({})
    await Promise.all(polls)
  })

  it('starts a fresh run after a failed one instead of replaying the failure', async () => {
    vi.mocked(discoverRepos).mockRejectedValueOnce(new Error('disk gone'))
    await expect(getWorkspaceFileStatus(PROJECT)).rejects.toThrow('disk gone')

    vi.mocked(getFileStatus).mockResolvedValue({ 'a.ts': 'modified' })
    expect(await getWorkspaceFileStatus(PROJECT)).toEqual({
      'api/a.ts': 'modified',
      'web/a.ts': 'modified',
    })
  })
})

describe('getWorkspaceFileStatus on a project folder that can be watched', () => {
  let project = ''

  beforeEach(async () => {
    // realpath: macOS reports events against /private/var, not the /var symlink
    project = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'wterm-status-')))
    await Promise.all(REPOS.map((repo) => fs.mkdir(join(project, repo.rel))))
    vi.mocked(discoverRepos).mockReset().mockResolvedValue(REPOS)
    vi.mocked(getFileStatus).mockReset().mockResolvedValue({ 'a.ts': 'modified' })
  })

  afterEach(async () => {
    await fs.rm(project, { recursive: true, force: true })
  })

  /**
   * Poll until a poll is answered without running git, and return its result.
   * The OS can deliver the events for the folders created in setup a little
   * after the first poll, which costs an extra run before things go quiet.
   */
  async function pollUntilAnsweredFromMemory(): Promise<GitFileStatusMap> {
    return vi.waitFor(
      async () => {
        vi.mocked(getFileStatus).mockClear()
        const status = await getWorkspaceFileStatus(project)
        expect(getFileStatus).not.toHaveBeenCalled()
        return status
      },
      { timeout: 5000, interval: 50 }
    )
  }

  it('answers a repeat poll without running git once nothing is changing', async () => {
    const fromGit = await getWorkspaceFileStatus(project)
    expect(fromGit).toEqual({ 'api/a.ts': 'modified', 'web/a.ts': 'modified' })

    expect(await pollUntilAnsweredFromMemory()).toEqual(fromGit)
  })

  // That a change in one repo leaves the others untouched is covered in
  // status-cache.test.ts, where events are delivered deterministically.
  it('runs git again for a repo after one of its files changes', async () => {
    await pollUntilAnsweredFromMemory()

    await fs.writeFile(join(project, 'web', 'b.ts'), 'new file')

    await vi.waitFor(
      async () => {
        await getWorkspaceFileStatus(project)
        expect(getFileStatus).toHaveBeenCalledWith(join(project, 'web'))
      },
      { timeout: 5000, interval: 50 }
    )
  })
})
