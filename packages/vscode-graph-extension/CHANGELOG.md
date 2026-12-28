# Change Log

All notable changes to the "Anytime Graph" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

## [1.3.8] - 2026-12-28

### Fixed

- When VS Code rejects a write to a co-occurrence network, the extension now reports that it was not saved. Previously nothing was shown.

## [1.3.7] - 2026-12-26

### Changed

- Removed the link to the online editor from the README, because the web page it pointed to has been removed. The extension itself is unchanged.

## [1.3.6] - 2026-12-21

### Fixed

- The MCP server entry written to `.mcp.json` now sets `ELECTRON_RUN_AS_NODE`, so the bundled MCP server starts in the desktop version of VS Code.

## [1.3.5] - 2026-10-25

### Security

- Updated the bundled MCP server to `zod` 4.6.7 (from 3.25.76) to address memory exhaustion when validating oversized constrained collections. Tool input schemas are unchanged.

## [1.3.4] - 2026-10-11

### Security

- Updated the bundled `@modelcontextprotocol/sdk` to 1.32.1 to address an OAuth client issue where credentials could be sent to an authorization server chosen by the MCP server.

## [1.3.3] - 2026-10-03

### Graph Core (graph-core)

- Internal refactors for SonarCloud findings (no behaviour change).

## [1.3.2] - 2026-09-13

### Graph Core (graph-core)

- draw.io import and the graph DSL parser no longer backtrack super-linearly on malformed input (Sonar S8786).
- The bundled `sha256` helper reads code points through `codePointAt`.

## [1.3.1] - 2026-08-25

### Fixed

- MCP registration command: `.mcp.json` entries are now reconciled (freshness-checked re-registration) instead of being registered only when absent, so a stale entry left by an older extension version is refreshed.
- MCP registration command: reconciliation updates only the fields it owns instead of replacing the whole entry, so user-added fields (e.g. `cwd`) on an existing entry survive.

### Graph Core (graph-core)

- No changes.

### MCP Server (mcp-graph)

- `rootDir` resolution is now explicit: `ANYTIME_GRAPH_ROOT` when set, otherwise the process cwd. A non-existent root is reported as a stderr warning instead of the server starting silently against it.

## [1.3.0] - 2026-08-20

### Removed

- MCP (mcp-graph): removed the single-item CRUD tools (`add_node`, `add_edge`, `update_node`, `remove_node`, `remove_edge`, `list_nodes`) and `create_graph`. Create diagrams with `batch_import` and edit them via `read_graph` → `write_graph`; the server now exposes 8 tools.

### Changed

- Replaced the Marketplace icon with the camel-and-diamond design shared across the Anytime extensions.

### Graph Core (graph-core)

- No changes in this release; the version is kept in sync with the extension.

## [1.2.1] - 2026-08-11

### Added

- The cooccurrence network viewer can select and highlight a node from the host (`selectNode`), and the card presentation lets you choose how many cards stack vertically.

### Graph Core (graph-core)

- Split high-complexity functions in the DSL parser/serializer, the SVG exporter and the layout presets. No behavior change.

## [1.2.0] - 2026-08-09

### Graph Core (graph-core)

- Cooccurrence files can now declare who computed their layout (`layout.source`), so server-supplied coordinates are consumed without an algorithm-version check.
- Added structural validation for the `layout` block.

## [1.1.0] - 2026-08-08

### Added

- The cooccurrence network viewer gained a card skin. Nodes can be laid out as cards, and a toggle switches between the card and graph presentations.

## [1.0.1] - 2026-08-03

### Changed

- Added `homepage` to the extension manifest so the Marketplace listing links back to the project site.

### Graph Core (graph-core)

- テストのみの変更（挙動の変更なし）

## [1.0.0] - 2026-08-01

### Changed

- First stable release. The bundled co-occurrence viewer and graph engine now have a settled public surface, so the extension moves to 1.0.0.

### Graph Core (graph-core / cooccurrence-viewer)

