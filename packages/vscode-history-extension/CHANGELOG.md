# Change Log

All notable changes to the "Anytime History" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

## [0.3.7] - 2026-12-28

### Fixed

- Discarding a change could delete a tracked file when Git failed. Only files known to be untracked are deleted, and they are checked again just before deletion. If Git fails, nothing is deleted and an error is shown.

## [0.3.6] - 2026-12-26

### Security

- The Timeline started Git by name only. On Windows, a `git.exe` placed in the opened repository could run instead. It now uses Git resolved to an absolute path, like the other operations.
- When cloning, the URL you entered could be read as a Git option. The URL and the destination are no longer treated as options, and `ext::` URLs, which can run commands, are refused.

### Fixed

- The Timeline follows a different active file after showing history from an external repository.
- Cut and Copy in the Repository view use the selected item when invoked by keyboard.
- Tree commands handle missing arguments safely, and tree-only actions are hidden from the Command Palette.
- Changes, Graph, and Timeline are available when VS Code starts without a workspace folder.
- The branch picker identifies branches used by other worktrees and switches to remote-only branches with tracking configured.
- Changes opens diffs for deleted files against an empty document, including Markdown files.
- Diffs of staged files no longer include edits made after staging. For a file edited or removed after staging, the right side shows the staged content.
- Sync could report completion without pulling new remote commits. It now fetches before deciding whether to pull and push, and warns instead of running on a branch without an upstream.
- The branch name was shown as `HEAD` when a worktree or submodule was added as a root.
- Commits and rebases run in a terminal could fail with an `index.lock` error while changes were being watched. Refreshing the Changes view no longer takes Git locks, and each refresh runs `git status` once per repository.
- VS Code could freeze in large repositories while "Markdown only" was on. Folders are now scanned in the background and the results are reused until the next refresh. An unreadable folder no longer empties the tree. Folders that contain only hidden files are not shown.
- Starting the extension created `.anytime/anytime-history.json` in the workspace. The file is now created only when you add or remove a folder or toggle "Markdown only".
- Discard Changes on an unstaged file also removed the staged changes of the same file. It now discards only the unstaged part and keeps what you staged.
- With "Markdown only" on, Discard All, Stage All and Unstage All also affected files that were not listed. They now affect only the listed files, and the Discard All confirmation shows how many files it affects.
- In the Repository view, entering the name of an existing file in New File emptied that file. A file is no longer created under an existing name. Rename and drag-and-drop move now ask before overwriting.
- The Stage All, Unstage All and Discard All buttons in the Changes view always failed with an error.
- With several repositories open, Commit and Push under More Actions could run against a repository other than the one you were working in. With more than one repository, Commit, Push and Sync without an explicit target now ask you to choose one.
- Right after adding or removing a repository, a removed repository could stay in the Changes view.
- A failed clone showed no reason. The Git error is now shown.
- File names with spaces or non-ASCII characters, and renamed files, appeared in the Changes view with a broken path and could not be staged or opened.
- Discard All could run when the list of changes could not be read. It no longer runs when the list cannot be read or is empty.
- With "Markdown only" on, Discard All now skips files with merge conflicts and tells you how many it skipped. Discard Changes on a conflicted file states in its confirmation that it restores the last committed version.

## [0.3.5] - 2026-12-21

### Security

- The extension no longer starts in a workspace you have not trusted. Previously it also started in Restricted Mode and ran Git in the untrusted folder, where the repository's Git configuration can run commands. Trust the workspace to use Anytime History.

## [0.3.4] - 2026-09-13

### Changed

- Picked up the bundled `trail-activity` 1.5.3 fixes: `reduce` without an initial value, and the super-linear `debrief` fence pattern (Sonar S8786).

## [0.3.3] - 2026-08-11

### Changed

- Rebuilt against the updated `trail-activity` package, which received behavior-neutral complexity refactors. The extension itself is unchanged.

## [0.3.2] - 2026-08-09

