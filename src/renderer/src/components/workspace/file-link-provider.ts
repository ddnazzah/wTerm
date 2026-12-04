import type { ILink, ILinkProvider } from '@xterm/xterm'
import type { FileLinkTarget, ProjectId } from '@shared/types'
import { findFileLinks, type FileLinkMatch } from '@shared/file-link'

/** The slice of xterm's Terminal this provider reads. */
interface LinkSource {
  buffer: {
    active: { getLine(y: number): { translateToString(trimRight?: boolean): string } | undefined }
  }
}

export interface FileLinkProviderDeps {
  /** The shell's working directory as last reported over OSC 697, if known. */
  getCwd: () => string | null
  /** Ask main which candidates exist; one result per path, in order. */
  resolve: (paths: string[], cwd: string | null) => Promise<(FileLinkTarget | null)[]>
  openProjectFile: (projectId: ProjectId, relPath: string, line?: number, column?: number) => void
  reveal: (absPath: string) => void
}

function toLink(
  match: FileLinkMatch,
  target: FileLinkTarget,
  y: number,
  deps: FileLinkProviderDeps
): ILink {
  return {
    text: match.text,
    // xterm cells are 1-based and the end is inclusive.
    range: { start: { x: match.start + 1, y }, end: { x: match.end, y } },
    activate: (event) => {
      // Same gesture as web links: a plain click stays free for selection.
      if (!event.metaKey && !event.ctrlKey) return
      if (target.kind === 'project') {
        deps.openProjectFile(target.projectId, target.relPath, match.line, match.column)
      } else {
        deps.reveal(target.absPath)
      }
    },
  }
}

/**
 * Makes file paths in terminal output ⌘/Ctrl-clickable. Candidates are found
 * by {@link findFileLinks} and only become links once main confirms they
 * exist, so prose like "and/or" never underlines. Text columns map 1:1 to
 * cells, so a row containing wide (CJK/emoji) characters before a path will
 * misplace that path's underline.
 */
export function createFileLinkProvider(
  term: LinkSource,
  deps: FileLinkProviderDeps
): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const text = term.buffer.active.getLine(y - 1)?.translateToString(true)
      const matches = text ? findFileLinks(text) : []
      if (matches.length === 0) return callback(undefined)
      deps
        .resolve(
          matches.map((m) => m.path),
          deps.getCwd()
        )
        .then((targets) => {
          const links = matches.flatMap((m, i) => {
            const target = targets[i]
            return target ? [toLink(m, target, y, deps)] : []
          })
          callback(links.length ? links : undefined)
        })
        .catch(() => callback(undefined))
    },
  }
}