- 共起ビューアを Web Component 化し、配布バンドルを追加
- 編集モードを追加し、図から語・共起を直接足せるようにした（追加ポップアップ・書き換え系コントロールの一括無効化・サイドアイコン列のトグル）
- サブクラスタ（クラスタを 1 段細分）を追加し、絞り込みの対象にした
- 絞り込みの共起 2 条件と最小頻度をスライダーへ統一。クラスタ / スライス一覧に一括選択「すべて」を追加
- OZ 3D v2: ピル選抜・曲線ストリーム・巨大円背景・クラスタ見出しを刷新し、スライスをまたぐ同一語を柱として束ねる
- クラスタパレットを 4 色相系統 × 2 段へ組み替え、ライト / ダーク共通の配色にした
- クラスタ単位のレーン表示を、スライス軸と直交する軸へ追加
- ミニマップの見た目を trail-viewer の C4 ミニマップへ揃えた
- 修正: 高 DPI で canvas が右パネルを覆う / 語一覧からの選択が OZ 3D へ伝播しない / OZ のダーク・ライトで共起の線が潰れる・溶ける / 可動域が狭いとき刻みが 0 になる

## [0.13.0] - 2026-07-30

### Added

- The `mcp-graph` MCP server is now bundled with the extension and auto-registered into the workspace `.mcp.json` when missing. A manual registration command and an MCP server provider are included. The server receives its root directory via the `ANYTIME_GRAPH_ROOT` environment variable rather than the process working directory, which points at the extension host.

### Fixed

- `ts-loader`'s `configFile` is now an absolute path, removing intermittent build failures where the parent-directory lookup picked up the root `tsconfig`.
- A regression test that failed on a working tree without a prior build.

### Graph Core (graph-core / cooccurrence-viewer)

- 共起の向き（矢印）・時間軸（スライスの並置と点線）・語 / 共起 / クラスタのメモに対応
- 共起ビューアの右パネルを右端の縦アイコン列 + タブ（ミニマップ / 絞り込み / 要素 / 共起 / 時間 / 保存）へ再構成
- OZ 風 3D 表示（three.js）のトグルとフォールバックを追加
- 表示の修正: DPR によるラベルずれ、全体表示で画面が空になる、語一覧の内部スクロール、ポップアップのはみ出し、語一覧の行が白地に白文字

## [0.12.0] - 2026-07-22

### Added

- Added an activity bar view listing the `.cooc.json` co-occurrence networks in the workspace; selecting an item opens it in the co-occurrence network editor. Shows a "New Network" welcome action when the workspace has none, and stays in sync with the file system via a watcher (create/delete).
- Added the `anytime-graph.refreshNetworks` command and a refresh button in the new view's title bar.

### Changed

- **Breaking:** Replaced the `.graph` general graph editor with a `.cooc.json` co-occurrence network editor.
- **Breaking:** Opening a `.graph` file now shows a migration guide instead of failing silently. The general graph editor remains available in the web app at `/graph`.
- **Breaking:** Renamed the creation command from `anytime-graph.newGraph` to `anytime-graph.newCooccurrence`. Update any custom keybindings that referenced the old id.
- Rebuilt the editor webview as vanilla JS, removing the React and `graph-viewer` dependencies. Saving now goes through a `WorkspaceEdit`, so unsaved markers, undo, and diff view work through VS Code's standard document editing.
- Unified the extension display name and the activity bar view container title to "Anytime Graph" (both languages); the per-view and per-editor labels ("Co-occurrence Network(s)") are unchanged.
- The webview build (webpack) now type-checks instead of only transpiling, catching bugs (e.g. undefined variables) that previously compiled successfully; the packaged webview bundle also shrank from 607KB to 172KB by avoiding a DOM-dependent import path into graph-core.

### Fixed

- Fixed PNG export failures being silently swallowed; a failed write is now surfaced instead of leaving the user believing the file was saved.
- Fixed creating a new co-occurrence network silently truncating an existing file at the same path with no confirmation; a confirmation prompt is now shown before overwriting, and unsafe paths (path separators, `..`) are rejected.

### Graph Core (graph-core)

- 共起ネットワーク図種・`.cooc.json` スキーマ検証・Barnes-Hut レイアウト・絞り込みと編集操作、および共起ネットワークビューア（描画コア・フィルタ/語一覧パネル・レイアウト Worker・i18n・Web アプリ `/cooccurrence`）を追加。
- 孤立語の発散・入力検証漏れ・`node:crypto` 依存によるビルド失敗・クラスタ絞り込みの不具合・Worker 未終了や中断処理まわりの不具合・右サイドパネル下部の到達不能を修正。
- ビューアの描画を要求時のみに変更（アイドル時の負荷を削減）。

## [0.11.1] - 2026-07-13

### Graph Core (graph-core)

- Fixed a ReDoS in the causal-loop link parser of `parseGraphDsl`.

## [0.11.0] - 2026-07-11

### Graph Core (graph-core)

- Extracted the note graph panel into graph-core with a read-only (viewing) option.

## [0.10.0] - 2026-07-09

