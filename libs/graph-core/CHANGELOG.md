# Changelog

All notable changes to the "graph-core" package will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.3.8] - 2026-12-28

### Changed

- Version sync with the graph extension only. No functional changes.

## [1.3.3] - 2026-10-03

### Changed

- The ISO 8601 date check of the cooccurrence timeline preset is split into simple parts instead of one complex regex (Sonar S5843). Accepted values are unchanged.
- Minor refactors in the graph DSL parser and the fishbone preset (no behaviour change).

## [1.3.2] - 2026-09-13

### Fixed

- `importDrawio` strips HTML tags with an index scan instead of `/<[^>]*>/g`, which backtracked over the whole remaining input on an unclosed `<` (Sonar S8786).
- The graph DSL parser pins its label boundary with `\S` in bullet lists, indent trees, cooccurrence links and `cluster` lines, removing the super-linear overlap between the lazy quantifier and the surrounding `\s*`.
- `sha256` reads code points through `codePointAt`; unpaired surrogates still map to U+FFFD.

## [1.3.0] - 2026-08-20

### Changed

- Version bumped to stay in sync with the graph release set. No functional change in this package.

## [1.2.1] - 2026-08-11

### Changed

- Split high-complexity functions in the DSL parser and serializer, the SVG exporter and the layout presets (`barnesHutLayout` / `mindmap` / `noteGraph` / `cooccurrenceFile`). Behavior is unchanged.

## [1.2.0] - 2026-08-09

### Added

- `CooccurrenceFile.layout` gained an optional `source` field (`'client'` | `'server'`). Server-supplied coordinates are used as-is without checking the algorithm version, because the supplier owns their correctness; only the client cache path still validates the version.
- Structural validation for `layout` (positions must be `[x, y]` pairs).

## [1.0.1] - 2026-08-03

### Changed

- Test-only: restored the `barnesHutLayout` metric checks to run through assertions. No behavior change.

## [1.0.0] - 2026-08-01

### Added

- A co-occurrence editing API that adds a term and its link in a single call.
- Subclusters: one further level of subdivision inside a cluster, usable as a filter target.

### Changed

- Minimap constants are now shared across the three implementations.
- The SSR-safe Web Component base and translator resolution moved to `@anytime-markdown/ui-core`.

### Fixed

- Subclusters with an empty name are now rejected by validation.

## [0.13.0] - 2026-07-30

### Added

- Cooccurrence link direction: types and read/write helpers, DSL notation, edit functions, arrowheads in the static diagram, and public exports. The spec version is raised to 2 only when direction is actually used, and `specHash` excludes direction so existing files keep their hash.
- A time axis for the cooccurrence network: slices with labels, carried through read/write and rendered as juxtaposed layers with dotted links between the same word.
- Notes on words, cooccurrences and clusters.

### Changed

- Filtering and layout now read links through `readLink`.

### Fixed

- Content validation (self-cooccurrence, out-of-range endpoints, negative strength) now also applies to directed cooccurrences. The directed path previously skipped validation entirely, which allowed invalid files to be written from both the UI and MCP.

## [0.12.0] - 2026-07-22

### Added

- Added a 12th thinking-method diagram type, co-occurrence network: circle size encodes word occurrence frequency (area-proportional, sqrt-scaled radius), edge width encodes co-occurrence strength, and color encodes cluster. Frequency and strength are specified explicitly in the DSL; there is no automatic extraction from body text.
- Added the `.cooc.json` file format with schema validation shared by the web app, VS Code extension, and MCP tools. Validation reports all errors instead of stopping at the first one, and the layout cache is invalidated by an algorithm version tag (not just a spec hash) so layout improvements are not masked by stale cached coordinates.
- Added a Barnes-Hut (quadtree-approximated) force-directed layout for co-occurrence networks, cutting layout time for 2,000 words from 8,549ms to 336ms, with a word-count-scaled centering force to keep the graph bounded as word count grows.
- Added co-occurrence network filtering (minimum frequency, cluster selection, minimum strength, top-N edges) and non-destructive edit operations (add/remove/rename word) that keep all node-index references consistent.
- Added the co-occurrence network rendering core (canvas drawing, label placement, hit-testing, viewport/zoom, theme sync), a filter panel and virtualized word-list panel, a dedicated layout Worker, ja/en localization, and a `/cooccurrence` page in the web app (`cooccurrence-viewer` package).

