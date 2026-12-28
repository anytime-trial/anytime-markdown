# Changelog

All notable changes to the "anytime-markdown" VS Code extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.31.1] - 2026-12-28

### Fixed

- Writing to a linked file or from the note graph now keeps the character encoding and line endings of files that are not open. Previously they were always written as UTF-8, which garbled Shift_JIS files and changed CRLF to LF.
- A linked file that cannot be read with the configured encoding without losing characters is no longer shown or edited. The reason is displayed instead.
- A failure to save a linked file is no longer reported as a success.
- In the bundled MCP server (mcp-markdown), `update_section` no longer joins the next heading to the new content when the content does not end with a line break.
- In the bundled MCP server, `format_markdown` no longer removes hard line breaks in list items and block quotes.

### Editor Core (markdown-editor / markdown-rich-editor)

- Text such as `a<b` no longer causes the text after it to be dropped on load. Tags written as text, such as `&lt;b&gt;`, stay text.
- Saving no longer rewrites the content of code blocks. Blocks fenced with `~~~`, blocks that contain shorter fences, and unclosed blocks are handled as code. A block whose content includes a fence line is saved with a longer fence.
- Zero-width characters in the original text are no longer removed on save.
- A `\` followed by `n` in a comment, as in `C:\new`, no longer turns into a line break when the file is reopened.

## [1.31.0] - 2026-12-27

### Added

- Added the `anytimeMarkdown.formatOnOpen` setting (off by default), which controls automatic formatting when Markdown is opened.
- While a Markdown file is open in the standard text editor, the editor title bar shows an "Open with Anytime Markdown" button.
- Added the command "Anytime Markdown: Set as Default Editor for Markdown". It adds `*.md` and `*.markdown` to your `workbench.editorAssociations` setting and keeps the associations for other file types.
- Added the `anytimeMarkdown.claudeIntegration.autoSetup` setting. When it is off, opening a workspace no longer configures `.mcp.json` or installs skills into `.claude/skills/` automatically. The commands still work.

### Changed

- Editing no longer changes the notation of the parts you did not touch (list markers, table spacing, and so on). Previously, a single-character edit saved formatting for the whole document. Turn on `anytimeMarkdown.formatOnOpen` to restore the previous behavior.
- In Edit mode, links to other files open with Ctrl/Cmd+click or a double click. A plain click only places the cursor, so you can edit the link text. Review mode and read-only mode still open links with a plain click.
- Notifications and the status bar now follow the `anytimeMarkdown.language` setting and the VS Code display language. They used to mix Japanese and English. Notifications about MCP server registration are still in Japanese.
- All commands are now under the "Anytime Markdown" category, and their titles are in Japanese when VS Code is in Japanese. The editor appears as "Anytime Markdown" in the "Reopen Editor With" list. In Japanese, the Timeline view is now named "タイムライン".
- "Compare with this commit" no longer appears in the Command Palette. Click a commit in the Timeline view to use it.

### Fixed

- The screen shown in place of a diff pointed to "GIT HISTORY", which does not exist. It now points to "Timeline".
- "Reinstall Markdown Skills" reported success even when no workspace was open or the installation failed. It now reports success only when skills were installed, and shows a warning otherwise.
- The description of `anytimeMarkdown.fontSize` said that 0 uses the VS Code default. It now says that 0 uses the editor default (17px), which is what happens.
- The cursor position in the status bar had a "Go to Line" tooltip but did nothing when clicked. The tooltip was removed.
- The "History and commit comparison" steps in the README now match the actual operations.
- In files with CRLF line endings, the front matter of AI notes and code blocks in the note graph were not recognized. The right side of compare mode is now saved with the line endings it was loaded with.
- The status bar now shows the document's own line ending for files with CRLF line endings.
- The bundled MCP server (mcp-markdown) missed image annotations in files with CRLF line endings, and untrusted sections (such as comments) in files with CRLF or CR line endings.

### Editor Core (markdown-editor / markdown-rich-editor)

- "Clear Screen" in the context menu now asks for confirmation before clearing.
- Typing `/markdownAll` in the slash command menu now finds the full feature template. The welcome document mentioned it, but it did not match.
- The welcome document now describes operations that also apply to VS Code.
- Removed disabled and unassigned keys from the keyboard shortcut list definition.
- Documents with CRLF line endings no longer show lines containing only `\` in place of blank lines and code block lines. The compare view no longer marks every line as changed, and pasted text no longer keeps CR characters.
- Comments, image annotations and GIF settings are now read again when a document is opened or changes externally. Previously, the next save could revert or drop them.
- Math and PlantUML previews now work with screen readers: formulas have a name, and the button that allows loading PlantUML can be reached. In read-only views, previews that overflow their frame can be scrolled with the keyboard.

## [1.30.2] - 2026-12-26

### Changed

- The bundled `anytime-markdown-output` skill now describes `c4Scope` as a way to find the design documents that cover changed code. The description of the `check_alignment` tool was removed.

### Editor Core (markdown-editor / markdown-rich-editor)

- Removed unused translation keys. The editor behaves the same.

## [1.30.1] - 2026-12-26

### Security

- The Timeline started Git by name only. On Windows, a `git.exe` placed in the opened folder could run instead. It now uses Git resolved to an absolute path.
- Screen mocks (`screenmock`) no longer let elements other than plain links (image maps and SVG links) navigate the frame to external pages.

### Fixed

- Math was drawn in a fallback font, and embedded cards (YouTube, Spotify, Figma, draw.io) and the GIF recording preview were not shown. The editor's content security policy blocked the math fonts, the embedded frames and `blob:` images. Frames are allowed only for those four embed sources.
- Markdown files in an encoding other than UTF-8 (such as Shift_JIS): the editor's own save was taken for an external change and garbled content was loaded.
- Compare mode: saving the right side could overwrite a file compared earlier. The save destination is now forgotten when the comparison ends and when the right side is replaced by a dropped or picked file. The compared file is read and written in its own encoding.
- With auto reload off, "Reload" dropped changes that arrived while the notification was visible.
- Opening a Git diff replaced every other tab with the landing page.
- Scrolling one tab scrolled every other tab.
- Overwriting an image is now limited to existing image files under the document folder. Cropping an image with a URL-encoded path (such as `a%20b.png`) no longer creates a separate file.
- Formatting on save (`editor.formatOnSave` and similar) was treated as an external change and raised a conflict prompt.
- In the second and later folders of a multi-root workspace, relative links and embedded Markdown could not be opened.
- Each Bash command run by Claude Code locked the Markdown file edited just before. This also needs the updated Anytime Agent extension.
- After "Compare with Commit" on a tab that was already open, a diff of the same file did not show the landing page.
- An embedded Markdown file could not be saved while a Git diff of the same file was open.
- Adding a relation in the note graph wrote to disk and ignored unsaved content of the open document.
- The mcp-markdown server registered in the VS Code MCP list did not start on desktop VS Code.

## [1.30.0] - 2026-12-22

### Changed

- Bundled skill `anytime-markdown-output`: references to documents, scripts and paths that exist only in the developer's environment were removed, so the skill applies to any project.
- The edit lock check no longer reads Claude Code conversation logs (`~/.claude/projects/`). The lock behaves as before.
- The bundled skills `anytime-mermaid` and `anytime-markdown-usage` were merged into `anytime-markdown-output`. The copies deployed by this extension in `.claude/skills/` are deleted on activation.
- The bundled skill `anytime-markdown-output` is shorter. General Markdown syntax was removed, and the details of `c4Scope` and chart design moved to `references/`, so they are read only when needed.

### Removed

- The bundled skill `anytime-doc-authoring`, the Claude Code Stop hook that asks for a review of edited Markdown, and the setting `anytimeMarkdown.claudeDocCheckHook` moved to the Anytime Agent extension. Install that extension to keep using them.
  - Already deployed copies are not deleted. If you no longer need them, delete `.claude/skills/anytime-doc-authoring/` and the `Stop` hook that calls `doc-check.cjs` in `.claude/settings.local.json`.
- The bundled skill `anytime-reverse-spec` moved to the Anytime Agent extension. Install that extension to keep receiving updates. Already deployed copies are not deleted. If you no longer need the skill, delete `.claude/skills/anytime-reverse-spec/`.

## [1.29.0] - 2026-12-21

### Removed

- **Breaking:** Document search was removed. The extension no longer creates or updates the search database (`catalog.db`).
  - The `Rebuild Doc Search Index` command and the settings `anytimeMarkdown.docSearch.dbPath` and `anytimeMarkdown.docSearch.intervalMinutes` are gone.
  - The bundled MCP server (mcp-markdown) no longer provides `search_docs`, `search_sections`, `doc_backlinks`, or `doc_neighbors`. Use your agent's built-in search together with the folder indexes instead.
  - An existing `catalog.db` is not deleted. You can delete `.anytime/markdown/catalog.db` in your workspace, or the file you set in `docSearch.dbPath`.

### Changed

- Folder indexes (`index.<lang>.md`) are still generated on startup, every 30 minutes, and from the command. The interval is now fixed, so it also applies if you had set `docSearch.intervalMinutes` to `0`.

### Security

- JavaScript written in a document's frontmatter (`---js`) is no longer executed. Previously, opening the note graph, generating folder indexes, or reading such a file through the bundled MCP server ran the code. These files are now treated as having invalid frontmatter.
- The extension no longer writes to a workspace you have not trusted. Previously, opening an untrusted folder in Restricted Mode created `.mcp.json` and installed skills in `.claude/skills/`. Both now happen when you trust the workspace.
- Embedded link cards and pasted-image downloads can no longer reach your internal network through a redirect. Image downloads from internal addresses, such as `localhost` or an intranet server, are now refused. The time limit (10 seconds for images, 5 seconds for cards) now covers the whole download.
- Internal addresses written in IPv6 form (such as `::ffff:127.0.0.1`) are now blocked for link cards, RSS, web import, and image downloads.
- The editing-lock check now asks the Anytime Agent status worker only on its port on `127.0.0.1`, instead of the URL recorded in `agent-worker.json`.

### Fixed

- The editor and the document are now kept in sync by version and content, not by timestamps, so edits are no longer lost or reverted when changes arrive close together.
- Mode switching and compare now act on the tab you are looking at. A diff view is no longer detected by how soon it opened after another file.
- Links to a heading in another file (`other.md#heading`) now open the file and scroll to the heading.
- Saving an image no longer overwrites an existing file with the same name. Images given as SVG data URLs can now be saved.
- Adding to a `related` list that is not indented now appends to the list correctly.
- Folder index generation restarts when you trust the workspace or change `docsRoot`. Hand-written indexes are no longer overwritten by generated ones; they are skipped with a warning.
- The bundled MCP server keeps the formatting and comments of keys that `update_frontmatter` does not change, and extracts headings correctly around `~~~` and nested code fences.
- When Claude Code moves on to edit another file, the lock on the previous file is released.
- The MCP server entry written to `.mcp.json` now sets `ELECTRON_RUN_AS_NODE`, so the bundled MCP server starts in the desktop version of VS Code.