### Added

- Right-click context menu in the graph editor: cut / copy / paste / delete and selection actions are wired to the canvas, Paste is always enabled to match `Ctrl+V`, and the menu is clamped inside the viewport.

### Fixed

- The context menu body is now painted in front of its backdrop (a missing z-index made the items unclickable).
- Removed an unwired `ContextMenu` handle (CodeQL js/property-access-on-non-object).

### Graph Core (graph-core)

- Removed a ternary expression that always evaluated to the same value (Sonar S3923).

## [0.9.0] - 2026-06-30

### Graph Core (graph-core)

- Thinking-method diagrams: new `structure-map` diagram type.
- FreeMind-style mindmap layout (central root, balanced left/right expansion, bezier curves).
- Mindmap child-node overlap fixed; edge metadata moved onto the label text to keep edit fields compact.

## [0.8.0] - 2026-06-20

### Graph Core (graph-core)

- Added typed note-relation vocabulary (depends-on / implements / part-of / supersedes / refines) and per-relation-type edge styling.

## [0.7.0] - 2026-06-17

### Graph Core (graph-core)

- Added thinking-method diagram support (presets, DSL parser, SVG rendering for 10 types).
- Added the `buildNoteGraph` preset for frontmatter-derived document note graphs, plus a spec→DSL serializer and `node.metadata.path`.

## [0.6.0] - 2026-06-13

### Graph Core (graph-core / graph-viewer)

- Fully removed React from the graph editor: hooks, toolbar, canvas, panels, and overlays are now vanilla; the webview bundle no longer ships React.
- Added the `anytime-graph` Web Component (React-free distribution) and removed the graph-core React peer dependency.

## [0.5.1] - 2026-06-13

### Changed

- Upgraded to TypeScript 6.0.3 (monorepo-wide build toolchain update).

## [0.5.0] - 2026-06-08

### Changed

- Removed the `ThemeProvider` and dropped the `@mui` / `@emotion` dependencies.

### Graph Core (graph-core / graph-viewer)

- Replaced `@mui` across `graph-viewer` and `graph-core` (`MinimapCanvas`) with an in-house `ui/` kit (MUI reduction Phase 3e).

## [0.4.1] - 2026-05-27

### Graph Core (graph-core)

- SonarCloud code quality improvements (reduced cognitive complexity, mechanical safe fixes).

## [0.4.0] - 2026-05-24

### Graph Core (graph-core)

- Added read-only `GraphView` with overview minimap, collapsible subtrees, and opt-in node drag-move
- Added radial mindmap and rooted tree layouts
- Fixed wheel zoom and DPR > 1 hit-test / pan / zoom misalignment
- Extracted `resolveEdgesForRender` to engine for O(1) node lookup

## [0.3.4] - 2026-05-21

### Changed

- Version bump synchronized with `graph-core` 0.3.4 (no extension-specific source changes)

### Graph Core (graph-core)

- Resolved SonarCloud findings (S7769/S7735/S7748/S107 and others)
- Improved pure-logic unit-test coverage (`reducer`, `groupClustering`, and others)
- `mcp-graph`: resolved SonarCloud findings (S7772/S7754/S7741/S1128)

## [0.3.3] - 2026-05-20

### Graph Core (graph-core)

- Extracted `deleteGroupsContainingSelection` helper from `useCanvasBase` to reduce cognitive complexity (S3776)

## [0.3.2] - 2026-05-17

### Changed

- Version bump only (no functional changes since 0.3.1)

### Graph Core (graph-core)

- バージョン同期のみ (機能変更なし)

## [0.3.1] - 2026-05-15

### Changed

- Removed retired VS Marketplace badge from README
- `graph-viewer` migrated to self-contained i18n via public package API

### Graph Core (graph-core)

- Test coverage added for culling / shape / drawHelpers paths without a real canvas

## [0.3.0] - 2026-05-04

### Graph Core (graph-core)

- Added `fragment` shape for sequence diagram fragments
- Sonar fixes: Readonly props (S6759), type assertions (S4325), stable keys (S6479), Number globals (S7773), globalThis (S7764)
- Cognitive complexity reduction via helper extraction across hooks, engine, physics, and IO modules (S3776)

## [0.2.3] - 2026-05-03

### Graph Core (graph-core)

- `onNodeCtrlClick` callback for Ctrl+click multi-select toggle
- `wheelRequiresShift` option for wheel zoom behavior

## [0.2.2] - 2026-05-02

### Graph Core (graph-core)

