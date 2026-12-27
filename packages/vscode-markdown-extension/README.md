# Anytime Markdown Editor

![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=anytime-trial_anytime-markdown)[![Bugs](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=bugs)](https://sonarcloud.io/summary/new_code?id=anytime-trial_anytime-markdown)[![Code Smells](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=code_smells)](https://sonarcloud.io/summary/new_code?id=anytime-trial_anytime-markdown)[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=coverage)](https://sonarcloud.io/summary/new_code?id=anytime-trial_anytime-markdown)[![Duplicated Lines (%)](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=duplicated_lines_density)](https://sonarcloud.io/summary/new_code?id=anytime-trial_anytime-markdown)

[日本語](https://github.com/anytime-trial/anytime-markdown/blob/master/packages/vscode-markdown-extension/README.ja.md) | [English](https://github.com/anytime-trial/anytime-markdown/blob/master/packages/vscode-markdown-extension/README.md)

**Rich preview of AI-generated Markdown while you code — all inside VS Code.**

AI assistants write specs, designs, and notes in Markdown, but reviewing plain text is hard to read and switching between tools breaks your flow.

Anytime Markdown gives you a WYSIWYG editor with rich rendering, plus **collaborative editing with AI** to prevent file conflicts.


**[Try the Online Editor](https://www.anytime-trial.com/markdown)**

![Anytime Markdown Editor screen](images/markdown-editor-screen.png)


## 1. What You Can Do

- **Rich Markdown editing** — render tables, Mermaid, PlantUML, and KaTeX inline
- **Auto-lock while AI is editing** — prevent conflicts when Claude Code is writing to a file
- **AI change highlight in gutter** — visually mark edited blocks in the gutter when Claude Code modifies the file
- **Switch between 3 modes with one click** — WYSIWYG, Source, Review
- **Folder indexes and Note Graph** — keep an index page for each folder of your documentation repository and visualize how documents connect to each other
- **History and commit comparison** — compare past commit content against the current version from the Timeline view

Syntax guides, each with worked examples you can paste straight into the editor:

- [Mermaid](https://www.anytime-trial.com/en/markdown/mermaid) — flowcharts and sequence diagrams
- [PlantUML](https://www.anytime-trial.com/en/markdown/plantuml) — class and deployment diagrams
- [KaTeX](https://www.anytime-trial.com/en/markdown/katex) — LaTeX math notation
- [Diff and merge](https://www.anytime-trial.com/en/markdown/diff) — compare two revisions side by side
- [Tables](https://www.anytime-trial.com/en/markdown/table) — build tables without counting pipes


## 2. Getting Started

Right-click a `.md` / `.markdown` file and choose **"Open with Anytime Markdown"** to open it in the editor.

When a Markdown file is open in the text editor, you can also use the **Open with Anytime Markdown** button in the editor title bar. To make Anytime Markdown the default, run **Anytime Markdown: Set as Default Editor for Markdown** from the Command Palette.

Available from both the Explorer context menu and the editor title bar context menu.


## 3. Auto-Lock While AI Is Editing (Claude Code Collaborative Editing)

While Claude Code is editing a file, the editor becomes read-only to prevent conflicts.\
When editing finishes, the lock is released and the content is updated automatically.

- **[Anytime Agent](https://marketplace.visualstudio.com/items?itemName=anytime-trial.anytime-agent) required** — the Agent extension registers the Claude Code hooks; this extension reads the status to control locking
- **Handles rapid edits** — lock is released 3 seconds after the last edit
- **Crash safe** — auto-unlocks after 30 seconds if Claude Code stops responding


## 4. AI Change Highlight Review

When Claude Code edits a file and the editor auto-reloads, changed and added blocks are marked in the gutter on the left side of the editor.\
See at a glance what was rewritten, then press `Escape` to clear the markers.

- **Added / changed blocks** — change marker shown in gutter
- **Deleted sections** — deletion indicator shown at the position of removal
- **Only active when auto-reload is enabled**


## 5. Editor Modes

| Mode | What it does |
| --- | --- |
| **WYSIWYG** | Visual editing with formatting, diagrams, and tables |
| **Source** | Edit raw Markdown directly |
| **Review** | Read-only. Great for reviewing AI output |

Switch with the mode menu in the toolbar.


## 6. Folder Indexes and Note Graph

Set `anytimeMarkdown.docsRoot` to the root of your documentation repository to use the following features.

- **Folder indexes** — generates an `index.<lang>.md` for each folder under `spec`, `tech`, `proposal`, `review`, and `report`, listing its documents and their summaries. They are updated on startup and every 30 minutes. To update them manually, run `Anytime Markdown: Regenerate Doc Folder Indexes (index.<lang>.md)` from the Command Palette
- **Note Graph** — builds a relationship graph between documents from the frontmatter `related`, `tags`, and `c4Scope` fields plus `.md` links in the body, shown in the side toolbar. Follow related documents to move between specs
- If `docsRoot` is empty, folder indexes are not generated and the Note Graph falls back to the git repository that the current document belongs to


## 7. History and Commit Comparison

Opening a Markdown file shows its commit history in the **Timeline** view of the **Anytime Markdown** sidebar.\
Click a commit to compare its content with the current content.

Right-click a Markdown file in the Explorer or its editor tab and choose **Compare with Anytime Markdown** to compare the selected file with the currently open Anytime Markdown tab.


## 8. Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Ctrl+Shift+V` / `Cmd+Shift+V` | Paste as Markdown |


## 9. Bundled Skills

On activation, the extension installs Claude Code skills into the workspace's `.claude/skills/`.\
To reinstall them, run `Anytime Markdown: Reinstall Markdown Skills (.claude/skills)` from the Command Palette.

| Skill | Purpose |
| --- | --- |
| `anytime-markdown-output` | Output conventions for syntax, frontmatter, and formatting, plus post-output verification (semantic judgments that can't be auto-formatted; absorbs the former `anytime-markdown-check`). Also covers Mermaid diagram conventions (absorbs the former `anytime-mermaid`) and low-token search, reading and partial editing with `mcp-markdown` (absorbs the former `anytime-markdown-usage`) |


## 10. Settings

| Setting | Default | Description |
| --- | --- | --- |
| `anytimeMarkdown.fontSize` | `0` | Font size (px). 0 uses the editor default (17px). |
| `anytimeMarkdown.formatOnOpen` | `false` | Format Markdown when it is opened. Opening a file never writes to it. When enabled, formatting of the whole document is saved with your next edit. When disabled, only the parts you edit are saved and the rest keeps its original notation. |
| `anytimeMarkdown.claudeIntegration.autoSetup` | `true` | Automatically configure `.mcp.json` for Claude Code and install skills in `.claude/skills/` when opening a trusted workspace. The commands remain available when this setting is disabled. |
| `anytimeMarkdown.measure` | `standard` | Body text column width (line length) (focus / standard / wide / full) |
| `anytimeMarkdown.language` | `auto` | Editor UI language (auto / en / ja) |
| `anytimeMarkdown.themeMode` | `auto` | Color mode (auto / light / dark) |
| `anytimeMarkdown.themePreset` | `handwritten` | Theme style (handwritten / professional) |
| `anytimeMarkdown.docsRoot` | `""` | Root of the documentation repository (absolute path). Used for folder indexes and the Note Graph panel (empty = no folder indexes, and the Note Graph falls back to the git repository) |


## 11. License

MIT
