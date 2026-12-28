# Changelog

All notable changes to the "anytime-sheet" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.8.6] - 2026-12-28

### Changed

- Numeric cells in a `.sheet` file open exactly as written, without rounding. They are saved as strings.
- Creating a new sheet asks for confirmation when a file with the same name exists.

### Fixed

- A `.sheet` file that cannot be read is no longer replaced with an empty sheet when you edit a cell. The reason is shown and editing is refused. Files in the older format are converted and opened.
- Changes made to the file outside the editor are no longer overwritten by an older version of the sheet. An edit that collides with an outside change is discarded with a warning.
- Rapid consecutive edits are applied one at a time, so they no longer damage the file.
- The name of a new sheet can no longer contain a path separator or start with `..`, so the file cannot be created outside the workspace folder.

### Spreadsheet Viewer (spreadsheet-viewer)

- When the sheet changes outside the editor while a cell is being edited, the unconfirmed input is cancelled instead of overwriting the change.

## [0.8.5] - 2026-12-26

### Changed

- Removed the link to the online editor from the README, because the web page it pointed to has been removed. The Anytime Graph link now points to the Marketplace. The extension itself is unchanged.

## [0.8.4] - 2026-09-28

### Changed

- Rebuilt with the updated chart-core. The chart canvas now has role=img and an aria-label that includes the chart title.

## [0.8.3] - 2026-08-03

### Changed

- Added `homepage` to the extension manifest so the Marketplace listing links back to the project site.
- Rewrote the README, which was previously close to empty, with an overview, the feature list, and usage, plus links to the project site and the other Anytime extensions.

## [0.8.2] - 2026-08-01

### Changed

- Rebuilt against the spreadsheet viewer's ui-core consolidation.

## [0.8.1] - 2026-07-30

### Fixed

- `ts-loader`'s `configFile` is now an absolute path, removing intermittent build failures where the parent-directory lookup picked up the root `tsconfig` and produced an empty program.

## [0.8.0] - 2026-06-20

### Changed

- Wired chart integration in `SheetEditorProvider` (charts channel, sidecar persistence); added `chart-core` to the webpack ts-loader allowlist.

### Spreadsheet Core (spreadsheet-viewer)

- Undo/redo history (up to 100 snapshots, `transact` grouping) with Ctrl+Z / Ctrl+Y support.
- Fill handle for drag-to-fill (numeric, trailing-digit, arithmetic, cyclic series).
- Chart creation from a selected range via the charts channel.
- Fixed copy/paste in VS Code webview (execCommand fallback + internal buffer + paste-bin).
- Fixed context menu z-index behind the edit dialog.
- Row/column resize included in undo history; `liveSync` for immediate adapter updates (live chart preview).

## [0.7.0] - 2026-06-13

### Spreadsheet Core (spreadsheet-viewer)

- Bundled the new `anytime-spreadsheet` Web Component (React-free embedding).

## [0.6.1] - 2026-06-13

### Changed

- Upgraded to TypeScript 6.0.3 (monorepo-wide build toolchain update).

## [0.6.0] - 2026-06-12

### Changed

- Booted the webview from a vanilla bootstrap with React removed from the extension bundle.

### Spreadsheet Core (spreadsheet-viewer)

- `spreadsheet-viewer` fully converted to a React-free vanilla implementation; dropped `react` / `react-dom` / `next-intl` peer dependencies and restored full-screen spreadsheet editing of Markdown tables.

## [0.5.0] - 2026-06-08

### Changed

- Removed the redundant MUI wrapper now that `spreadsheet-viewer` is self-themed.

### Spreadsheet Core (spreadsheet-viewer)

- `spreadsheet-viewer` fully dropped `@mui` in favor of an in-house `ui/` kit (MUI reduction Phase 3c).

## [0.4.6] - 2026-05-21

### Changed

- Version bump synchronized with `spreadsheet-core` / `spreadsheet-viewer` 0.4.6 (no extension-specific source changes)

### Sheet Core (spreadsheet-core / spreadsheet-viewer)

- `spreadsheet-core`: resolved SonarCloud findings (S2004/S7758/S7780); raised `InMemoryWorkbookAdapter` coverage to 100% (74→100%)

## [0.4.5] - 2026-05-20

### Security

- Replaced polynomial-redos trailing-slash regex in `claudeHookSetup` with an O(n) `charCodeAt` scan (CodeQL #818, `vscode-common`)

### Spreadsheet Core (spreadsheet-core)

- Extracted `readQuotedField` helper from `parseCsv` to reduce cognitive complexity (S3776)

### Spreadsheet Viewer (spreadsheet-viewer)

- Version bump synchronized with anytime-sheet 0.4.5

## [0.4.4] - 2026-05-17

### Changed

- Version bump only (no functional changes since 0.4.3)

### Spreadsheet Core (spreadsheet-core)

- バージョン同期のみ (機能変更なし)

### Spreadsheet Viewer (spreadsheet-viewer)

- バージョン同期のみ (機能変更なし)

## [0.4.3] - 2026-05-15

### Spreadsheet Core (spreadsheet-core)

- Test coverage added for CRLF / CR and separator-less markdown table cases

### Spreadsheet Viewer (spreadsheet-viewer)

- Migrated to self-contained i18n; external consumers reference messages via the public package API only

## [0.4.2] - 2026-05-08

### Spreadsheet Core (spreadsheet-core)

- `SheetAdapter.getPageCount` method added for pagination support

### Spreadsheet Viewer (spreadsheet-viewer)

- `PaginationBar` component for navigating paginated spreadsheet data
- `showImportExport` and `showToolbar` props to control toolbar visibility

## [0.4.1] - 2026-05-04

### Changed

- Minor maintenance and dependency updates

## [0.4.0] - 2026-05-03

### Spreadsheet Core (spreadsheet-core)

- `columnHeaders`, `rowHeaders`, `rotateColumnHeaders`, `cellSize` props added
- DSM cell coloring and top-left corner click to select all
- Copy includes column/row header labels

### Spreadsheet Viewer (spreadsheet-viewer)

- Multi-row/column group header support
- Fixed cell rendering after `getCellBackground`, border lines in headers

## [0.3.0] - 2026-04-23

### Added

- Initial release: custom editor for `.sheet`, `.csv`, and `.tsv` files
- `VSCodeWorkbookAdapter`: VS Code–backed `WorkbookAdapter` with persistent multi-sheet workbook support for `.sheet` files
- `SheetEditorProvider`: custom editor provider using workbook format for `.sheet` files; plain adapter for `.csv` / `.tsv` files
- Multi-sheet navigation via `SheetTabs` (add / rename / delete sheets in `.sheet` files)