- Dim unrelated C4 graph elements when a node is selected
- Minimap control ordering and fit control positioning improvements

## [0.2.1] - 2026-04-24

### Changed

- Update extension icon and marketplace logo to `anytime-graph-128`

### Graph Core (graph-core)

- Add tests for `splitManualTopBottom`, `packGroupMembers`, and nested frame layout

## [0.2.0] - 2026-04-23

### Added

- English UI support — the webview now honors `vscode.env.language` (falls back to English when not Japanese) via a rewritten `next-intl` shim using `graph-viewer/src/i18n/`
- Manifest NLS — `package.nls.json` / `package.nls.ja.json` for Marketplace listing and VS Code UI language support
- `containerHeight` prop to `GraphEditor` for layout flexibility

### Changed

- Webview integrated with `@anytime-markdown/graph-viewer` package via `PersistenceAdapter` bridge; eliminates duplicated `GraphCanvas` and related hooks

### Graph Core (graph-core)

- Add `MinimapCanvas` with viewport drag-to-pan and zoom buttons
- Align `LIGHT_COLORS` with sumi-e design system palette
- Add frame Z-behavior (hitTestFrameBody, node drag inside frames)

## [0.1.5] - 2026-04-18

### Graph Core (graph-core)

- Add `onNodeContextMenu` callback to `useCanvasBase` for context menu support
- Show dot at connector start point
- Include frame nodes in context menu hit test
- Reduce connector start dot radius from 5 to 3
- Break circular dependency between `shapes` and `shapeRenderers`

## [0.1.4] - 2026-04-12

### Graph Core (graph-core)

- Fix `.gitignore` pattern that inadvertently excluded `trail-core/src/c4/coverage/` source files from version control

## [0.1.2] - 2026-04-11

### Graph Core (graph-core)

- Reduce cognitive complexity across rendering pipeline and layout algorithms (SonarCloud S3776)
- Fix SonarCloud issues: S125, S1854, S6582, S2871, S1871, S7781
- Add unit tests for drawEdge in edgeRenderer

## [0.1.0] - 2026-04-04

### Added

- TypeScript analysis with Trail Webview panel
- tsconfig selection, export, bidirectional sync, filter and layout UI

### Changed

- Improve GraphCanvas rendering with updated shape and edge renderers
- Update canvas interaction handling for orthogonal routing support

### Graph Core (graph-core)

- Mermaid diagram import with mermaidParser
- Hierarchical layout engine and orthogonal edge routing
- Frame collapse/expand and waypoint editing
- Straight routing mode and parallel connector offsets
- Bottom-up subgraph layout and nested frame support

## [0.0.3] - 2026-04-01

### Added

- Integrate data mapping, filter, path highlight, and detail panel

### Security

- Add postMessage origin verification for VS Code webview handlers

### Graph Core (graph-core)

- Add metadata to GraphNode and weight to GraphEdge
- Add data mapping utilities, graph traversal, batch import, node filter, path highlight
- Preserve metadata and weight in Draw.io and SVG export

## [0.0.2] - 2026-03-29

### Changed
- Updated Marketplace images

### Graph Core (graph-core)
- Fixed SonarCloud minor and major issues

## [0.0.1] - 2026-03-27

Initial release. Graph editor extracted from Anytime Markdown extension.

### Added

**Editor**
- Visual node-graph editor with custom editor for `*.graph` files
- Create nodes, edges, and labels on a canvas
- Start text editing by typing when a node is selected
- Dark/light theme support with theme-aware colors
- Settings panel with theme and language switching

**Layout**
- Physics-based layout (force-directed, Fruchterman-Reingold)
- VPSC constraint-based overlap removal
- Auto-spread connected nodes for readable layouts

**Shapes**
- Shape tool with rectangle, ellipse, diamond, and more
- Shape hover bar for quick actions (hidden for non-basic shapes)
- Drag-time collision detection

**Commands**
- `Anytime Graph: New Graph` to create a new graph file

### Graph Core (graph-core)
- 10 node types (rect, ellipse, diamond, parallelogram, cylinder, sticky, text, doc, frame, image)
- 3 edge types (line, arrow, connector) + orthogonal connectors (A* obstacle avoidance) + Bezier curves
- Smart guides, grid snap, node alignment and distribution
- Viewport (pan, zoom 0.1-10x, fit-to-content)
- Undo/Redo (selection state preservation, max 50 history entries)
- SVG export, draw.io XML export/import
- Accessibility (ARIA roles, keyboard navigation, prefers-reduced-motion)