### Editor Core (markdown-editor / markdown-rich-editor)

- Frontmatter is separated correctly in CRLF documents and is no longer lost on external changes in source mode.

## [1.28.1] - 2026-12-19

### Changed

- Bundled skill `anytime-doc-authoring`: the simplification rules now also cut generic statements that fit any document, unconnected runs of assertions, and text that repeats a diagram. A section on ordering conclusions, reasons, and examples was added.

## [1.28.0] - 2026-12-08

### Added

- The bundled `anytime-doc-authoring` skill now includes simplicity rules (`references/simplicity.ja.md`) and a Claude Code Stop hook (`scripts/doc-check.cjs`). When skills are installed, the extension registers the hook in the workspace's `.claude/settings.local.json`. After Claude edits Markdown in a turn, the hook asks it to review the edited parts against the rules.
  - New setting `anytimeMarkdown.claudeDocCheckHook` (default `true`). Set it to `false` to remove the hook.
  - The hook is not registered in untrusted workspaces or when the script is missing.

### Changed

- Bundled skills: the definition of "simple" now lives only in `anytime-doc-authoring/references/simplicity.ja.md`. Supplementary notes are written as a "（メモ）" list right below the table or paragraph they belong to.

### Security

- Updated `dompurify` to 3.5.1 (`SAFE_FOR_TEMPLATES` bypass when sanitized output is reparsed).

### Editor Core (markdown-editor / markdown-rich-editor)

