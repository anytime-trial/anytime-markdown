# Changelog

All notable changes to the "spreadsheet-core" package will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.8.6] - 2026-12-28

### Changed

- Version sync with the sheet extension only. No functional changes.

## [0.8.4] - 2026-09-28

### Changed

- Version sync with the sheet extension only. No functional changes.

## [0.8.3] - 2026-08-03

### Changed

- Version bump only, to keep the sheet line in sync. No functional changes.

## [0.8.2] - 2026-08-01

### Changed

- Version sync with the sheet extension. No functional changes.

## [0.8.1] - 2026-07-30

### Changed

- Version bump only, kept in sync with the `anytime-sheet` extension release. There is no functional change in this package.

## [0.8.0] - 2026-06-20

### Changed

- Version aligned with the sheet release set v0.8.0 (no functional changes in spreadsheet-core itself).

## [0.7.0] - 2026-06-13

### Changed

- Version aligned with the sheet release set (no functional changes).

## [0.6.1] - 2026-06-13

### Changed

- Upgraded to TypeScript 6.0.3 (monorepo-wide build toolchain update).

## [0.6.0] - 2026-06-12

### Changed

- Version bump to keep the sheet lineage in sync; no functional changes.

## [0.5.0] - 2026-06-08

### Changed

- Version bump to keep the sheet lineage in sync; no functional changes.

## [0.4.6] - 2026-05-21

### Changed

- Resolved SonarCloud findings across `spreadsheet-core` (S2004, S7758, S7780)
- Raised `InMemoryWorkbookAdapter` coverage to 100% (74→100%)

## [0.4.5] - 2026-05-20

### Changed

- Extracted `readQuotedField` helper from `parseCsv` to reduce cognitive complexity (S3776)

### Security

- Replaced polynomial-redos trailing-slash regex in `claudeHookSetup` with an O(n) `charCodeAt` scan (CodeQL #818, `vscode-common`)

## [0.4.4] - 2026-05-17

### Changed

- Version bump only (no functional changes since 0.4.3)

## [0.4.3] - 2026-05-15

### Changed

- Added test coverage for CRLF / CR and separator-less markdown table cases

## [0.4.2] - 2026-05-08

### Added

- `SheetAdapter.getPageCount` method for pagination support

## [0.4.1] - 2026-05-04

### Added

- `getCellDisplayText` prop for custom cell text formatting

## [0.4.0] - 2026-05-03

### Added

- `columnHeaders` prop for custom column header labels
- `rowHeaders` / `rowHeaderWidth` props for row label display
- `rotateColumnHeaders` prop for 90° vertical column header display
- `cellSize` prop for square cell initialization
- DSM cell background coloring support
- Top-left corner click to select all cells
- Copy includes `columnHeaders` / `rowHeaders` as labels

## [0.3.0] - 2026-04-23

### Added

- `WorkbookAdapter` interface: multi-sheet abstraction (`getSheets` / `getActiveSheetIndex` / `setActiveSheet` / `subscribe`)
- `InMemoryWorkbookAdapter`: in-memory implementation of `WorkbookAdapter`
- `SheetData` and `WorkbookSnapshot` types for multi-sheet document representation
- `parseMarkdownTable` / `serializeMarkdownTable`: round-trip conversion between Markdown GFM tables and `SheetSnapshot`
- Exported markdown utils (`parseMarkdownTable`, `serializeMarkdownTable`) from package index

### Fixed

- `parseMarkdownTable`: use GFM-compliant separator row detection (colon-only cells treated as alignment markers)

### Changed

- `showApply` and `showRange` props default to `false`; must be explicitly enabled

## [0.2.0] - 2026-04-22

### Added

- `InMemorySheetAdapter`: in-memory implementation of `SheetAdapter` for testing and standalone use
- `parseCsv` / `serializeCsv`: RFC 4180 compliant CSV/TSV parser and serializer

## [0.1.0] - 2026-04-22

### Added

- Initial release, extracted from `markdown-core/src/components/spreadsheet/`
- Type definitions: `CellAlign`, `DataRange`, `SheetSnapshot`, `SpreadsheetSelection`, `ColumnFilterState`, `CellEditState`, `ContextMenuState`
- `SheetAdapter` interface (`getSnapshot` / `subscribe` / `setCell` / `replaceAll` / `readOnly`)
- Grid utilities `gridUtils` (`columnLabel` / `createEmptyGrid` / `isInDataRange` / `DEFAULT_GRID_ROWS` / `DEFAULT_GRID_COLS`)
