import { watch as fsWatch, promises as fs } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { GitFileStatusMap } from '@shared/types'

/** The part of node's FSWatcher this module relies on. */
export interface DirWatcher {
  on(event: 'error', listener: () => void): unknown
  close(): void
}

/** node's `fs.watch`, narrowed to how it is used here so tests can stand in for it. */
export type WatchDir = (
  dir: string,
  options: { recursive: boolean },
  listener: (event: string, filename: string | Buffer | null) => void
) => DirWatcher

/** The project root itself, when it is a repo. */
const ROOT_REL = ''

/**
 * Remembers each repo's last `git status` and only lets it run again after
 * something in that repo changed on disk.
 *
 * `git status` walks the whole working tree, so asking again on a timer costs
 * the same whether or not anything changed. One recursive watch on the project
 * folder tells us which repos were touched; the rest answer from memory.
 *
 * A status is trusted only while a watch covers the repo. If watching is not
 * possible, every read runs git — slower, never stale.
 */
export class RepoStatusCache {
  /** Last status per repo rel; an entry exists only while it is still current. */
  private readonly current = new Map<string, GitFileStatusMap>()
  private readonly changeCounts = new Map<string, number>()
  private projectWideChanges = 0
  private projectWatcher: DirWatcher | null = null
  /** Per repo rel: the watch on its out-of-tree git dir, or null when it has none. */
  private readonly gitDirWatchers = new Map<string, DirWatcher | null>()

  constructor(
    private readonly projectPath: string,
    private readonly watchDir: WatchDir = fsWatch
  ) {}

  /** The repo's status: remembered if nothing changed since, otherwise from `load`. */
  async read(rel: string, load: () => Promise<GitFileStatusMap>): Promise<GitFileStatusMap> {
    const remembered = this.current.get(rel)
    if (remembered) return remembered

    const isWatched = this.watchProject() && (await this.watchGitDir(rel))
    const changesBefore = this.changeCount(rel)
    const status = await load()
    // a change that landed while git was running may not be in this result
    if (isWatched && this.changeCount(rel) === changesBefore) this.current.set(rel, status)
    return status
  }

  dispose(): void {
    this.projectWatcher?.close()
    this.projectWatcher = null
    for (const watcher of this.gitDirWatchers.values()) watcher?.close()
    this.gitDirWatchers.clear()
    this.current.clear()
  }

  private changeCount(rel: string): number {
    return this.projectWideChanges + (this.changeCounts.get(rel) ?? 0)
  }

  private noteChange(rel: string): void {
    this.changeCounts.set(rel, (this.changeCounts.get(rel) ?? 0) + 1)
    this.current.delete(rel)
  }

  private noteProjectWideChange(): void {
    this.projectWideChanges += 1
    this.current.clear()
  }

  private onProjectEvent(filename: string | Buffer | null): void {
    if (filename === null) {
      this.noteProjectWideChange()
      return
    }
    // child repos are direct children of the project, so the first path
    // segment names the repo; the root repo spans everything
    const topLevelName = String(filename).split(sep)[0] ?? ROOT_REL
    this.noteChange(topLevelName)
    this.noteChange(ROOT_REL)
  }

  /** Ensure the project tree is watched. False when it cannot be. */
  private watchProject(): boolean {
    if (this.projectWatcher) return true
    try {
      const watcher = this.watchDir(this.projectPath, { recursive: true }, (_event, filename) =>
        this.onProjectEvent(filename)
      )
      watcher.on('error', () => this.dropProjectWatcher())
      this.projectWatcher = watcher
      return true
    } catch {
      // folder missing, or no recursive watching on this platform: stay uncached
      return false
    }
  }

  private dropProjectWatcher(): void {
    this.projectWatcher?.close()
    this.projectWatcher = null
    this.noteProjectWideChange()
  }

  /**
   * A linked worktree keeps its index and HEAD in a git dir outside its own
   * folder, so a commit there changes the status without touching any file the
   * project watch sees. Watch that git dir too. False when it cannot be watched.
   */
  private async watchGitDir(rel: string): Promise<boolean> {
    if (this.gitDirWatchers.has(rel)) return true
    const gitDir = await linkedGitDir(join(this.projectPath, rel))
    if (gitDir === null) {
      this.gitDirWatchers.set(rel, null)
      return true
    }
    try {
      const watcher = this.watchDir(gitDir, { recursive: false }, () => this.noteChange(rel))
      watcher.on('error', () => this.dropGitDirWatcher(rel))
      this.gitDirWatchers.set(rel, watcher)
      return true
    } catch {
      // git dir missing (a pruned worktree): stay uncached for this repo
      return false
    }
  }

  private dropGitDirWatcher(rel: string): void {
    this.gitDirWatchers.get(rel)?.close()
    this.gitDirWatchers.delete(rel)
    this.noteChange(rel)
  }
}

/** The out-of-tree git dir a linked worktree's `.git` file points at, else null. */
async function linkedGitDir(repoPath: string): Promise<string | null> {
  let pointer: string
  try {
    pointer = await fs.readFile(join(repoPath, '.git'), 'utf-8')
  } catch {
    // `.git` is a directory (an ordinary repo) or absent: nothing out of tree
    return null
  }
  const match = /^gitdir: (.+)$/m.exec(pointer)
  return match ? resolve(repoPath, match[1]!.trim()) : null
}
