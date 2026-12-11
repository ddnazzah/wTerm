# Changelog

## 0.9.7

### Fixed

- **Tab names on saved agents you haven't opened**: after a restart, a tab still
  waiting to relaunch its agent keeps its saved task name in the sidebar and on
  your phone. In 0.9.6 it showed the shell's own title (such as `user@host:~/dir`)
  until you opened it, so you couldn't tell the sessions apart.

## 0.9.6

### Changed

- **Saved agents start when you open their tab**: after a restart, a tab that was
  running an agent comes back as a plain shell and re-runs the agent the first time
  you open it, on the desktop or your phone. Before, every saved agent relaunched at
  once on launch; with a dozen Claude tabs that was several GB of memory for
  sessions nobody was looking at.

## 0.9.5

### Fixed

- **High CPU in multi-repo projects**: with the file explorer open on a project
  folder holding many large repositories, wTerm no longer re-scans every repository
  every few seconds. It now re-checks a repository only after one of its files
  changes, so an idle project costs nothing.
- **Left-over `index.lock` files**: wTerm's background status checks no longer take
  git's index lock, so they can't block your own git commands or leave a stale lock
  behind.

## 0.9.4

### Fixed

- **Runaway git processes in multi-repo projects**: a project folder holding many
  large repositories no longer piles up hundreds of background `git status`
  processes until the machine runs out of memory. The file explorer now waits for
  a status check to finish before starting the next one.

## 0.9.3

### Fixed

- **Memory overshoot with busy terminals**: heavy terminal output (builds, long
  logs, agents streaming) no longer makes wTerm's memory climb. The background copy
  of each terminal used to fall behind fast output and hold the backlog in memory;
  it now keeps up (about 50× faster on bursts of small writes).

## 0.9.2

### Added

- **Clickable file paths in the terminal**: ⌘/Ctrl-click a path in terminal output
  (`src/app.ts:12:3`, `~/notes.md`, `file://…`) to open it. Project files open in
  the editor at that line; anything else is shown in Finder. Only paths that exist
  are underlined, and relative paths resolve from the shell's current folder.

### Fixed

- **Task names survive a restart**: a tab running Claude keeps its task name after
  wTerm restarts, instead of showing "Claude Code" or "Terminal N" until the next
  prompt. Names you set by hand are never overwritten.
- **Tab names after reloading the window**: reloading the window brings back each
  tab's task name and busy/needs-you dot right away, instead of leaving them blank
  until the agent next changes something.
- **Scrolling on the phone**: swiping in a Claude session on the mobile bridge now
  scrolls its output instead of cycling through prompt history.

## 0.9.1

### Changed

- **Autopilot lives on the session dot**: the `AUTO` tag is gone. A dotted ring
  around a session's status dot means Autopilot is on, and it turns into a spinning
  arc while Autopilot is choosing a reply. Right-click a session to switch Autopilot on or off and to see
  its recent decisions.

## 0.9.0

### Added

- **Autopilot**: a Claude session no longer sits idle waiting on a question with an
  obvious answer. When it stops, Autopilot reads what you asked for and answers the
  way you would: it takes the recommended option and keeps the session working until
  the goal is met, then notifies you once with a report. It hands back to you for
  anything your prompt didn't authorise (push, PR, merge, deletes, credentials,
  spending), after 25 replies, or when the session stops making progress. "Push when
  done" in your prompt counts as approval for a normal push. Every session has an
  `AUTO` tag in the sidebar to switch it off, and its tooltip lists what was chosen
  for you. Needs Claude Code signals (Settings → Agents); an existing install is
  updated automatically on first launch.
- **Changes and Files in one panel**: the Files and Source control buttons are now
  one right panel with a Changes | Files tab strip. Changes comes first, shows how
  many files differ, and on a clean tree offers Open Files and Search in Files.

## 0.8.2

### Fixed

- **Todos piling up**: a todo only closed when the background job happened to notice
  it was dealt with, so old ones lingered for days. A todo now closes as soon as you
  write in its session again, unless the session still shows it pending. Run
  `pnpm todos:install` once to pick up the new job.

## 0.8.1

### Fixed

- **Stale sessions on restart**: a tab that moved to another conversation with
  `/clear` or `/resume` came back on the one it was first launched with, sometimes
  weeks old. wTerm now follows the conversation each tab's Claude is really in and
  restores that one. Tabs that are already stale need one `/resume` by hand, then stay
  right.

## 0.8.0

### Added

- **Todos from your Claude sessions**: a background job reads recent sessions every
  30 minutes and lists what needs you in a new Todos tab, under Now, Tomorrow and
  Future. Tick or dismiss a todo, reopen its session, or send it to the board. Set it
  up once with `pnpm todos:install`.
- **Due dates**: a todo with a known day shows it, sits in Future until the day
  before, then moves to Tomorrow and Now by itself.
- **Apple Reminders**: dated todos are added to a `wTerm` list and alert at 9am on the
  day, even with wTerm closed. Closing the todo completes its reminder. macOS asks
  for permission the first time.

### Changed

- **Side bar**: Board, Notes, Todos and Terminal moved from the top bar to the right
  activity bar, and each icon shows its name on hover.

## 0.7.4

### Fixed