### Changed

- Changed the co-occurrence viewer to render on demand instead of every animation frame, removing continuous theme reads, canvas backing-store reallocation, and O(n²) label-overlap checks while idle.

### Fixed

- Fixed unbounded divergence of isolated words (words with no co-occurrence edges) in the force-directed layout; they could previously drift over 13,000px from the origin and collapse the rest of the graph in the viewBox.
- Fixed missing input validation: duplicate word definitions and self co-occurrence (`A -- A`) are now rejected as errors, and negative frequency/strength values are rejected instead of being silently clamped to the minimum circle size.
- Fixed a build failure in browser bundles (including the VS Code extension webview) caused by `computeSpecHash`'s dependency on Node's `node:crypto`; replaced it with a pure-JS SHA-256 implementation that produces identical output, so existing `.cooc.json` `layout.specHash` values remain valid.
- Fixed cluster-based filtering hiding words that belong to no cluster even when all clusters were selected.
- Fixed the co-occurrence viewer: layout Workers are now always terminated instead of accumulating across edits; an aborted layout now rejects its Promise instead of leaving it pending; layout failures are now reported distinctly from user-initiated aborts; a Blob URL race no longer causes exported files to read as empty; non-ASCII (e.g. Japanese) titles are no longer dropped from exported filenames; and PNG export payloads are now validated before use.
- Fixed the word-list panel losing keyboard focus on every re-render, and added `aria-setsize`/`aria-posinset` to its virtualized rows for assistive technology.
- Fixed the right side panel (filters / word list) being clipped at the bottom and unreachable; the panel column is now its own scroll region.

## [0.11.1] - 2026-07-13

### Security

- Removed a ReDoS-prone regular expression from the causal-loop link parser in `parseGraphDsl` (CodeQL). Malformed link lines no longer cause catastrophic backtracking.

### Changed

- Raised `parseGraphDsl` test coverage above 90%.

## [0.11.0] - 2026-07-11

### Added

- Extracted the note graph panel into graph-core with a read-only (viewing) option.

## [0.10.0] - 2026-07-09

### Fixed

- Removed a ternary expression that always evaluated to the same value (Sonar S3923).

## [0.9.0] - 2026-06-30

### Added

- Thinking-method diagrams: new `structure-map` diagram type, with cascading relation updates on partial delete/rename.
- Mindmaps now use a FreeMind-style layout (central root, leaf-count-balanced left/right expansion, bezier curves).

### Fixed

- Mindmap child-node overlap resolved (sibling spacing made angle-dependent).
- Edge metadata is now carried on the label text element to prevent the edit field from inflating.

## [0.8.0] - 2026-06-20

### Added

- Added typed note-relation vocabulary (depends-on / implements / part-of / supersedes / refines) and per-relation-type edge styling.

## [0.7.0] - 2026-06-17

### Added

- Added thinking-method diagram support: presets, a DSL parser, and SVG rendering for 10 diagram types.
- Added the `buildNoteGraph` preset for constructing a frontmatter-derived document note graph.
- Added a spec→DSL serializer and `node.metadata.path`.

### Fixed

- Addressed pre-merge review findings (reject self-references, normalize diagram-type names, and related fixes).

## [0.6.0] - 2026-06-13

### Added

- Added the `anytime-graph` Web Component for React-free distribution.

### Changed

- **Breaking:** Fully removed the React peer dependency. React-coupled helpers (`useCanvasBase`, `MinimapCanvas`) moved to the new `@anytime-markdown/graph-react-islands` package. Consumers using these must now import them from `graph-react-islands`.

## [0.5.1] - 2026-06-13

### Changed

- Upgraded to TypeScript 6.0.3 (monorepo-wide build toolchain update).
- Bundled `drawEdgePreview` coordinates into a single parameter object (SonarCloud S107).

## [0.5.0] - 2026-06-08

### Changed

- Removed `@mui` from `MinimapCanvas`, deriving canvas colors from the in-house color system (MUI reduction Phase 3e).

## [0.4.1] - 2026-05-27

### Changed

- SonarCloud code quality improvements: reduced cognitive complexity (S3776) and mechanical safe fixes. No functional changes.

## [0.4.0] - 2026-05-24

### Added