### Changed

- Followed the `trail-core` to `trail-activity` package rename in the spec-docs git operations and the git exec helper. The bundle changes, but there is no behavioral difference.

## [0.3.1] - 2026-08-04

### Fixed

- The git operations behind the spec-document views now launch git via an absolute path instead of a PATH lookup (SonarCloud S4036).

## [0.3.0] - 2026-08-03

### Added

- Source jump (TRC-5): jump from a trace entry to the corresponding source location.
- Schema v2 migrator (TRC-6) for existing trace files.

### Fixed

- Fixed `trace-agent-node` failing to start under `--require`, caused by a value import of `trace-core`, which ships TypeScript sources and is type-only at runtime. `tsc`, jest, and webpack all passed; only the `--require` path failed.

### Changed

- Added `homepage` to the extension manifest and links to the project site and the other Anytime extensions in the README.

## [0.2.7] - 2026-07-14

### Fixed

- The timeline view renders commit timestamps in the local timezone. The Extension Host runs with `TZ=UTC` on WSL, so `Date`'s local getters were returning UTC values.

## [0.2.6] - 2026-06-13

### Changed

- Updated the bundled trace viewer (`SequenceCanvas`) to import `useCanvasBase` from `graph-react-islands`, following the graph-core React peer-dependency removal.

## [0.2.5] - 2026-06-13

### Changed

- Upgraded to TypeScript 6.0.3 (monorepo-wide build toolchain update).

## [0.2.4] - 2026-06-08

### Changed

- Dropped the unused `@mui/material` peer dependency from the bundled `trace-viewer`.

## [0.2.3] - 2026-05-20

### Security

- Replaced polynomial-redos trailing-slash regex in `claudeHookSetup` with an O(n) `charCodeAt` scan (CodeQL #818, `vscode-common`)

## [0.2.2] - 2026-05-17

### Changed

- Version bump only (no functional changes since 0.2.1)

## [0.2.1] - 2026-05-16

### Fixed

- Editing tabs are no longer force-closed on commit / save

## [0.2.0] - 2026-05-15

### Added

- Async `gitExec` helper to centralize git invocations off the Extension Host event loop

### Changed

- **Breaking:** SpecDocs storage path moved from `.vscode/history/` to `.trail/` (now consolidated under `.anytime/`)
- Configuration folder default renamed from `.trail` to `.anytime`
- VS Code extensions removed `sql.js` and now run on native sqlite (Phase 4)
- `GitOperations`, `GitStatusParser`, `ChangesProvider`, `GraphProvider`, `SpecDocsGitOps`, `changesCommands`, and auto-open-on-git-roots converted to async to keep the Extension Host responsive
- `OutputChannel` name unified to `Anytime History`

### Fixed

- Spec import paths and `DbLogger` interface alignment
- Avoided `navigator` access in node bundles

## [0.1.0] - 2026-05-04

### Added

- Database panel for trail DB inspection (Phase 2)

### Fixed

- Resolved duplicate VS Code configuration registration warning for DB sync settings

### Changed

- Migrated `TimelineProvider` to `vscode-common` package for shared use

## [0.0.1] - 2026-04-12

### Changed

- Renamed extension from Anytime Git (`anytime-git`) to Anytime History (`anytime-history`) to resolve VS Code Marketplace name conflict

## [0.1.1] - 2026-04-11

### Added

- README, CHANGELOG, and LICENSE files
- Moved git history from Trail extension to this package

## [0.1.0] - 2026-04-11

### Added

- Repository panel with file tree, folder open, and repository clone
- Branch switching from the repository tree
- File operations: new file, new folder, rename, delete, import, cut/copy/paste
- Markdown-only filter toggle for the repository tree
- Changes panel with staged/unstaged file grouping and inline badge
- Stage, unstage, discard per file and for all changes at once
- Commit and push from the Changes panel
- Graph panel with ASCII commit graph
- Timeline panel with per-file commit history and diff comparison