- Ctrl+F / Ctrl+H open the search bar in every mode, wherever the focus is. Source mode can now search and replace too.
- Fixed footnote definition lines getting escaped brackets and a trailing `\` on save.
- External changes (such as edits by Claude) are now shown while in review mode.

## [1.27.0] - 2026-11-30

### Added

- PlantUML diagrams can now be rendered locally with a downloaded `plantuml.jar`, for environments that cannot send diagram sources to www.plantuml.com (confidential diagrams, offline use).
  - New settings `anytimeMarkdown.plantuml.renderer` (`server` / `local`, default `server`), `anytimeMarkdown.plantuml.jarPath` and `anytimeMarkdown.plantuml.javaPath`. All three point at executables, so they are machine-scoped and cannot be changed from workspace settings.
  - The command "Select PlantUML jar" saves the chosen jar to user settings and switches to `local`.
  - In Restricted Mode, `local` is disabled and diagrams render on the web server.
  - PlantUML runs with the ALLOWLIST profile, which blocks outbound access such as `!includeurl`. `!include` can read only the document's folder and the workspace folders; relative paths resolve from the document's folder.
  - Failures do not fall back to web rendering; they are shown as a message and logged to the OutputChannel.

### Fixed

- In the document index, related lines made default-type (references) items look like they belonged to the preceding type (such as part-of). When default and other types are mixed, default-type items now carry their type name too.

### Editor Core (markdown-editor / markdown-rich-editor)

- `[!TYPE]` paragraphs in the middle of a blockquote are no longer rewritten to `\[!TYPE\]` on save.
- PlantUML rendering can be swapped for a local renderer; fixed PNG export, NBSP handling and stale results overwriting newer ones.

## [1.26.4] - 2026-10-25

### Changed

- The bundled skill `anytime-reverse-spec` is now manual-only (`disable-model-invocation: true`). Its description no longer loads into Claude Code's startup context; run it as `/anytime-reverse-spec`.
- `anytime-doc-authoring`: removed the reference to the retired `anytime-build-webapp` skill.

## [1.26.3] - 2026-10-25

### Security

- Updated `dompurify` to 3.4.17 (`SAFE_FOR_TEMPLATES` bypass in shadow root content) and `markdown-it` to 14.3.3 (quadratic-time DoS in inline HTML parsing).
- Updated the bundled MCP server `mcp-markdown` to `zod` 4.6.7 (from 3.25.76) to address memory exhaustion when validating oversized constrained collections.

## [1.26.2] - 2026-10-11

### Security

- Updated the bundled `@modelcontextprotocol/sdk` to 1.32.1 to address an OAuth client issue where credentials could be sent to an authorization server chosen by the MCP server.
- Updated `prosemirror-view` to 1.42.6 (and `prosemirror-model` to 1.25.12) to fix an XSS in paste handling.

## [1.26.1] - 2026-10-03

### Changed

- Bundled MCP server `mcp-markdown`: the HTML `<img>` pattern is rewritten so it no longer backtracks super-linearly on malformed input. Matches are unchanged.

### Editor Core (markdown-editor)

- Internal refactors for SonarCloud findings (no behaviour change).

## [1.26.0] - 2026-09-30

### Added

- Bundled MCP server `mcp-markdown`: new tool `get_image_annotations` returns the annotations (rectangles, circles, lines and comments) attached to images in the editor, resolved to each image with its surrounding heading, so agents can act on image review comments. Images are counted with markdown-it, the same way as the editor.

### Editor Core (markdown-editor)

- Consolidated the image annotation storage format into one module shared with `mcp-markdown` (saved format unchanged).

## [1.25.2] - 2026-09-29

### Editor Core (markdown-editor)

- Fixed headings in the `professional` preset being rendered in monospace.
- Updated `markdown-it` to 14.3.2 (GHSA-253c-mchw-3w2r).

## [1.25.1] - 2026-09-29

### Changed

- Bundled skills updated (`anytime-doc-authoring` 18 → 19, `anytime-reverse-spec` 9 → 10). `anytime-reverse-spec` now detects concurrent sessions through `.git/anytime/claims`, drops the note about the removed `validate-markdown.sh`, and formats files outside the workspace root with `npm run docs:format`. Non-existent paths and moved references were corrected in both skills (prompt-audit High findings).

## [1.25.0] - 2026-09-28

### Added

- When a document is reloaded after an external change, the extension now consults the AI edit ledger (`.anytime/markdown/agent-edits.jsonl` in an ancestor directory) and hands the sections rewritten by AI to the editor for highlighting. Entries for the same document written after the document was opened (or after the previous check) are folded by heading and occurrence. Without a readable ledger the change is treated as a plain external change, never claimed as an AI edit.

### Changed

- Bundled skills updated. The out-of-root procedure in `anytime-markdown-output` now uses `npm run docs:format` (a CLI with the same formatting rules and Section Lock guard as the MCP tool) instead of visual checks.

### Editor Core (markdown-editor / markdown-rich-editor)

- Sections rewritten by AI are highlighted. Headings passed by the host via `setAgentEdits` get `data-am-agent-edit="recent"` on the section and a 🤖 marker after the heading. Editing the section, or pressing the confirm button in the outline, clears that section only. Editing is never blocked. Targets are identified by heading identity (level, normalised text, occurrence), so adding or removing headings above does not move the highlight to another section.
- Content written by others or fetched from outside (tweet embeds, OGP cards, other people's comments) now carries the trust-boundary attribute `data-untrusted-content`.
- The editor body `role="textbox"` has an aria-label, clearing an axe accessibility violation.

### MCP Server (mcp-markdown)

- Read tools (`get_section` / `search_docs` / `search_sections`) return boundary information in `structuredContent.trust` (boundary: workspace / external / unknown, and untrustedSegments clipped to the section's line range). The text content is unchanged.
- Write tools (`update_section` / `update_frontmatter` / `format_markdown` fix) append their execution to the AI edit ledger `agent-edits.jsonl`. A failed append never fails an already successful document write.

## [1.24.3] - 2026-09-26

### Changed

- Bundled skills updated. `anytime-doc-authoring` now carries the clarity review previously held by an archived skill, and skill descriptions were shortened to reduce startup context (`anytime-markdown-output`, `anytime-markdown-usage`, `anytime-reverse-spec`).

## [1.24.2] - 2026-09-23

### Security

- mermaid updated from 11.15.0 to 11.17.2.

### Changed

- Bundled skills updated. `anytime-mermaid` now says not to write layout / theme / look into a diagram (the app switches the theme between dark and light), and statements that subagents do not inherit CLAUDE.md were corrected to match measured behaviour.

### Diagram Core (diagram-core / diagram-viewer)

- Diagrams have an orientation (left-to-right / top-to-bottom) that decides where elbow lines attach and bend; top-to-bottom also lays generations out as rows. Two elements in the same column or row are joined between their facing sides.
- Fixed: marriage lines of couples with children and lines from a third or later parent vanishing in elbow mode, dashed lines looking solid when zoomed out, and a selected line's midpoint handle hidden under the grid's ＋.

## [1.24.1] - 2026-09-22

### Editor Core (markdown-editor / markdown-rich-editor)

- `constants/colors.ts` records that seven of its theme values are duplicated in `diagram-viewer`, so the two are changed together. No behaviour change.

### Diagram Core (diagram-core / diagram-viewer)

- The viewer is now a Custom Element (`<anytime-diagram-viewer>`) that supplies its own theme, and hosts can attach their own items to an element and observe selection.
- Fixed in the viewer the extension bundles: opening an annex group no longer reports a selection, an attribute change no longer reverts `editable` / `compact` given through options, the element no longer overrides a host's `--am-color-*`, and JSON that parses but is not a document no longer blanks the diagram.

## [1.24.0] - 2026-09-22

### Changed

- The webview bundle now pins `@anytime-markdown/diagram-core` and `@anytime-markdown/diagram-viewer` to this worktree's `src`, as it already does for the other workspace packages, so a build never resolves them to another checkout's sources.

### Editor Core (markdown-editor / markdown-rich-editor)

- Added the `anytime-diagram` code block language (genealogy fence). The fence body is the same `DiagramDocument` JSON as a `*.diagram.json` file; the "Genealogy Diagram" slash command inserts an empty document and opens the dedicated edit dialog.
- Inline previews of `anytime-diagram` no longer collapse to the width of the title: full-width preview is now decided by language rather than by code block kind, and the preview container is a column flex box so the viewer can grow into it.

### Diagram Core (diagram-core / diagram-viewer)

- Saving a fence that contains a hand-drawn connector no longer fails validation. The screen-shaped anchors are normalised through `validateDiagramDraft` in `diagram-core`, one place shared by the fence, `mcp-diagram` and web-app.
- The edit dialog opens already in editing mode with a single "Apply" action, and connectors between two aligned elements bow clockwise instead of flattening into a straight line.

## [1.23.3] - 2026-09-21

### Editor Core (markdown-editor / markdown-rich-editor)

- Added the `diagramPage` navigation label to the `en` / `ja` i18n resources.

## [1.23.2] - 2026-09-13

### Changed

- Bundled skill `anytime-doc-authoring` (manifest 15 → 16): the post-implementation test design procedure no longer depends on the `superpowers` plugin's skills and points at this repository's own review route instead.

### Editor Core (markdown-editor / markdown-rich-editor)

- Mermaid styles keep their `url('#id')` fragment references, which were previously dropped as external URLs.
- Super-linear regex backtracking (Sonar S8786) and deprecated global APIs were cleared out of slug generation, screenmock parsing and the 3D surface plot builder.

### Bundled Packages (mcp-markdown / markdown-catalog / section-lock-core / chart-core)

- The heading parsers in `get_outline` / `get_section` / `update_section`, in the catalog's section splitter and in the section lock now pin the heading text with `\S` instead of letting `(.+)` overlap the surrounding whitespace (Sonar S8786). This widens what they accept: a heading line whose text is empty (`"## "`) now matches with an empty title where it previously did not match at all.
- The section lock reads ATX headings and strips closing hashes by scanning, and normalises line ends with `trimEnd()`.
- `chart-core` strips the trailing ` x` / ` y` axis suffix from a header by scanning instead of `/\s*[xy]$/i`.

## [1.23.1] - 2026-08-25

### Fixed

- MCP registration command: `.mcp.json` entries are now reconciled (freshness-checked re-registration) instead of being registered only when absent, so a stale entry left by an older extension version is refreshed.
- MCP registration command: reconciliation updates only the fields it owns instead of replacing the whole entry, so user-added fields (e.g. `cwd`) on an existing entry survive.

### Editor Core (markdown-core)

- No changes.

### MCP Server (mcp-markdown)

- `rootDir` resolution is now explicit: `ANYTIME_MARKDOWN_ROOT` when set, otherwise the process cwd (the `.mcp.json` launch path deliberately does not pass the env var). A non-existent root is reported as a stderr warning instead of the server starting silently against it.

## [1.23.0] - 2026-08-22

### Added

- Skill installer (installSkills): bundled-skill dirs retired by merges/deprecations are now removed on activation via the explicit `OBSOLETE_SKILL_NAMES` list (no blanket "not in manifest" pruning; first entry: `anytime-spec-lookup`).
- Bundled skills: `anytime-reverse-spec` moved here from the Trail extension (v6). The agent extension's `anytime-ux-archeologist` was merged into it as the exterior-reverse mode (extracts DESIGN.md / UX concept / UX evaluation reports from running web apps without source access; procedure in `references/ux-archeologist.ja.md`).

### Changed

- Bundled skills: merged `anytime-markdown-check` (post-output verification) into `anytime-markdown-output` §10, consolidating authoring conventions and verification into one skill; the obsolete directory is cleaned up via `OBSOLETE_SKILL_NAMES`.
- Bundled skills: added a requirements-definition template (`references/requirements-template.ja.md`) and authoring rules (§2.8) to `anytime-doc-authoring`.
- Bundled skills: merged the agent extension's `anytime-impl-test-design` (post-implementation test design) into `anytime-doc-authoring` §6 (procedure in `references/impl-test-design.ja.md`), unifying the test-design authoring skills alongside §5.
- Bundled skills: merged `anytime-spec-lookup` (spec navigation) into `anytime-markdown-usage` §D, since both cover low-token document usage; backlink lookup now prefers `doc_backlinks`.
- Bundled skills: updated the skill-responsibility note in `anytime-markdown-output` to match the `anytime-spec-lookup` merge.

### Removed

- Bundled skills: retired `anytime-spec-lookup` as a standalone skill (its content now lives in `anytime-markdown-usage` §D).

## [1.22.0] - 2026-08-20

### Removed

- MCP (mcp-markdown): removed `read_markdown`, `write_markdown`, `grep_markdown`, `compute_diff` and `sanitize_markdown`. Use the agent's built-in Read / Write / Grep and `git diff` instead; the server now exposes 10 tools.

### Changed

- Bundled skills: `anytime-markdown-usage` no longer documents the removed MCP tools.

### Editor Core (markdown-editor / markdown-rich-editor)

- No changes in this release; the version is kept in sync with the extension.

## [1.21.2] - 2026-08-17

### Changed

- Bundled skills: `anytime-mermaid` gained an accessibility rule against carrying meaning in color alone; the `anytime-markdown-check` wording was tightened.

### Editor Core (markdown-editor / markdown-rich-editor)

- No changes in this release; the version is kept in sync with the extension.

## [1.21.1] - 2026-08-11

### Changed

- Extension-side changes are limited to the version bump; this release carries editor-core quality fixes.

### Editor Core (markdown-editor / markdown-rich-editor)

- Split 28 high-complexity functions without changing behavior.
- Fixed the SonarCloud high findings: `setAttribute` to `dataset`, a `sort` without a comparator, a redundant `void`, and a deprecated DOM API.

## [1.21.0] - 2026-08-09

### Changed

- Followed the document database rename: `doc-core.db` is now `catalog.db` and its tables carry the `catalog_` prefix. Path resolution and the ingest entry point were updated accordingly, and an existing database is renamed the first time the extension opens it.
- Refreshed the bundled skills (`anytime-doc-authoring`, `anytime-markdown-output`, `anytime-markdown-usage`, `anytime-spec-lookup`).

### Editor Core (markdown-editor / markdown-rich-editor)

- Version bump only, to keep the markdown release set in sync. No functional changes.

## [1.20.0] - 2026-08-08

### Changed

- Renamed the document search database from `doc-core.db` to `catalog.db` and moved path resolution into a new `docDbPath` module. An existing `doc-core.db` is renamed automatically the first time the extension opens it.

## [1.19.2] - 2026-08-04

### Changed

- Updated the bundled `anytime-markdown-output` skill to v6: it now documents which element IDs are usable for `c4Scope` and restates the criterion as "were you the primary implementer".

### Editor Core (markdown-editor / markdown-rich-editor)

- Added landing-page i18n strings for three roadmap items.

## [1.19.1] - 2026-08-03

### Changed

- Added `homepage` to the extension manifest so the Marketplace listing links back to the project site.
- Added links to the project site and the other Anytime extensions in the README.

### Editor Core (markdown-editor / markdown-rich-editor)

- `html` フェンス内の HTML5 media 要素（`video` / `audio` / `source` / `track` / `picture`）と `crossorigin` を許可（issue #155）
- `installChrome` を分割し認知的複雑度を 128 から 15 以下へ

## [1.19.0] - 2026-08-01

### Changed

- The webview's import bridge and theme wiring now follow the editor packages' new purpose-specific subpath surface.

### Editor Core (markdown-editor / markdown-rich-editor)

- パッケージを `markdown-viewer` → `markdown-editor`、`markdown-rich` → `markdown-rich-editor` へ改名（破壊的変更）
- 公開面を用途別 subpath へ整理し、catch-all exports を `internal/*` へ隔離
- スタイル注入・translator 解決・SSR 安全化基底・chrome トークン供給を ui-core へ集約

## [1.18.0] - 2026-07-30

### Changed

- The `.mcp.json` registration logic (atomic write, merge, registration command) moved to the shared `@anytime-markdown/vscode-common` package. Behaviour is unchanged, except that a `.mcp.json` whose `mcpServers` is not an object is now backed up instead of being overwritten.

### Fixed

- The webview no longer requests Google Fonts. The webview CSP (`style-src ${webview.cspSource} 'unsafe-inline'`) does not allow external CDNs, so the request was always blocked; preset fonts now fall back to system fonts. Theme application moved to a dedicated `webviewTheme` module so a unit test can hold the invariant.
- `ts-loader`'s `configFile` is now an absolute path, removing intermittent build failures where the parent-directory lookup picked up the root `tsconfig`.

### Editor Core (markdown-editor / markdown-rich-editor)

- Google Fonts の `<link>` を再適用のたびに取り除くようにした
- 埋め込みの共起ネットワーク図が共起の向き・時間軸・要素メモに対応

## [1.17.0] - 2026-07-22

### Added

- "Regenerate Doc Folder Indexes" command regenerates `index.<lang>.md` files under docsRoot from the command palette. A successful doc-core.db scan (DocIngestRunner) now triggers this regeneration automatically afterward (a failed scan does not, to avoid overwriting the index with incomplete input).

### Fixed

- `startDocIngest` invoked via a command no longer skips its first ingest run. The runner's own startup `runOnce` and the command handler's follow-up `runOnce` were racing on the same `running` guard, causing `regenerateDocIndexes` to report a spurious failure warning and `rebuildDocIndex` to skip its second run.

### Editor Core (markdown-editor / markdown-rich-editor)

- Added an `initialMode` option so the host can specify the startup mode explicitly.
- Added the cooccurrence-network diagram type shared with anytime-graph.
- Fixed angle-bracket autolinks being dropped by `sanitizeMarkdown`.

## [1.16.0] - 2026-07-19

### Changed

- The bundled-skill installer now copies directories recursively, so multi-file skills install correctly.
- Bundled skill `anytime-doc-authoring` gained writing standards for Japanese technical documents, and three review findings were addressed (stale skill references, template headings, source licensing).

### Editor Core (markdown-editor / markdown-rich-editor)

- Screenmock edit dialog gained a right-hand edit panel (parts, attributes, structure, screens) with variants, color tokens, offsets, drag-to-insert, hierarchy tree, screen management, snippets, templates, presets, reordering, alignment and zoom.
- Screenmock design editing supports drag reordering and Alt free placement.
- Ctrl/Cmd + wheel zooms the whole document; the code-block edit dialog gained a collapse/expand icon for the code pane.

## [1.15.0] - 2026-07-17

### Editor Core (markdown-editor / markdown-rich-editor)

- Screenmock fenced blocks: an interactive screen mockup fence with navigation, transitions and a component vocabulary, plus a design edit mode (mouse resize + write-back to source) and a slash-command insertion item. Includes cross-review fixes (9 items).

## [1.14.0] - 2026-07-17

### Added

- The bundled MCP server (`mcp-markdown`) enforces Section Lock on its write tools: edits touching a locked heading section are rejected as a second enforcement layer.

### Editor Core (markdown-editor / markdown-rich-editor)

- Section Lock: heading sections can be locked as "final", with outline lock/unlock buttons and frontmatter persistence (FR-8.3). Includes fixes for outline button display, frontmatter auto-expansion and a mount failure on locked documents.

## [1.13.4] - 2026-07-16

### Editor Core (markdown-editor / markdown-rich-editor)

- Updated the privacy policy strings consumed by the web app. No functional change to the extension itself.

## [1.13.3] - 2026-07-14

### Fixed

- The git timeline view renders commit timestamps in the local timezone. The Extension Host runs with `TZ=UTC` on WSL, so `Date`'s local getters were returning UTC values.

## [1.13.2] - 2026-07-13

### Changed

- Updated the bundled `anytime-doc-authoring` skill so its delegation reference points at `anytime-dev-cycle` (skill manifest bumped, so the skill is re-deployed on activation).

### Editor Core (markdown-editor / markdown-rich-editor)

- Fixed the markdown preview in fenced code blocks not following the editor body-width setting.

## [1.13.1] - 2026-07-12

### Changed

- Bundled skill `anytime-doc-authoring` now points at the `anytime-delegation` skill (the `codex-delegation` skill it referenced was merged into it).

## [1.13.0] - 2026-07-11

### Added

- Auto-register the bundled mcp-markdown server into the workspace `.mcp.json` on activation, merging with any existing entries via an atomic write.

### Changed

- Bundled skills updated: added the new `anytime-doc-authoring` skill (per-type documentation authoring rules) and `anytime-spec-lookup` (spec navigation, renamed from `spec-lookup`); renamed `anytime-markdown-mcp-tactics` to `anytime-markdown-usage`; refreshed `anytime-markdown-output`.

## [1.12.0] - 2026-07-11

### Added

- Added a note graph panel to the webview, shown only for GitHub-opened documents (viewing).

### Changed

- Bundled mcp-markdown now raises an ambiguous-heading error for duplicate headings and returns an operation summary from the update tools.
- Synced the mcp-tactics skill with the implementation, documenting write-side pitfalls.

### Editor Core (markdown-core)

- Wired the note graph panel to the editor side toolbar; show frontmatter in edit and review modes.

## [1.11.0] - 2026-07-11

### Changed

- Unified icon assets to the `camel_markdown-<size>` naming.

### Fixed

- Reflected hostReadOnly in the editorMode notification.

### Editor Core (markdown-core)

- Toolbar "Open" is now a menu with Google Drive and "Open from GitHub"; added a "New" button, a "Save" menu and an unsaved-changes guard.
- Save-target badge (Local / GitHub / Drive) in the status bar; GitHub overwrite-save relabeled "Commit to GitHub".
- Rendered preview for fenced markdown; fixed Mermaid labels stripped by DOMPurify; separated readOnly prop from user readonly mode.

## [1.10.0] - 2026-07-09

### Editor Core (markdown-editor / markdown-rich-editor)

- Added `DriveFileSystemProvider` for opening and saving Google Drive Markdown files with revision-based conflict detection.
- Added shared pure helpers for Google Drive API requests and page capture.
- Fixed a polynomial ReDoS in code-span protection (CodeQL js/polynomial-redos).

## [1.9.1] - 2026-07-02

### Security

- Added a workspace-trust guard and brought Disposable handling and logging into line with the project conventions.

### Editor Core (markdown-editor / markdown-rich-editor)

- Fixed vanilla-UI logic, editor-state subscription, and error-surfacing regressions; theme-tokenized diff colors.
- Fixed the PlantUML encoder; sanitized KaTeX / print SVG; symmetrized web-import sanitization with origin validation.
- Keyboard operation, aria, and i18n coverage for the vanilla UI.

## [1.9.0] - 2026-06-30

### Added

- Body-width `full` (full screen width) preset added to the VS Code measure setting.

### Fixed

- "Claude is editing" banner sometimes failed to clear; added a stale-state safety net and per-file lock delivery.

### Editor Core (markdown-editor / markdown-rich-editor)

- Thinking-method diagrams: structure-map diagram type, in-place inline label editing, and DSL-derived label editing (structure-map summaries, causal-loop polarity).
- Mindmaps switched to a FreeMind-style layout; child-node overlap fixed.
- New read-only `<anytime-markdown-view>` element for embedding.

## [1.8.0] - 2026-06-27

### Added

- Web page import: fetch a URL in the extension host with an SSRF-guarded fetch (manual redirect re-validation, content-type/size/timeout limits) and import it as Markdown — inserted at the cursor (`/web`) or opened as a new untitled document (toolbar).

### Editor Core (markdown-editor)

- Web page import (Readability + Turndown) via slash command and toolbar, with YAML-safe frontmatter.

## [1.7.0] - 2026-06-27

### Added

- Open linked Markdown files in the Markdown editor: clicking an internal link opens the target in the editor, and the linked file can be fetched and saved through the host.

### Fixed

- Intercept internal links at the window-capture phase so they no longer escape to the browser via `vscode-resource` URLs; resolve workspace-root (`/`-prefixed) links against the workspace root.
- Wire the webview `Ctrl+S` to the host save handler (it was falling back to a "Save As" download dialog).
- Wire `vscodeApi` into the webview mount.

### Editor Core (markdown-editor / markdown-rich-editor)

- mdEmbed transclusion (inline-editable embedded Markdown links), a `link` slash command, comparison-mode minimap diff markers, the restored change-overview minimap, and several change-gutter / search-bar / mdEmbed save-integrity fixes.

## [1.6.0] - 2026-06-24

### Added

- Made the body-measure width configurable via the `anytimeMarkdown.measure` VS Code setting, and restored the `fontSize` wiring.

### Changed (Breaking — settings)

- Unified the documentation-root settings into a single top-level `anytimeMarkdown.docsRoot`, used by both doc search indexing and the Note Graph panel. The previous keys `anytimeMarkdown.noteGraph.repositoryPath` and `anytimeMarkdown.docSearch.docsRoot` were removed — reconfigure `anytimeMarkdown.docsRoot` if you had set either.
- Doc search now indexes the entire `docsRoot` (previously limited to a subdirectory). Removed the `anytimeMarkdown.docSearch.subDir` setting.

### Removed

- Removed the unused `anytimeMarkdown.editorMaxWidth` setting (it was never applied by the editor).
- Removed the `anytimeMarkdown.claudeStatus.directory` setting. Claude Code editing status is now read from the agent-status worker (DB), so the old `claude-code-status.json` file path is no longer used.

### Editor Core (markdown-editor / markdown-rich-editor)

- Removed the spell-check feature; source mode now wraps on narrow widths; image crop edit goes full-screen; table inline-toolbar ops moved into the edit dialog; `embed-all` template gains Anytime Chart / Thinking Diagram sections; HTML edit live preview and code-block preview highlighting restored.

## [1.5.1] - 2026-06-23

### Editor Core (markdown-editor / markdown-rich-editor)

- Wide tables now scroll horizontally on narrow viewports (the table wrapper is rendered by default).

## [1.5.0] - 2026-06-22

### Added

- Bundle the `mcp-markdown` MCP server in the extension and auto-register it, so the Markdown MCP tools work on install alone.
- Bundle the `doc-core` document-search pipeline (node:sqlite based ingest + `search_docs` / `doc_backlinks` / `doc_neighbors`).
- Bundle the Markdown skill set and auto-install it into the workspace `.claude/skills/` on activation.

### Security

- Guard bundled skill names against path traversal (`isSafeSkillName`).

### MCP (mcp-markdown)

- Add `format_markdown`: in-place style fix following the markdown-check conventions, returning only a diff summary to save tokens.
- Add `search_sections` / `get_frontmatter` / `update_frontmatter` / `grep_markdown`.
- `search_docs` excerpts/snippets and `get_section` `maxChars`; section-granular FTS.
- Heading blank-line convention changed from 2 to 1 line above (formatting rule update).

### Editor Core (markdown-editor / markdown-rich-editor)

- Extract vanilla UI primitives into `@anytime-markdown/ui-core`.
- `anytime-chart`: combo-stacked / combo-area / markers samples; chart-core bottom legend, drill-down, pie centering.

## [1.4.0] - 2026-06-20

### Added

- Added typed note relations (relationship type picker and legend for depends-on / implements / part-of / supersedes / refines) to the note graph panel, with i18n support. Frontmatter `related` entries are parsed and written via gray-matter with typed relationship semantics.
- Added a spec index generator (`spec:index` script) and the `spec-lookup` skill for searching the spec index.

### Fixed

- Hardened the `related` frontmatter read/write path (pre-merge review fixes).

### Editor Core (markdown-editor / markdown-rich-editor)

- Bundled `chart-core`; `anytime-chart` fences render as `<anytime-chart>` Web Components with 9 chart types, DPR correction, hover tooltips, and a11y. Added a Table tab to the chart edit dialog and a `chart` slash command.
- Added a body-measure width switcher (Focused / Standard / Wide) using em-based presets for improved readability.
- Added 5 new Mermaid diagram samples; fixed deprecated Mermaid 11.15 syntax in existing samples.
- Applied pre-merge review fixes (duplicate chartLayer, area missing-value exclusion, header-column fallback, tab state).

## [1.3.0] - 2026-06-17

### Added

- Added a note graph panel in the editor's right rail (Outline-style): document-centric view with backlinks, mouse-draggable width, and a pin (keep-open) option that opens the note graph on startup across files.

### Editor Core (markdown-editor / markdown-rich-editor)

- Frontmatter-derived note graph viewer and in-preview WYSIWYG editing for thinking-method diagrams.
- Source-mode line-number gutter; `.md` drop-to-open on the content area and compare-mode left pane.
- Full-height right side rail; save icon enabled only when there are unsaved changes; design-spec alignment.
- Dark-mode theme following for editor root background / source text and Web Component chrome tokens.

## [1.2.0] - 2026-06-13

### Changed

- Switched the extension icon to the new camel branding.

### Editor Core (markdown-editor / markdown-rich-editor)

- Added the `anytime-markdown-view` Web Component (React-free read-only custom element) and an inline font/theme `viewerToolbar` in the read-only view.
- Hardened the Web Component base class for SSR/Node safety.
- Fixed read-only narrow-width wrapping and restored chromeless read-only parity.

## [1.1.0] - 2026-06-13

### Changed

- Upgraded TypeScript to 6.0.3 (build toolchain update).

### Editor Core (markdown-editor / markdown-rich-editor)

- Aligned editor body design with the design-system spec; changed the default body measure to 1000 px.
- Accessibility improvements: 44 px touch targets, unified focus rings, extended font-size cap.
- Fixed dark-mode regressions: side-toolbar icon disappearance, block-toolbar overlap, Mermaid preview colors, and figure-block dialog background/tab layout.

## [1.0.0] - 2026-06-12

### Changed

- Bundled the React-free editor core. The webview now boots from a vanilla bootstrap with React fully removed from the extension bundle, reducing bundle size.
- Reflect VS Code language changes via an `editorKey` remount.

### Editor Core (markdown-editor / markdown-rich-editor)

- Fully removed React from the editor core: all NodeViews and chrome are now native/vanilla. The legacy React implementation (136 src / 27 css / 148 tests) and the `markdown-react` package were removed.
- React islands (embed/graph previews) split into the separate `markdown-react-islands` package; viewer/rich cores are React-free.
- Numerous regression fixes (content CSS, shortcuts, beforeunload, merge mode, compare-mode codeblock editing, status bar).

## [0.18.0] - 2026-06-08

### Changed

- Bundled the rewritten editor core that fully drops MUI in favor of an in-house UI primitive kit (no extension-facing behavior change).

### Editor Core (markdown-editor / markdown-rich-editor)

- Removed all `@mui/material` / `@mui/icons-material` usage from the editor chrome and `markdown-rich-editor`, replacing it with an in-house `ui/` primitive kit and vendored icons (MUI reduction Phase 3a/3b).
- Replaced MUI `GlobalStyles` / `useTheme` / `useMediaQuery` with a stylis-based `ui/GlobalStyle`, `ThemeModeContext` (`useIsDark`), and an in-house media-query hook; dropped `@mui/*` and `@emotion/*` from peer dependencies.
- Fixed compare-mode imageRow badge layout.

## [0.17.0] - 2026-06-03

### Added

- Read the current editing status from the agent-status worker.

### Fixed

- Unified the heading border to the design-spec sumi (ink) color.

### Editor Core (markdown-editor / markdown-rich-editor)

- Extracted the framework-agnostic `diffEngine` / sanitize cluster into the new `@anytime-markdown/markdown-engine` package and made `sanitizeMarkdown` DOM-agnostic.
- Extracted shared editor theme CSS variable injector and Tiptap content-style composer; unified compare-mode styles with the normal editor.
- Deferred `onUpdate` serialization off the keystroke path and cached the diagram aggregate for the toolbar.
- Fixed the imageRow flex layout in compare view and the SWC class-field reset of the node-view renderer.

## [0.16.0] - 2026-05-31

### Editor Core (markdown-editor / markdown-rich-editor)

- Replaced the `@tiptap/*` npm dependencies with vendored Tiptap v3.20.0 sources under the `@anytime-markdown/markdown-*` namespace, removing the external Tiptap supply chain.
- Split the rich code-block cluster (diagrams, dark-mode PDF rendering) into the new `@anytime-markdown/markdown-rich-editor` package; `markdown-editor` exposes the shared API it consumes.
- Renamed the editor core package to `@anytime-markdown/markdown-editor` (the former `markdown-core` name now hosts the vendored Tiptap sources).

## [0.15.6] - 2026-05-27

### Editor Core (markdown-core)

- SonarCloud code quality improvements (type assertion removal, mechanical safe fixes).

## [0.15.5] - 2026-05-24

### Editor Core (markdown-core)

- Added i18n label keys for the landing footer mindmap viewer link

## [0.15.4] - 2026-05-21

### Changed

- Version bump synchronized with `markdown-core` 0.15.4 (no extension-specific source changes)

### Editor Core (markdown-core)

- Resolved SonarCloud findings (S7780/S6582/S6653/S7776/S3358 and others)
- `mcp-markdown`: resolved SonarCloud findings (S7772/S6594); added tests covering uncovered `sanitizeMarkdown` branches (branch 88→100%)

## [0.15.3] - 2026-05-20

### Security

- Fixed polynomial ReDoS in `claudeHookSetup` trailing-slash regex by replacing `/\/+$/` with an O(n) `charCodeAt` scan (CodeQL #818, `vscode-common`)
- Bumped `mermaid` to 11.15.0 to patch Gantt DoS and CSS/HTML injection CVEs

### Editor Core (markdown-core)

- Refactored `MarkdownEditorPage` editor-init effect — extracted `applyInitialFontSizeOnce` and `buildEditorPortalTarget` helpers (S3776)
- Security: bumped `mermaid` dependency (see above)

## [0.15.2] - 2026-05-17

### Changed

- Documentation references to AI Note now point to the new Anytime Agent extension

### Editor Core (markdown-core)

- `markdown-core` が `next/dynamic` から `React.lazy` へ移行し、Next.js ランタイム依存を排除

## [0.15.1] - 2026-05-16

### Editor Core (markdown-core)

- Table cell text now escapes `|` to `\|` so column pipes survive round-trips
- `SourceModeEditor` syncs textarea height to mirror so the textarea fills the editor
- Image URL serialization escapes backslashes to keep raw markdown round-trip safe
- Dropped redundant `spreadsheet-core` dependency
- Security: 4 webview message listeners now verify message origin before handling events

## [0.15.0] - 2026-05-15

### Changed

- **Breaking:** Default empty value of `anytimeMarkdown.claudeStatus.directory` changed from `.vscode` to `.anytime`. Existing setups must override the setting or manually relocate
- Default `.vscode` storage paths consolidated under `.anytime`
- Timeline `OutputChannel` name unified to `Anytime Markdown`

### Editor Core (markdown-core)

- `markdown-core` を自己完結 i18n に移行 (公開 API 経由でメッセージを export)
- 非ブラウザバンドルでの `navigator` アクセスと動的 import 解決の不整合を修正
- `mcp-markdown` の `server.tool()` 呼び出しをラップして MCP SDK の TS2589 深さエラーを抑止
- `updateSection` と `ssrfGuard` 周辺のテストカバレッジを強化

## [0.14.1] - 2026-05-06

### Changed

- Removed retired VS Marketplace badge from README

### Editor Core (markdown-core)

- Fixed admonition initial render glitch and trailing newline accumulation
- Security: fixed remote-property-injection and log-injection issues (CodeQL)
- Improved test coverage for `ssrfGuard`, `embedSeenStore`, `embedCache`

## [0.14.0] - 2026-05-04

### Added

- Anytime Markdown activity bar with Timeline view
- Timeline view and `compareWithCommit` command for git history browsing

### Changed

- Removed 5 unused commands

### Editor Core (markdown-core)

- Admonition serializer fallback for unknown node types
- Sonar fixes: Readonly props (S6759), type assertions (S4325), negated ternaries (S7735), Number globals (S7773), replaceAll (S7781), globalThis (S7764), stable keys (S6479)
- Cognitive complexity reduction via helper extraction across multiple components (S3776)

## [0.13.4] - 2026-05-02

### Editor Core (markdown-core)

- Fixed admonition newline serialization to be idempotent
- Updated i18n strings for press page content

## [0.13.3] - 2026-04-28

### Editor Core (markdown-core)

- Reworked embed excerpt and OGP/frontmatter parsing to avoid regex backtracking hotspots (`S5852`)
- Updated comment escaping and regex string literals for Sonar compliance (`S7780`)

## [0.13.2] - 2026-04-26

### Editor Core (markdown-core)

- Fixed backslash multiplication inside admonition blocks
- Removed dark/light mode toggle icon from ReadonlyToolbar

## [0.13.1] - 2026-04-25

### Editor Core (markdown-core)

- Refresh Anytime Trail LP benefit copy with visualization framing

## [0.13.0] - 2026-04-24

### Added

- Inject embed providers into the webview via extension messaging (`fetchOgp` / `fetchOembed` / `fetchRss` proxy)
- Inline OGP / SSRF helpers and `rssFetch` implementation to satisfy `rootDir` constraints
- Refresh extension icon and marketplace logo to `anytime-markdown-128`
- Refresh README with language links and AI gutter highlight section

### Editor Core (markdown-core)

- Add embed block system with URL classifier, SSRF guard, and provider interface
- Add embed node views for OGP card, YouTube, Figma, Spotify, Twitter, and Drawio
- Add `/embed` slash command and embed edit dialog
- Add embed update detection with badge UI (RSS discovery, OGP / RSS fingerprint, seen store)
- Support image-style width resize for embed card variant and persist width through markdown roundtrip
- Fix embed layout gaps by switching `imageRow` from grid to flex and restoring `block` display

## [0.12.0] - 2026-04-23

### Editor Core (markdown-core)

- Add `MarkdownMinimap` component with scroll-synced viewport indicator and click-to-jump
- Add `useMarkdownMinimap` hook for heading/diff marker position calculation
- Apply sumi-e light palette and violet warning colors
- Enable spreadsheet `showApply`/`showRange` in `TableNodeView`
- Extract spreadsheet functionality to `spreadsheet-core`/`spreadsheet-viewer` packages

## [0.11.4] - 2026-04-19

### Editor Core (markdown-core)

- Add i18n keys for Trail Viewer and Markdown Editor CTA link labels and descriptions

## [0.11.3] - 2026-04-18

### Added

- Add `anytimeMarkdown.storagePath` setting for intermediate file storage path

### Changed

- Migrate `ClaudeStatusWatcher` to `vscode-common` shared package
- Split `storagePath` into `database.storagePath` and `claudeStatus.directory`
- Remove Note treeview (moved to vscode-trail-extension)

### Editor Core (markdown-core)

- Collapse frontmatter by default when opening a file

## [0.11.2] - 2026-04-12

### Fixed

- Fix `.gitignore` pattern that inadvertently excluded `trail-core/src/c4/coverage/` source files from version control

## [0.11.0] - 2026-04-11

### Added

- Note panel multi-page support with `anytime-note-N` file naming
- Note file auto-update via FileSystemWatcher
- Auto-save after editor editing
- anytime-note skill: page number argument, summary mode, handover mode
- Note view skill display button
- Show frontmatter title in note page list
- Create new note page with cleared state

### Changed

- Note tree renamed: Agent Note → Note, Agent Memory → Memory

### Removed

- Memory panel moved to Anytime Trail extension

### Fixed

- Avoid corrupt cache when opening note files
- Restore skill auto-generation with path updated to `anytime-note-1.md`
- Fire Claude lock even when PreToolUse event is missed

### Editor Core (markdown-core)

- Reduce cognitive complexity in key editor components (SonarCloud S3776)

## [0.10.4] - 2026-04-09

### Editor Core (markdown-core)

- i18n translation key for Trail navigation label

## [0.10.3] - 2026-04-08

### Added

- Restore Agent Note view in sidebar

## [0.10.1] - 2026-04-05

### Editor Core (markdown-core)

- Replace app icon with hamburger menu in toolbar
- Fix side toolbar borders and alignment

## [0.10.0] - 2026-04-04

### Editor Core (markdown-core)

- PlantUML source (.puml) and Mermaid (.mmd) export
- Logo image path fix
- ESLint warnings resolved

## [0.9.3] - 2026-04-01

### Editor Core (markdown-core)

- Horizontal scroll for Mermaid diagrams on narrow screens
- Word-break setting in editor settings
- Fix outline panel close on heading click in readonly mode

## [0.9.2] - 2026-04-01

### Security

- Fix TOCTOU race conditions in file system operations using exclusive create flag
- Secure temporary file creation with restricted permissions (mode 0o600)
- Add postMessage origin verification for VS Code webview handlers
- Add path traversal prevention for network-to-file writes

### Editor Core (markdown-core)

- Add EditorModeContext for mode state management
- Progressive outline unfold and overlay panels on narrow viewports
- Refactor: extract editor DOM handlers, crop utilities, merge hooks
- Fix table cell height, heading centering, inline table cursor

## [0.9.1] - 2026-03-30

### Editor Core (markdown-core)
- Responsive toolbar for narrow screens (<=900px)
- Apply button and discard confirmation dialog for all block edit dialogs
- Spreadsheet: clipboard, range selection, column filter, and configurable grid size

## [0.9.0] - 2026-03-29

### Added
- Git treeview features extracted into new Anytime Git extension

### Changed
- VS Code extension page copy and icon order improvements
- Updated images and embed templates

### Editor Core (markdown-core)
- Spreadsheet mode: full-screen Canvas-based table editing with cell size settings, per-cell alignment, Undo/Redo, multi-selection, drag reorder, and context menu
- Table cell mode: keyboard navigation with clipboard handlers
- Math graph visualization with JSXGraph/Plotly
- Handwritten theme preset
- Physics engine for force layout

## [0.8.5] - 2026-03-28

### Added
- Save external/base64 pasted images to local workspace folder

### Editor Core (markdown-core)
- Fixed block node (image, etc.) copy & paste
- GIF recorder now uses data URL instead of blob URL
- Fixed side panel border display
- Renamed template files and removed unused assets

## [0.8.4] - 2026-03-28

### Added
- Claude Code editing notification: file edit detection → editor lock → unlock flow
- VS Code settings: `language`, `themeMode`, `themePreset`
- Toolbar controls moved to VS Code native editor title bar
- `mcp-cms` server registered in `.mcp.json`

### Changed
- Removed Claude editing status bar item, replaced with overlay approach
- Removed unused `claudeLock` message handler
- AI note button label shortened from "AI ノートを編集" to "ノート編集"
- Excluded jsxgraph and plotly from extension bundle (bundle size reduction)

### Fixed
- Claude edit notification lock/unlock reliability issues
- Claude Code hook array format correction
- Hook file path parsing via stdin jq
- Status file monitoring stabilized (fs.watch → fs.watchFile → setInterval polling)
- Fixed timestamp-based dedup blocking unlock detection
- Added active unlock polling after lock detected

### Editor Core (markdown-core)
- `showFrontmatter` prop for frontmatter visibility control
- Clear screen option in editor context menu
- Claude editing indicator: fixed overlay bar (no layout shift)
- Fixed MUI Menu Fragment children warning
- Security: Secure attribute on NEXT_LOCALE cookie, importDrawio sanitization fix

## [0.8.3] - 2026-03-27

### Added
- openCompareMode command for cross-extension diff integration with Anytime Git

### Changed
- Extracted Git treeview features (Repository, Changes, Graph, Timeline) into new Anytime Git extension

### Editor Core (markdown-core)
- Math Graph: Graph visualization for LaTeX math expressions (JSXGraph, Plotly.js)
- Handwritten theme preset (hand-drawn headings, admonitions, and diagrams)
- Default theme changed to Handwritten

## [0.8.2] - 2026-03-25

### Editor Core (markdown-core)
- Mermaid: Fixed stale SVG clearing on theme change
- Light mode color scheme and PDF export improvements

## [0.8.0] - 2026-03-25

### Changed
- Renamed `vscode-extension` package to `vscode-markdown-extension`

## [0.7.7] - 2026-03-23

### Added
- "Copy File Name" context menu item in treeview explorer
- Auto-reload enabled by default when opening files

### Fixed
- Treeview drag-and-drop now moves files instead of copying

## [0.7.6] - 2026-03-22

### Editor Core (markdown-core)
- Slash commands: auto-open block edit dialog, frontmatter/footnote improvements
- Tab/Shift+Tab blockquote nesting (max 6 levels)
- Admonition slash command label fixes

## [0.7.5] - 2026-03-22

### Changed
- Renamed "AI Note" to "Agent Note" (command names, messages, CLAUDE.md auto-append)

## [0.7.1] - 2026-03-22

### Editor Core (markdown-core)
- Block element alignment unified (text-align + inline-block)
- SonarQube 588 CODE_SMELL fixes

## [0.7.0] - 2026-03-21

### Editor Core (markdown-core)
- GapCursor (cursor display on left side of block elements)
- Screen capture + ImageCropTool trimming
- Source mode base64 image folding
- Auto-reload for external changes + change gutter highlight
- MarkdownViewer component
- Security: ReDoS/Cognitive Complexity fixes

## [0.6.5] - 2026-03-20

### Editor Core (markdown-core)
- Admonition style changed to GitHub-compliant
- Table selection Ctrl+C/X fix
- ReDoS vulnerability fixes

## [0.6.4] - 2026-03-20

### Added
- Toolbar icon changed to app camel logo
- VS Code API type stubs (`vscode.d.ts`) for improved type safety

### Changed
- Block move/duplicate shortcuts restricted to VS Code only (Web Chromium conflict avoidance)

### Editor Core (markdown-core)
- Paper size display (A3/A4/B4/B5, margin adjustment)
- Template insertion slash commands
- Scrollbar and inline code WCAG AA compliance

## [0.6.3] - 2026-03-20

### Editor Core (markdown-core)
- Template filename change, heading style change
- XSS/ReDoS security fixes

## [0.6.1] - 2026-03-20

### Editor Core (markdown-core)
- GIF recorder block (/gif slash command)
- Block element capture save (PNG/SVG/GIF)
- Block-level Ctrl+C/X, context menu support
- Slash commands: /h4, /h5, /image, /frontmatter

## [0.6.0] - 2026-03-19

### Added
- Clipboard image auto-save (Ctrl+V / D&D saves to images/ and inserts link)
- activationEvents optimization (onLanguage:markdown + onView)
- Workspace Trust support (untrustedWorkspaces: limited)
- Markdown link validation (file existence and anchor checks, Diagnostics API)
- Copy path, import files, external file D&D in treeview

### Fixed
- Source mode Ctrl+Z (Undo) not working in VS Code
- Pasted image not displaying in VS Code webview (base href dynamic setting)

### Security
- Webview message runtime type guard (TypeScript type assertion replaced with typeof check)

### Editor Core (markdown-core)
- Image annotation (SVG overlay + comments)
- Image crop and resize (preset buttons)
- Semantic comparison (heading-based LCS matching)
- Context menu, box drawing table auto-conversion, keyboard shortcuts

## [0.5.2] - 2026-03-17

### Editor Core (markdown-core)
- Fullscreen table comparison: cell-level diff highlight
- Panel header height and constants unified

## [0.5.1] - 2026-03-15

### Added
- Reload button in toolbar (VS Code extension only)
- VS Code extension i18n (package.nls.json / package.nls.ja.json, README.ja.md)

### Changed
- customEditors priority set to `option` (VS Code standard text editor as default)

### Fixed
- External change notification on Ctrl+S save (suppressed via onWillSaveTextDocument)

### Editor Core (markdown-core)
- Section number insert/delete
- Excel/Google Sheets table paste support
- Hard break auto-append
- Removed Details/Summary and inline math

## [0.5.0] - 2026-03-15

### Changed
- README.md translated to English

### Editor Core (markdown-core)
- Unified block edit dialog (all 7 block types)
- Live preview, zoom/pan, sample insertion panel
- 10 common components extracted, constants consolidated

## [0.4.0] - 2026-03-11

### Editor Core (markdown-core)
- Outline panel collapse/expand, section number auto-display
- EditorToolbar/MergeEditorPanel split refactoring
- Security: SSRF/ReDoS prevention

## [0.3.0] - 2026-03-10

### Editor Core (markdown-core)
- YAML frontmatter support (recognition, preservation, editing)
- Browser spell check setting

## [0.2.8] - 2026-03-09

### Editor Core (markdown-core)
- Fullscreen code comparison: line-level merge
- Readonly/review mode cursor and text selection enabled

## [0.2.4] - 2026-03-08

### Added
- Outline panel in activity bar (TreeView)
- Comment panel in activity bar (TreeView)

### Changed
- Status bar migrated to VS Code native (cursor position, char count, line count, line ending, encoding)
- Activity bar icon changed to Markdown-style M icon
- Removed Open Markdown Editor command
- Removed Compare with Git HEAD command

### Fixed
- VS Code Undo/Redo empty line disappearance
- Editor height calculation using DOM measured values (eliminated blank space when status bar hidden)

## [0.1.0] - 2026-03-06

### Added
- FileSystemWatcher for external change notification

### Fixed
- Source mode tab switch persistence in VS Code extension

### Editor Core (markdown-core)
- View mode (readonly browsing)
- Line number navigation (#L)

## [0.0.11] - 2026-03-04

### Editor Core (markdown-core)
- Inline comments, callouts, footnotes, section numbering extensions
- Code block syntax highlighting (lowlight)
- Slash command block insertion

## [0.0.9] - 2026-03-03

### Editor Core (markdown-core)
- KaTeX math rendering (inline and block)
- TOC auto-generation, encoding/line ending conversion

## [0.0.7] - 2026-03-01

### Editor Core (markdown-core)
- Slash command menu, PDF export
- Mermaid/PlantUML resize handles, code block copy button

## [0.0.3] - 2026-02-27

### Fixed
- Added repository field to vscode-markdown-extension package.json (vsce warning fix)

## [0.0.2] - 2026-02-26

### Added
- VS Code color theme synced with editor dark/light mode

### Changed
- Help and version info menu hidden in VS Code extension

### Fixed
- Source mode line numbers clipped

## [0.0.1] - 2026-02-26

### Added
- VS Code Custom Editor for *.md / *.markdown files
- Compare with Markdown Editor: load external file into right panel from explorer context menu
- Ctrl+S in compare mode saves right panel content to original file
- VS Code settings integration: fontSize, lineHeight, editorMaxWidth

### Editor Core (markdown-core)
- WYSIWYG Markdown editor (Tiptap-based)
- Source mode toggle, compare (merge) mode
- Text formatting, headings, lists, block elements, tables, images
- Mermaid / PlantUML diagrams
- Search and replace, outline panel, template insertion
- Bubble menu, status bar, keyboard shortcuts