- Added read-only `GraphView` (`./viewer` subpath) for vanilla embed consumers
- Added radial mindmap layout
- Added rooted tree layout (hierarchical layout with `rootId` support)
- Added collapsible subtrees to the read-only viewer (click connector endpoint to collapse; hover to show -/+ toggle)
- Added overview minimap to the read-only viewer (aligned with trail-viewer `MinimapCanvas`)
- Added opt-in node selection and drag-move to the read-only viewer

### Fixed

- Corrected wheel zoom in `GraphView` and preserved viewport on resize
- Converted pointer coordinates to canvas backing px, fixing hit-test / pan / zoom misalignment on DPR > 1

### Changed

- Extracted `resolveEdgesForRender` into the engine to deduplicate adjacency building and achieve O(1) node lookup

## [0.3.4] - 2026-05-21

### Changed

- Resolved SonarCloud findings across `graph-core` (S7769, S7735, S7748, S107, and others)
- Improved pure-logic unit-test coverage (`reducer`, `groupClustering`, and others to 100%)

## [0.3.3] - 2026-05-20

### Changed

- Extracted `deleteGroupsContainingSelection` helper from `useCanvasBase` to reduce cognitive complexity (S3776)

## [0.3.2] - 2026-05-17

### Changed

- Version bump only (no functional changes since 0.3.1)

## [0.3.1] - 2026-05-15

### Changed

- Test coverage added for culling / shape / drawHelpers paths without a real canvas

## [0.3.0] - 2026-05-04

### Added

- `fragment` shape for sequence diagram fragments

### Fixed

- React component props wrapped in `Readonly` (Sonar S6759)
- Removed unnecessary type assertions (Sonar S4325)
- Replaced array-index keys with stable composite keys (Sonar S6479)
- Replaced global `parseInt` with `Number.parseInt` (Sonar S7773)

### Changed

- Split `handleKeyDown` into per-category handlers to reduce cognitive complexity (Sonar S3776)
- Split `handleMouseDown` into per-mode helpers (Sonar S3776)
- Extracted layer helpers from `assignCoordinates` in physics (Sonar S3776)
- Extracted helpers from `computeVisibleElements`, `findShortestPath`, `findBestSnap` in engine (Sonar S3776)
- Table-driven optional drawio node style parts; collapsed `buildNodeStyle` ternary chains (Sonar S3776)
- Preferred `globalThis.localStorage` over `window.localStorage` (Sonar S7764)

## [0.2.3] - 2026-05-03

### Added

- `onNodeCtrlClick` callback option for Ctrl+click multi-select toggle
- `wheelRequiresShift` option to require Shift key for wheel zoom

## [0.2.2] - 2026-05-02

### Added

- Dim unrelated elements in the graph when a node is selected

### Fixed

- Move `MinimapCanvas` above the left-side control panel
- Order minimap controls
- Move fit control into minimap

## [0.2.1] - 2026-04-24

### Added

- Tests for `splitManualTopBottom`, `packGroupMembers`, and nested frame layout

## [0.2.0] - 2026-04-23

### Added

- `MinimapCanvas` component: overview minimap with viewport drag-to-pan and zoom in/out buttons
- Exported `MinimapCanvas` from package index
- Frame Z-behavior: `hitTestFrameBody` and node drag inside frames in `useCanvasBase`

### Changed

- `LIGHT_COLORS` aligned with sumi-e design system palette

## [0.1.5] - 2026-04-18

### Added

- Add `onNodeContextMenu` callback to `useCanvasBase` for context menu support
- Show dot at connector start point

### Fixed

- Include frame nodes in context menu hit test
- Reduce connector start dot radius from 5 to 3

### Changed

- Break circular dependency between `shapes` and `shapeRenderers`

## [0.1.4] - 2026-04-12

### Fixed

- Fix `.gitignore` pattern that inadvertently excluded `trail-core/src/c4/coverage/` source files from version control

## [0.1.3] - 2026-04-12

### Changed

- Added `json-summary` to jest `coverageReporters` for E2E coverage integration

## [0.1.2] - 2026-04-11

### Added

- Unit tests for drawEdge in edgeRenderer

### Changed

