import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitFileStatusMap } from '@shared/types'

// Kept apart from workspace.test.ts: these tests replace the git layer to hold
// a status run open, while that file exercises real repositories.
vi.mock('./discover', () => ({ discoverRepos: vi.fn() }))
vi.mock('./local', () => ({ getFileStatus: vi.fn(), getGitInfo: vi.fn() }))

import { discoverRepos } from './discover'
import { getFileStatus } from './local'
import { getWorkspaceFileStatus } from './workspace'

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