- **Mobile scrollback**: history replayed onto the phone was shredded — fragments
  down the left, single characters stacked at the right edge — while anything
  written after the phone connected looked fine. The snapshot was the raw pty
  byte log, which encodes the geometry of the terminal that produced it: hard
  wraps at the desktop's column count, and absolute cursor moves to columns a
  phone does not have, which clamp to its last column. Each client is now served
  from a headless terminal that holds cells rather than bytes, resized to that
  client's grid and reflowed by xterm before it is sent, so history arrives laid
  out for the screen about to draw it.

## 0.7.3

### Fixed

- **Buttons under the floating editor**: widening the floating window to 92% of
  the viewport in 0.7.2 pushed it under the right sidebar and the activity bar,
  where it swallowed every click meant for them — Refresh, New file and New
  folder simply did nothing. The card and its scrim are now sized and centred
  against the workspace's content area, so the panels around it stay live while
  a file is open. The same overlap, in its milder 0.7.1 form, was the cause of
  buttons that only responded near their outer edge.

## 0.7.2

### Added

- **Changes | File tabs**: opening a file with uncommitted work gives its tab a
  strip of two panes — Changes (the diff) first and selected by default, then
  File (the editable source). An unchanged file renders exactly as before. The
  diff is HEAD against the working tree, so the answer to "what changed since
  the last commit?" does not depend on what is staged; Source Control keeps its
  narrower per-group diffs.

### Fixed

- **Side-by-side mode**: the docked editor's left slot was a plain block, so the
  terminal collapsed to a 16px sliver and the split looked empty. The terminal
  now fills its half.
- **Floating editor size**: 92% x 92% of the viewport instead of 78% x 82%, and
  a size saved from a smaller window is now grown instead of sticking.
- **Confirm dialog** is centred rather than pinned near the top.
- **Editor position** survives toggling between a file's Changes and File panes.

## 0.7.1

### Fixed

- **Agent titles**: the spinner stripper knew braille frames and `✳` but not the
  circle frames (`◐◑◒◓`) current Claude Code animates with, so a working agent
  rendered as "◐ OK" in the sidebar with the glyph flickering beside the name.
  The detector and the stripper now share one alphabet and cannot drift apart.

### Changed

- **Session indicator**: `working` is a hollow ring instead of a filled dot.
  Shape now carries the meaning — hollow means work is in flight, filled means
  something wants you — so it no longer rests on telling accent yellow from
  orange in an 8px circle.

## 0.7.0

### Added

- **Project board**: cards with auto-dispatch to Claude workers, plus notes.
  Board and note tabs ride the normal tab machinery under a `wterm://` scheme,
  so ordering, ⌘1–9, drag-reorder and close all work unchanged.
- **Agent signals**: a local hook server Claude Code posts lifecycle events to,
  installable from Settings → Agent Signals, so session activity comes from the
  agent itself rather than terminal-output heuristics. One shared indicator
  function keeps the sidebar, project row and bottom dock in agreement.
- **Close confirmation**: ⌘W asks before ending a shell and whatever runs in it.

- **Explorer**: drag-and-drop move with indent guides; multi-select (shift range,
  cmd toggle, shift+arrow); delete acting on the whole selection; cut/copy/paste
  with Finder-style collision naming.
- **Editor**: preview for images, SVG, video, audio and PDF; VS Code-style
  breadcrumbs above the editor.
- **Source control**: staged / unstaged / merge groups with per-row stage,
  unstage and discard; a commit box; and a Monaco diff on click.
- **Commands**: global shortcuts routed through a keybinding registry with
  when-contexts, plus a ⌘⇧P command palette. Quick open understands VS Code's
  prefixes — `>` for commands, `:42` (or `:42:8`) to jump to a line. Shortcuts
  are rebindable from Settings → Keyboard Shortcuts.
- **Search**: project-wide search panel backed by `git grep`, with match-case,
  whole-word and regex toggles, results grouped by file, replace-in-files, and clicking a result opens the
  file scrolled to the matching line.

- **Editor**: open files are watched for external changes. A clean tab reloads
  silently; a tab with unsaved edits shows a conflict banner offering the disk
  version or your own. Useful when an agent edits a file you have open.

### Changed

- Editor adopts VS Code's own defaults — sticky scroll, bracket-pair
  colorization, indent guides, `detectIndentation`. Note a file that clearly
  uses tabs now keeps them even when the configured default is spaces.
- Chrome uses VS Code codicons and design tokens taken from the upstream repo.
- The file modal sizes to the viewport (78% x 82%, width capped at 1800px)
  instead of a fixed 900x600, and re-fits on window resize.

### Fixed

- **Terminals losing all user config** (no aliases, default prompt, missing
  PATH) after roughly three days of app uptime. Launching wTerm from inside a
  wTerm tab leaked that tab's `ZDOTDIR` — one of our own tmp wrapper dirs — into
  the app environment, where it was treated as the user's real config dir. Each
  relaunch chained a level deeper, and once macOS purged the older dir the shell
  booted with nothing.
- `pnpm install` failing after the pnpm 11 upgrade: build approvals moved from
  the `pnpm` field in `package.json` to `pnpm-workspace.yaml`.

## 0.5.0

See the GitHub release.
