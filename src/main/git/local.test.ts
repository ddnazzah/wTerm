import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { getFileStatus, getGitInfo } from './local'

const run = promisify(execFile)

describe('getGitInfo', () => {
  it('reports a fresh zero-commit repo as a repo with its unborn branch', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'wterm-unborn-'))
    try {
      await run('git', ['init', '-q'], { cwd: dir })
      const info = await getGitInfo(dir)
      expect(info.isRepo).toBe(true)
      expect(info.branch).toBeTruthy()
      expect(info.hasUpstream).toBe(false)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('still returns empty info for a non-repo directory', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'wterm-plain-'))
    try {
      expect((await getGitInfo(dir)).isRepo).toBe(false)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})

describe('getFileStatus', () => {
  it('does not rewrite the index, so a background poll never holds index.lock', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'wterm-status-readonly-'))
    try {
      await run('git', ['init', '-q'], { cwd: dir })
      await fs.writeFile(join(dir, 'a.txt'), 'same content')
      await run('git', ['add', 'a.txt'], { cwd: dir })
      // Same bytes, new timestamp: the index's cached stat data is now out of
      // date, which is exactly when a plain `git status` locks and rewrites it.
      const later = new Date(Date.now() + 60_000)
      await fs.utimes(join(dir, 'a.txt'), later, later)
      const indexBefore = await fs.readFile(join(dir, '.git', 'index'))

      expect(await getFileStatus(dir)).toEqual({ 'a.txt': 'added' })

      const indexAfter = await fs.readFile(join(dir, '.git', 'index'))
      expect(indexAfter.equals(indexBefore)).toBe(true)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
