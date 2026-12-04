import { ipcMain, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { IPC, type FileLinkTarget, type ProjectId, type TerminalId } from '@shared/types'
import { getProject, getProjectIdForTerminal } from '../store/state'

/** Upper bound on stats per hover — one terminal row never holds more paths. */
const MAX_CANDIDATES = 64
const MAX_PATH_LENGTH = 4096

export interface FileLinkContext {
  projectId: ProjectId
  projectRoot: string
  /** The shell's working directory as last reported over OSC 697, if any. */
  cwd: string | null
  home: string
}

function toAbsolute(path: string, ctx: FileLinkContext): string {
  if (path === '~' || path.startsWith('~/')) return join(ctx.home, path.slice(1))
  // The cwd comes from the renderer; only an absolute one is a usable base.
  const base = ctx.cwd && isAbsolute(ctx.cwd) ? ctx.cwd : ctx.projectRoot
  return resolve(base, path)
}

function projectRelative(root: string, abs: string): string | null {
  const normRoot = resolve(root)
  if (!abs.startsWith(normRoot + sep)) return null
  return relative(normRoot, abs).split(sep).join('/')
}

/** Check a path printed in a terminal against the disk and classify it. */
export async function resolveFileLinkTarget(
  path: string,
  ctx: FileLinkContext
): Promise<FileLinkTarget | null> {
  const abs = toAbsolute(path, ctx)
  const stat = await fs.stat(abs).catch(() => null)
  if (!stat) return null
  const relPath = stat.isFile() ? projectRelative(ctx.projectRoot, abs) : null
  if (relPath) return { kind: 'project', projectId: ctx.projectId, relPath }
  return { kind: 'external', absPath: abs }
}

function contextForTerminal(terminalId: unknown, cwd: unknown): FileLinkContext | null {
  if (typeof terminalId !== 'string') return null
  const projectId = getProjectIdForTerminal(terminalId)
  const project = projectId ? getProject(projectId) : undefined
  if (!project) return null
  return {
    projectId: project.id,
    projectRoot: project.path,
    cwd: typeof cwd === 'string' ? cwd : null,
    home: homedir(),
  }
}

const isUsablePath = (p: unknown): p is string =>
  typeof p === 'string' && p.length > 0 && p.length <= MAX_PATH_LENGTH

export function registerFileLinksIpc(): void {
  ipcMain.handle(
    IPC.fileLinks.resolve,
    async (_e, terminalId: TerminalId, cwd: string | null, paths: string[]) => {
      if (!Array.isArray(paths)) return []
      const candidates = paths.slice(0, MAX_CANDIDATES)
      const ctx = contextForTerminal(terminalId, cwd)
      return Promise.all(
        candidates.map((p) =>
          ctx && isUsablePath(p) ? resolveFileLinkTarget(p, ctx) : Promise.resolve(null)
        )
      )
    }
  )

  // Reveal rather than open: a path in terminal output is untrusted, and
  // opening it with its default app could launch a script or an .app bundle.
  ipcMain.handle(IPC.fileLinks.reveal, async (_e, absPath: string): Promise<void> => {
    if (!isUsablePath(absPath) || !isAbsolute(absPath)) return
    const exists = await fs.stat(absPath).then(
      () => true,
      () => false
    )
    if (exists) shell.showItemInFolder(absPath)
  })
}