- Reduce cognitive complexity in renderer.ts, textRendering.ts, hitTest.ts, smartGuide.ts (SonarCloud S3776)
- Reduce cognitive complexity in importDrawio.ts, importMermaid.ts, exportDrawio.ts (SonarCloud S3776)
- Reduce cognitive complexity in visibilityGraph.ts, vpsc.ts, resolveAllCollisions.ts, parseEdge.ts (SonarCloud S3776)
- Reduce cognitive complexity in findShortestPath.ts, hierarchical layout, PhysicsEngine, drawEdge (SonarCloud S3776)
- Fix SonarCloud issues: remove commented-out code (S125), remove unnecessary assignments (S1854), optional chaining (S6582), localeCompare for sort (S2871), consolidate duplicate branches (S1871), use replaceAll (S7781)

## [0.1.1] - 2026-04-07

### Added

- Person shape support for graph nodes
- `useCanvasBase` hook extracted for shared graph operations
- Editor key bindings in useCanvasBase

### Changed

- Wheel behavior: Shift+wheel for zoom, wheel for scroll in matrices

### Fixed

- Type errors in useCanvasBase (SELECT_RECT_COLORS / CanvasColors mismatch)
- SonarCloud issues (S1854, S6557, S4624, S6481, S3358, S6582)

## [0.1.0] - 2026-04-04

### Added

- Mermaid diagram import with mermaidParser for flowchart/sequence/class/state diagrams
- Hierarchical physics layout engine for layered graph visualization
- Orthogonal edge routing with visibility graph algorithm
- Frame collapse support for expandable/collapsible node groups
- Waypoint support for manual edge path adjustment
- Straight routing mode for connector edges
- Parallel connector path offset between same node pair
- Bottom-up subgraph layout for mermaid import
- Nested frame layout in layoutWithSubgroups
- Detour path when connector endpoints overlap

### Changed

- Split shapes.ts into shapeRenderers and textRendering modules
- Extract orthogonalRouter from visibilityGraph for separation of concerns
- Extract draw helpers from overlays
- Extract magic numbers to constants
- Replace pathfinding module with visibilityGraph-based orthogonal routing
- Remove obstacle avoidance from connector routing
- Remove 'arrow' from EdgeType

### Fixed

- Deflect bezier control points perpendicular to edge side
- Center-symmetric offset for parallel connector endpoints
- Adapt layer spacing to node height in hierarchical layout

## [0.0.3] - 2026-04-01

### Added

- Add metadata to GraphNode and weight to GraphEdge
- Add linearScale and interpolateColor utilities for data mapping
- Preserve metadata and weight in Draw.io and SVG export
- Add graph traversal, batch import, and node filter
- Add path highlight and filter panel

### Fixed

- Fix readonly type mismatch in resolveConnectorEndpoints and RenderOptions

## [0.0.2] - 2026-03-29

### Fixed
- SonarCloud minor issues resolved
- SonarCloud major issues resolved

## [0.0.1] - 2026-03-27

Initial release.

### Added

**Nodes**
- 10 node types: rect, ellipse, diamond, parallelogram, cylinder, sticky, text, doc, frame, image
- Frame node for visual grouping
- Node locking and z-index layer ordering
- Drag-and-drop image placement
- Node URL hyperlinks
- Text overflow clipping with ellipsis

**Edges**
- 3 edge types: line, arrow, connector
- Orthogonal connectors with A* obstacle avoidance routing (binary heap open set)
- Bezier curve edges with manual control points
- Edge labels and configurable endpoint shapes (arrow, circle, diamond, bar)
- Extra connection points customization

**Canvas**
- Smart guides with snap-to-alignment
- Grid snap for nodes and resize
- Node alignment (left, right, top, bottom, center) and distribution
- Viewport: pan, zoom (0.1-10x), fit-to-content with animated easeOutCubic easing
- Viewport culling for rendering performance
- Undo/redo with selection state preservation (max 50 history entries)
- Shape hover bar for quick actions on selected nodes
- Drag-time collision detection
- Dark/light theme support with theme-aware rendering

**Layout**
- Physics-based layout (force-directed, Fruchterman-Reingold algorithms)
- VPSC constraint-based overlap removal
- Auto-spread connected nodes for readable layouts

**Export / Import**
- SVG export with support for all node types and gradients
- draw.io XML export/import (xmldom compatible for Node.js)

**Accessibility**
- Canvas ARIA role, labels, and live status region
- Arrow key navigation for node movement
- Color palette keyboard navigation with ARIA roles
- PropertyPanel control labels
- prefers-reduced-motion support for animations
- aria-live announcements for node add/delete
