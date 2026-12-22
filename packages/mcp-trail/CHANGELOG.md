# Changelog

All notable changes to the "mcp-trail" package will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Removed

- `check_alignment` tool.
- Dropped vector search and the `OLLAMA_BASE_URL` variable from `search_caravan_book`, which is now keyword search only.

### Fixed

- Every database-backed tool failed in the published `anytime-trail` VSIX with `Cannot read properties of undefined (reading 'indexOf')`. The production webpack build minified the vendored `bindings` package, dropping the side-effect-free `dummy.stack` reference it uses to resolve the native binary path. Database opens are now centralised in `openBetterSqlite3`, which passes the bundled `.node` file explicitly through `nativeBinding` so the `bindings` resolution path is never taken.
- `list_open_instructions` reported its caravan-book to activity fallback as two unrelated errors. Both databases share the same open path, so the common cause is now reported once through `describeDbOpenFailure`.

### Added

- `runStartupDbSelfCheck` opens each database once in read-only mode at startup and writes an explicit warning to stderr when none of them can be opened, so a total outage of the database tools is visible instead of surfacing only as one-line errors from individual tools.

### Changed

- Added the ADR threat taxonomy and detection prompt tools, backed by the trail-core schema.
- The activity / memory databases resolve as `activity.db` / `caravan-book.db` following the rename.
- Replaced `sql.js` (WASM) with `better-sqlite3` (native) for all SQLite access. memory-core / trail-db / trail-server are all on better-sqlite3 now and `vsce package --no-dependencies` bundling pattern is no longer in use, so the WASM round-trip is unnecessary. The `tmp + rename` atomic write in `openTrailDb` is replaced by better-sqlite3's WAL checkpoint on close.

## [0.10.1] - 2026-05-08

### Added

- SQLite direct access for read tools (`get_c4_model`, `list_elements`, `list_groups`, `list_relationships`, `list_communities`) so MCP clients work without the Anytime Trail sidebar running
- Probe-based fallback for write tools: routes via TrailDataServer HTTP when alive, falls back to SQLite direct writes (WAL + exponential backoff retry) when not
- Environment variables `TRAIL_DB_PATH`, `TRAIL_WORKSPACE_PATH`, `MCP_TRAIL_FORCE_DIRECT` for CI / headless usage
- VS Code extension passes `TRAIL_WORKSPACE_PATH` to the bundled mcp-trail server for workspace-aware DB resolution

### Fixed

- Switched sql.js loader from `sql-asm.js` (asm.js, 16 MB heap) to `sql-wasm.js`/`sql-wasm.wasm` (WASM, up to 2 GB heap) to prevent OOM when saving large code graphs

### Changed

- Analyze tools (`analyze_current_code`, `analyze_release_code`, `analyze_all`, `get_analyze_status`) still require TrailDataServer; emit explicit error when unavailable
- Use `sql.js` WASM backend instead of `better-sqlite3` to remain compatible with the `vsce package --no-dependencies` distribution model

## [0.10.0] - 2026-05-04

### Added

- Community write tools (`upsert_community_mappings`, `upsert_community_summaries`) to avoid in-memory DB conflicts
- Analyze pipeline trigger tools and HTTP API endpoints

## [0.9.1] - 2026-05-02

### Changed

- Added to monorepo workspaces with Jest coverage configuration
