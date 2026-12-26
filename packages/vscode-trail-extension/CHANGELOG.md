# Change Log

All notable changes to the "Anytime Trail" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Removed

- Removed the runtime trace feature: the "Run with Trace" command, the CodeLens shown on tests and `package.json` scripts, the Trace tab in Trail Viewer, and the notification shown when a trace file is saved. Saved trace files (`<TRAIL_HOME>/trace/*.json`) are left in place.
- Removed "Show Sequence" from the C4 diagram context menu, because the Trace tab it opened no longer exists.

## [2.3.0] - 2026-12-26

### Security

- Files opened from the trace and C4 viewers are now limited to the workspace folders and the design document folder (`docsPath`). Links inside them that point elsewhere are not opened either.
- "Run with Trace" could let the shell interpret special characters in file names or `package.json` script names. It now runs as a VS Code task instead of sending a command string, and refuses paths that contain quotes, control characters, or `${`. "Run with Trace" is no longer shown for scripts whose names contain characters other than letters, digits, `_`, `:`, `.` and `-`.

### Changed

- Bundled skill `anytime-dev-retro`: improvement proposals are now filed as GitHub issues (label `retro`) instead of tickets. The skill never adds the `agent` label, so a human decides whether to start the work.
- Bundled skill `anytime-dev-retro`: the delegation rate no longer counts documentation-only skips (exclusion ID `E6`) in its denominator. Their count is reported as `declinedDocOnly`.
- Bundled skill `anytime-dev-retro`: snapshots and the health report are now written to the task folder (`records/tasks/TASK-<date>-dev-retro/`) instead of `report/`. The first run after updating cannot show a comparison with the previous run.

### Fixed

- "Run with Trace" did not work in PowerShell or Command Prompt, and could run a different test for paths containing characters such as `[id]`. Output now appears in the task panel instead of the "Anytime Trace" terminal. The command is run from a line in a test file or a `package.json` script, so it is hidden from the Command Palette.
- With several folders open, "Run with Trace" always ran in the first folder. It now runs in the folder that contains the target file.
- Rolling back to the same safe point a second time failed. If the recovery branch has moved on or is in use by another worktree, a branch with a different name is created.
- In a window with no folder open, the extension created a database in an unrelated location or failed partway through activation. It now asks you to open a folder.
- An unresponsive trail-daemon process could remain after VS Code was closed.
- When C4 analysis is not possible (for example, while connected to an external daemon), the reason is shown before the viewer opens.

### Removed

- Removed the Task Completion Rate (TCR) metric. It was calculated from tickets under `.tickets/`, which are no longer used.

## [2.2.0] - 2026-12-22

### Changed

- Bundled skill `anytime-dev-retro`: references to documents, scripts and paths that exist only in the developer's environment were removed, so the skill applies to any project. The ticket `workspace` is now taken from the settings or the folder name instead of a fixed name.

### Removed

- The Kill Switch commands (`Anytime Trail: Kill Switch` / `Release Kill Switch`) were removed. Use `Anytime Agent: Kill Switch` / `Release Kill Switch` in the Anytime Agent extension instead. The blocking hook comes from the Agent extension, so with only the Trail extension installed, engaging the Kill Switch did not block anything.
- The emergency panel in Trail Viewer (the Kill Switch status in the bottom right corner, with the lists of emergency events and safe points) was removed. Rolling back is still available with `Anytime Trail: Rollback to Safe Point`.
- Session debriefs, safe points and post-hoc corrections are no longer recorded automatically. The Claude Code hooks `flight-review.sh`, `safe-point.sh` and `user-feedback.sh` are removed from `~/.claude/settings.json` and `~/.claude/scripts/` on the next activation. Existing records are kept and can still be viewed. Safe points can be recorded by hand with `Anytime Trail: Record Safe Point`.
- Loop detections and Kill Switch operations from the Anytime Agent extension are no longer imported into Trail.
- Bundled skill `anytime-dev-retro`: the metrics computed from the automatic debriefs (`flightRecord.reviews30d`, `staleDays`) were removed.
- The token budget notifications were removed, together with the `anytimeTrail.budget.*` settings. The former Anytime Agent settings `anytimeAgent.budget.*` are no longer read either. The Claude Code Stop hook `token-budget.sh` is removed from `~/.claude/settings.json` and `~/.claude/scripts/` on the next activation.
- "Export to Agent Note" was removed from the context menu of the C4 diagram. Notes you already created are kept.
- The bundled skill `anytime-trail-review` was removed. `.claude/skills/anytime-trail-review/` is deleted on activation. Record how you handled review findings in the task `log.md`; the format is in `anytime-dev-cycle` of the Anytime Agent extension. Findings in reviews written in the established format are still imported.
- **Breaking:** Manual editing of the C4 diagram (adding and editing elements, relationships and groups) was removed. The diagram is now built only from code analysis. **Data you entered by hand is deleted from `activity.db` the first time the new version starts, and cannot be restored.** Copy `activity.db` before updating if you need it.
- The record of verification commands (verification ledger) and its display in the instruction list were removed. Existing records are also deleted from `activity.db` the first time the new version starts.
- The history of memory searches and the list of agent queries were removed. Stored history is also deleted from `caravan-book.db`. Search itself is unchanged.
- Design documents (specs) are no longer imported.
- The viewer actions for correcting debriefs by hand and for resolving drift were removed. Write them in the task `log.md` and they are imported.
- `list_groups`, `get_verification_status` and the recording tools `record_instruction`, `record_doctrine_judgment`, `record_human_decision`, `record_delegated_approval`, `resolve_underspecified_points`, `resolve_drift`, `link_review_to_commit` were removed from the bundled MCP server. Write instructions, judgments, drift resolutions and responses to reviews in `log.md`, and use `evaluate_doctrine_gate`, which records nothing, to check whether a decision can be delegated.

### Fixed

- Blocks in the judgment log (`log.md`) headed `承認記録` or `レビュー記録` are now imported. Previously only blocks headed `判断ログ` were read and the others were skipped.
- The severity (`重大度`) written in review documents is now imported. Previously it was ignored and guessed from the words in the text, so `error` and `warn` findings could be stored as `info`.
- When a worktree is open, judgment logs (`log.md`) are now imported from the location of the main repository. Previously, the worktree itself was searched if `docsRoot` was relative or not set.

### Added

- Judgments, instructions, drift resolutions and responses to reviews are now imported from the task `log.md`. With Anytime Agent 2.2.0 or later installed as well, a Claude Code Stop hook reminds you once if you forget to write them.

## [2.1.1] - 2026-12-21

### Changed

- Bundled skill `anytime-dev-retro`: the metrics read from the document search database (`docCore`) were removed, because Anytime Markdown no longer provides document search.

### Security

- JavaScript written in the frontmatter of a review or spec document (`---js`) is no longer executed during import.
- Requests that change data or start analysis are now rejected when they come from an external web page. Previously any page open in your browser could start an analysis or pause the scheduled import.
- The extension no longer starts in a workspace you have not trusted. Previously, opening an untrusted folder in Restricted Mode still wrote files to it, ran Git, and started the Trail server using settings from that folder. Trust the workspace to use Anytime Trail.
- The Claude Code hook that finds the Trail server now runs Git by its absolute path. Previously it ran `git` by name, so on Windows a `git.exe` in the current folder could run instead.

### Fixed

- The daily token limit is now measured the same way whether or not the day's sessions have been imported. Before an import, it used to add up the context size of each session, including cache, instead of the input and output tokens of the day, so warnings could appear at the wrong time. Codex sessions still count only after they are imported.
- The `anytimeTrail.analyzeAll.enabled` setting now takes effect whenever the window is reloaded, not only on first start. Previously it was used only when `lep.json` was first created, so turning it off later did not stop imports, and turning it on later did nothing. If you left the setting off and relied on `stage` in `lep.json`, imports now stop until you turn the setting on; a notification offers to do so. An external daemon still follows `stage` only.
- The Trail daemon no longer stops when the viewer port is already in use. It moves on to the next port, so a second VS Code window works.
- A malformed URL, a broken JSON body or an invalid WebSocket frame no longer stops the Trail daemon. The server answers with an error instead.
- If the Trail daemon stops unexpectedly, it is now restarted automatically, up to three times in a row. If it keeps stopping, a notification offers to reload the window.
- Updating `~/.claude/settings.json` on activation no longer deletes hooks you added yourself. This affected hooks in the same entry as one of this extension's hooks, commands that chain your own steps onto one of its scripts, and hooks with a similar name such as `my-safe-point.sh`. A chained command is kept and this extension's own hook is registered as well, so the script can run twice.
- Rollback to Safe Point said that the working tree would not be modified, but it switched the branch and files. The behavior is unchanged; the confirmation now states what switches and that uncommitted changes are kept.
- With several windows open, Kill Switch, safe-point and debrief records could be written to another window's database. The MCP server now also connects to the server that has the target workspace open.
- Closing a window while records were being sent no longer loses unsent safe points, debriefs and detection events.
- With several windows open, token consumption notices and post-hoc correction records sent by the Claude Code hooks could reach another window. When the open folder is a git repository, corrections made while the Trail server is stopped are now kept and recorded on the next connection.
- Safe points and debriefs could go unrecorded when Claude Code ran in a separate git repository or submodule inside the open folder.

### Trail Core (trail-activity / trail-db / trail-server)

- Tokens and cost of one response are counted once, instead of once per line of the response.
- The daily token total uses the same definition for the database and for JSONL that has not been imported yet.

## [2.1.0] - 2026-12-19

### Added

- On activation, the extension registers its own four Claude Code hooks (`token-budget.sh`, `safe-point.sh`, `flight-review.sh`, `user-feedback.sh`) in `~/.claude/settings.json`. Token consumption, safe points and debriefs are now recorded without the Anytime Agent extension. With both extensions installed, each hook is still registered only once.
- Token budget settings `anytimeTrail.budget.dailyLimitTokens`, `sessionLimitTokens` and `alertThresholdPct`. Items left unset keep using the former `anytimeAgent.budget.*` values.

## [2.0.0] - 2026-12-19

### Removed

- Dropped every feature that depended on a local LLM (ollama): conversation ingestion, spec summaries and claim extraction, category inference and re-extraction for review findings, embeddings and vector search, and the viewer's Chat tab.
- Dropped the detection of contradictions between specs, conversations and code. The `detect_drift` types `spec_vs_code`, `conv_vs_code`, `conv_vs_spec`, `three_way` and `spec_clarification_recurring` are no longer recorded.
- `llm`, `throttle`, `memory.rag` and `memory.conversation` in `lep.json` are no longer used. Leaving them in place only logs a warning.

### Added

- `caravan purge-llm-generated` counts the data left by the removed ingestion and deletes it only with `--apply`, after taking a backup. It is part of the `trail-server` CLI and is not bundled with the extension.

### Changed

- `search_caravan_book` is now keyword search only. Paraphrases do not match.
- Review finding categories are read from the `**カテゴリ:**` line in the text.

### Fixed

- Rebuilding the full-text index dropped the split words of identifiers.

## [1.10.0] - 2026-12-02

### Security

- Updated the bundled `ws` from 8.21.0 to 8.23.1 (memory exhaustion via unbounded automatic pong responses, GHSA-37g9-w4hg-h9qr).

### Trail Core (trail-activity / trail-server / trail-viewer)

- MCP (mcp-trail): each item returned from reviews and the knowledge base now carries a trust class. Eight query tools take a shared `exclude_trust` argument to drop untrusted classes. The `source_type` argument of `search_caravan_book` was removed.
- MCP (mcp-trail): judgment records now keep the gate inputs, the model, the versions of cited documents, and the human's reason and premises. `get_acceptance_review` gathers verification results and doctrine, and can target a commit or a branch.
- MCP (mcp-trail): `resolve_drift` records whether a drift was corrected or is an intentional deviation (caravan-book.db migration 039). `get_code_dependencies` gains a compact format, and `get_cochange_partners` ranks only the pairs that include the focus file.
- MCP (mcp-trail): all 47 tools carry annotations such as read-only and destructive. On HTTP 429 the tools report whether to retry and how long to wait, and the error for a server that is not running names an alternative.
- MCP (mcp-trail): `detect_drift`, `explain_drift`, `list_recurring_bugs`, `resolve_drift` and `link_review_to_commit` no longer turn database failures into empty results or `false`; they raise an error, and partial failures are reported through `incomplete`. `resolve_drift`, `link_review_to_commit` and `record_human_decision` return the ID of the record.
- MCP (mcp-trail): `list_recurring_bugs` requires a filter and caps the list with `limit` (default 20). The `package` argument of `get_review_history` was accepted but not applied.
- MCP (mcp-trail): `link_review_to_commit` never created the edge linking the review to the commit.
- `list_caravan_communities` is now read-only. Community summaries are reassociated by the knowledge-graph layout and by summary upserts.
- After updating, recompute the knowledge-graph layout once with `force` so that summaries still attached to old community names are reassociated.

## [1.9.0] - 2026-11-30

### Fixed

- "Restore KB snapshot" and the startup backup now go through SQLite's online backup API. Restoring no longer corrupts activity.db while the daemon or another window has it open. On a database of about 4 GB, the extension and the daemon may pause for tens of seconds during a restore.
- caravan-book.db is now backed up through SQLite. Reading the file directly released SQLite locks held by the same process and could corrupt the database.
- Persistent write failures to caravan-book.db went unnoticed. Failures are now written to stderr with a timestamp (repeats of the same error are collapsed).

### Trail Core (trail-activity / trail-server / trail-viewer)

- MCP (mcp-trail): responses of the main query tools now carry `meta` (`asOf` / `incomplete`) describing data freshness and completeness, plus the count cut off by a limit and a `source` for each item.
- MCP (mcp-trail): no longer writes to a guessed repo name. Write tools require an explicit `repoName` or `TRAIL_REPO_NAME`. Graph tools no longer fail when `repoName` is omitted.
- MCP (mcp-trail): read failures are no longer returned as empty results; they raise an error or are reported through `incomplete`.
- MCP (mcp-trail): `review_id` in `get_review_history` held a finding ID instead of the review ID.
- The code graph now includes test files and dependency edges from tests; derived results such as clustering and importance exclude them.
- Files with Windows-style paths were not mapped to C4 elements.

## [1.8.5] - 2026-10-25

### Changed

- The bundled skills `anytime-dev-retro` and `anytime-reverse-codegraph` are now manual-only (`disable-model-invocation: true`). Their descriptions no longer load into Claude Code's startup context; run them as `/anytime-dev-retro` or `/anytime-reverse-codegraph`.

## [1.8.4] - 2026-10-25

### Security

- Updated the bundled `dompurify` to 3.4.17 (`SAFE_FOR_TEMPLATES` bypass) and `zod` to 4.6.7 (from 3.25.76 in the extension host and 4.3.6 in `mcp-trail` / `trail-caravan-book`) (memory exhaustion when validating oversized constrained collections).

## [1.8.3] - 2026-10-11

### Security

- Updated the bundled `@modelcontextprotocol/sdk` to 1.32.1 to address an OAuth client issue where credentials could be sent to an authorization server chosen by the MCP server.

## [1.8.2] - 2026-10-03

### Fixed

- Supabase sync: `trail_releases` is deleted in pages, so the sync no longer stops on a statement timeout.
- Supabase sync: the release code graph is synced as a diff instead of resending the whole graph (about 1.8 GB) on every run, which used to fail.
- Supabase sync: a remote error without a `message` no longer throws a TypeError while being summarised, which stopped the retry.

### Trail Core (trail-db / trail-server / trail-caravan-book / mcp-trail)

- Internal refactors for SonarCloud findings (no behaviour change): long functions are split, and regexes flagged for super-linear backtracking are rewritten with identical matches.

## [1.8.1] - 2026-09-30

### Trail Core (trail-activity)

- Sonnet 5.5 sessions are costed at the Sonnet 5 rate ($2 / $10 per MTok).

## [1.8.0] - 2026-09-29

### Added

- The bundled `anytime-dev-retro` skill (manifest 31 → 32) measures the effect of model × effort choices in its cost analysis: adoption rate per model and effort level (`delegation.effectiveness.byModelEffort`, abstentions excluded from the denominator), measured output tokens per adopted delegation including retried attempts (`cpat`), the per-model cost tail over the last 30 days (`tail.byModel`, one fragment per model × session, so its unit differs from the session totals in `topSessions`), and the median / p90 / top-10 % share / maximum of session costs (new pure module `costTail.cjs`). Effort is read only from a `— effort=<level>` suffix at the end of a delegation result line, so `effort=` inside the reasoning text is ignored. SKILL.md gains the effort sweep procedure and the promotion thresholds. Existing output keys are unchanged.

### Changed

- Bundled skill `anytime-trail-review` (manifest 8 → 9): the statement that subagents read neither CLAUDE.md nor skills was corrected to match measured behaviour (CLAUDE.md and rules are inherited, skill bodies and conversation context are not).

### Fixed

- The bundled `anytime-dev-retro` skill (manifest 32 → 33) no longer raises a false alarm in workspaces that do not use tickets. SKILL.md stated `/Shared/anytime-ticket` as the default of `anytimeAgent.tickets.directory` while the actual default is empty, so a retrospective there recorded proposals as `unfiled` and put securing a filing route at the top of the next actions. The ticket decision now lives in one place (§4.1): it resolves from the main workspace root when run inside a worktree, uses `tickets.directory` whenever it has a value even if `anytime-loop-start` is not deployed, and otherwise skips filing and the stall check with a single "out of scope" line that names the path it checked. Such proposals carry `ticketStatus: "not-used"`; `unfiled` is limited to a filing attempt that failed.

### Trail Core (trail-db / trail-server)

- Codex sessions are ingested from every workspace. Only Codex rollouts were filtered by a git-root prefix, so sessions run in other workspaces never reached Trail while Claude Code sessions from the same machine did. The filter was removed from both ingestion paths (the LEP `JsonlIngester` and the legacy `TrailDatabase` path used by refresh and analyze-all).
- The repository of a Codex session is derived from the `cwd` recorded in the rollout's `session_meta`, using the same rule as Claude Code sessions (walk up to the git root and fold `.worktrees/<name>` into its parent). Windows paths with a drive letter or UNC prefix are normalised. A rollout whose `cwd` cannot be read is assigned `codex-unknown` instead of the primary repository, so conversations from other projects are not counted as this repository's; the number of such sessions is logged.
- Existing Codex rows are reclassified once by the in-app migration `backfillCodexRepoNameFromCwd_v3` when the database is opened. Rows whose rollout file cannot be read are kept as they are. `scripts/migrate-codex-repo-name.mts` applies the same migration manually (with `--dry-run`, a backup before writing, and the same idempotency key).
- Reading `session_meta` is limited to the first 1 MiB of a rollout and handles short reads, instead of reading whole files.

## [1.7.0] - 2026-09-28

### Trail Core (trail-activity / mcp-trail / trail-viewer)

- mcp-trail: doctrine judgments (`record_doctrine_judgment`) are linked to the Flight Record instruction. `caravan_doctrine_judgments` gains instruction_id / tool_name / action_scope (existing databases are migrated by additive ALTER), and the coverage gate escalates sessions that never declared an instruction with `instruction_unknown`. `record_delegated_approval` rejects judgments without an instruction_id.
- mcp-trail: `list_instruction_judgments` lists the judgments belonging to one instruction. It opens the database read-only and reports missing tables or columns in sourceErrors instead of failing.
- mcp-trail: `record_plan_snapshot` / `verify_plan_snapshot` record and verify a plan fingerprint. At the start of work the sha256 of each heading section of the plan file is stored in `caravan_plan_snapshots`; verification before resuming returns the sections a human changed as changed / removed / added.
- trail-viewer: loading state is synchronised through data-state / aria-busy and loading indicators carry role=status. The non-modal information panels in c4Viewer changed from role=dialog to region and the loading overlay to status. The caravan body and the session prompt Markdown preview carry the trust-boundary attribute `data-untrusted-content`.

## [1.6.0] - 2026-09-26

### Added

- The bundled `anytime-dev-retro` skill measures MCP server usage loss (`mcpHealth`): calls per server over the last and previous 30 days, servers silent despite editing turns, and servers that vanished. It also reports when Flight Record was last written and treats review metrics as unmeasurable when that is more than 7 days ago.

### Fixed

- The stop-hook and emergency spool drains now drain every monitored git root (the configured workspace path, workspace folders and `lep.json` git roots, de-duplicated by git common dir). Previously a workspace path pointing at a missing directory made the drain return 0 silently, leaving hook spool lines unconsumed and Flight Record entries missing. Paths that cannot be resolved are warned about once.

### Trail Core (trail-db)

- Supabase sync retries PostgREST connection errors (`PGRST0xx`, e.g. PGRST002) instead of treating them as permanent, and full-clear deletes no longer ignore errors before upserting.

## [1.5.4] - 2026-09-23

### Changed

- In the bundled `anytime-dev-retro` skill, the doctrine extraction steps no longer claim that subagents do not inherit CLAUDE.md, matching measured behaviour.

### Trail Core (trail-activity)

- LLM costs are calculated at per-generation rates (Opus 5.5 / Fable 5.1 / Sonnet 5), including model IDs with a suffix.

## [1.5.3] - 2026-09-13

### Trail Core (trail-activity / trail-server / trail-caravan-book / trail-db / mcp-trail / agent-core / code-analysis)

- Super-linear regex backtracking (Sonar S8786) was removed from the ingest and analysis paths: debrief fence extraction, commit body and fix-commit parsing, review finding helpers, target path normalisation, identifier tokenisation, decision comment scanning, the docs API handler, the spec doc index, git command output parsing and the metrics threshold loader.
- The handoff secret redactor folds its separator and trailing whitespace into one optional group and pins the value side of `KEY=value` with `\S`; the set of strings it redacts is unchanged.
- `minIso` / `maxIso` no longer reduce without an initial value.
- The Python import resolver converts dotted module paths with `replaceAll` instead of a global-regex `replace`.

## [1.5.2] - 2026-09-01

### Trail Core (trail-activity / trail-server / code-analysis)

- C4 view of non-monorepo repositories no longer shifts by one level: a system (C1) is always produced, and top-level directories become containers (C2) with their contents as components (C3).
- Mixed TypeScript + Python repositories whose `tsconfig.json` sits in a subdirectory are now analyzed correctly: the TypeScript graph is rebased onto the repository root so it matches file analysis and the code graph, and the Python graph is merged into it instead of being dropped. Python absolute imports are resolved per marker root (`pyproject.toml` / `setup.py` / `setup.cfg`), so repositories with several Python project roots no longer lose every absolute import.

### Changed

- No extension-specific changes; released to ship the Trail Core fixes above.

## [1.5.1] - 2026-08-25

### Fixed

- MCP registration command: `.mcp.json` entries are now reconciled (freshness-checked re-registration) instead of being registered only when absent, so a stale entry left by an older extension version is refreshed.
- MCP registration command: reconciliation updates only the fields it owns instead of replacing the whole entry, so user-added fields (e.g. `cwd`) on an existing entry survive.

### Trail Core (trail-activity / trail-server / trail-viewer)

- No changes.

## [1.5.0] - 2026-08-22

### Changed

- Bundled skills: `anytime-dev-retro` now points its report-verification step at `anytime-markdown-output` §10 (post-output verification) shipped by the markdown extension, following the merge of the former `anytime-markdown-check`. **Release this together with the markdown extension** — releasing the markdown extension alone deletes the deployed `anytime-markdown-check`, leaving this extension's un-updated skill pointing at a skill that no longer exists.
- Bundled skills: merged `anytime-reverse-doctrine` into the doctrine-extraction mode of `anytime-dev-retro` (both are retrospective flows that feed improvements/norms back from actuals and history; the procedure now lives in `references/reverse-doctrine.ja.md` and the templates in `templates/doctrine/`). The old dir is removed on activation via `oldNames`.
- Bundled skills: `anytime-reverse-spec` moved to the markdown extension and is no longer bundled here (distribution change accompanying the merge of the agent extension's `anytime-ux-archeologist` as its exterior-reverse mode). Deployed copies are overwritten with the merged v6 on the markdown extension's first activation when it is installed in the same workspace; in trail-only environments the old copy remains as-is — it is deliberately not registered in this extension's `oldNames`, because that cleanup would also delete the merged version the markdown extension deploys on every activation.

### Fixed

- Bundled skill `anytime-dev-retro`: `grounding.cjs` returned null / empty for metrics it could not measure without recording a reason, so the report read as "zero delegations" and "zero gaps" where it should have read "not measured". Every path that falls back to null / empty now carries a reason in `errors`, docsRoot resolution falls back to `<cwd>/docs` instead of depending on `lep.json`, and both `plan` and `plans` directories are searched.

### Trail Core (trail-caravan-book / trail-server / trail-viewer)

- Review ingest no longer requires a chat model. Parsing, upsert and `addresses` linking are deterministic, but the analyzer declared chat and embedding as hard requirements, so the whole scope was skipped in workspaces without Ollama and no review was ever recorded. LLM use is now limited to category inference, which is held as `pending_llm` (migration 036) and filled in by a later run instead of being frozen as `other`.

- Pipeline skips are now recorded. An LLM pre-flight skip left no row in `caravan_pipeline_runs`, making "never ran" indistinguishable from "ran and found nothing". Migration 035 adds a `skipped` status and the reason code is stored at the head of `error_detail`.

- Daily aggregation reported `skipped` runs as `running`, because the status rank folding was not updated when the status set was widened. Ranks were reassigned and the server and viewer aggregations were aligned together, so `worstStatus` cannot disagree between them.

- Deferred category inference no longer starves. Rows are selected by attempt count then `recorded_at` and dropped from the pool after 3 attempts (`category_refine_attempts`, migration 036); previously a permanently failing head of 100 rows blocked everything behind it.

- A missing review directory is no longer reported as `success`.

## [1.4.1] - 2026-08-20

### Fixed

- MCP (mcp-trail): every database-backed tool failed in the published VSIX with `Cannot read properties of undefined (reading 'indexOf')`. `webpack --mode production` also minifies the vendored CJS that `copy-webpack-plugin` emits, and minification drops the side-effect-free `dummy.stack` reference that `bindings` relies on to resolve the native binary path. The copy patterns now declare `info: { minimized: true }`, so the vendored files ship byte-identical to their sources.
- MCP (mcp-trail): database opens now pass the bundled `.node` file explicitly through `nativeBinding`, so the `bindings` resolution path is never taken. This matches how `trail-db`, `trail-caravan-book` and `database-core` already open their databases.
- MCP (mcp-trail): `list_open_instructions` no longer reports the caravan-book to activity fallback as two unrelated errors. Both databases share the same open path, so a native-binding failure now surfaces once, with its common cause.

### Added

- MCP (mcp-trail): a startup self-check opens each database once in read-only mode and writes an explicit warning to stderr when none of them can be opened. A total outage of the database tools is now visible at startup instead of surfacing only as one-line errors from individual tools.

### Trail Core (trail-activity)

- No changes in this release; the version is kept in sync with the extension.

## [1.4.0] - 2026-08-20

### Removed

- MCP (mcp-trail): removed the manual C4 editing tools (`add_element`, `update_element`, `remove_element`, `add_relationship`, `remove_relationship`, `add_group`, `update_group`, `remove_group`, `list_relationships`), the review-run tools (`run_review_agent`, `get_review_run_status`, `list_review_runs`) and `analyze_all`. The C4 model is produced by `analyze_current_code`, reviews run through the agent-side reviewer, and session import runs in the daemon pipeline; the server now exposes 44 tools.

### Changed

- Bundled skill `anytime-dev-retro`: stopped the instrument's false alarms and made stalled work and delegation volume measurable. A scan that did not complete now reports `semanticWired` as null instead of false.
- Replaced the Marketplace icon with the design taken from the web-app `icon.svg`.

### Trail Core (trail-activity)

- No changes in this release; the version is kept in sync with the extension.

## [1.3.0] - 2026-08-19

### Trail Core (trail-db / trail-server / trail-caravan-book)

- Task calls and child-agent transcripts are now linked through `source_tool_use_id`, so each delegation can be traced to the child session it produced.
- Added maintenance that repairs rows whose referent is gone (163 foreign-key violations).
- LLM availability is measured again per run, so a single failure no longer carries over to later runs.
- Addressed pre-merge review findings (1 error / 8 warnings).

## [1.2.0] - 2026-08-17

### Added

- Bundled skills: `anytime-dev-retro` gained an evaluation-case layer with two-way failure routing and a gate-reason distribution report; `anytime-analysis` gained causal-decomposition discipline; the `anytime-reverse-spec` document was corrected.

### Changed

- The extension passes `memory.workspaceScope` from `lep.json` into the caravan-book ingest, so knowledge-graph ingestion can be limited to the current workspace.

### Trail Core (trail-activity / trail-server / trail-caravan-book / mcp-trail)

- Caravan-book ingest can be scoped to the current workspace, with a purge that removes memory already ingested from other workspaces.
- Added a rebuild utility for the contentless FTS index.
- `resolve_underspecified_points` (DCT-19) records the human answer per declared point, so a judgment that escalated as underspecified can be re-recorded and delegated.
- Closed a coverage-gate bypass: partially dropping declared points is now corrected to the union of prior declarations.
- `get_doctrine_agreement` surfaces read degradation through `sourceErrors` instead of silently returning partial numbers.

### Fixed

- The ingest pipeline clears foreign-key references that have no `ON DELETE` before deleting rows, so deletion no longer fails with a foreign-key violation.

## [1.1.0] - 2026-08-11

### Added

- The knowledge graph screen gained search and ego-network display: type an identifier or concept and the matching node is centered with its neighbors.
- Results of an agent query (`search_caravan_book`) are highlighted and selected on the knowledge graph, so what the agent read is visible on screen.
- Community summaries are attached in stages and folded into search results and cluster labels.
- The Execution Records tabs (Bug Fixed / Review / Drift) gained a workspace column, and the knowledge-graph card view lets you choose how many cards stack vertically.

### Changed

- Top-level tabs were reordered: Activity / Execution Records / C4 Model / Knowledge Graph / Pipeline / Trace / Function Tree / Chat.

### Trail Core (trail-activity / trail-server / trail-viewer / trail-caravan-book / mcp-trail)

- Added `get_bug_causality` (causal card for a bug fix) and `get_plan_context` (planning context pack). `search_caravan_book` gained staged disclosure, edge aggregation and an explicit abstain.
- Review-finding coverage is now reported per denominator, the extraction route is stamped on each finding (`extracted_by`), and bare file names in findings are resolved to a unique path so they can be matched with the commits that address them.
- Code-derived edges are split into `calls` / `extends` predicates, and a search evaluation harness (golden tasks, facts recovered per 1k tokens) was added.

### Fixed

- Drift entries pointing at files that no longer exist are resolved automatically, and a re-detection no longer silently undoes a human resolution — a recurrence is recorded instead.
- `search_caravan_book` was returning through a broken path; it now runs the hybrid search it was meant to.
- SZZ attribution was reversed by a wrong git argument order, and the read-only attach guard matched on the wrong table; both are fixed.
- Conversation ingest no longer creates unnamed, low-information entities.

## [1.0.0] - 2026-08-09

### Added

- The knowledge graph now scales to 100,000 nodes. Layout coordinates are precomputed server-side, delivered by viewport instead of all at once, and the precomputation is scheduled by the analysis daemon.

### Changed

- Tab labels were renamed: Flight Record to CaravanBook / Execution Records, Trail Pipeline to Pipeline, C4 Model to C4 Model (localized).
- The `memory` vocabulary was renamed to `caravan` / `caravan-book` throughout, and the three databases now prefix their tables with `activity_` / `caravan_` / `catalog_`. Existing databases are migrated in place the first time their owner opens them.

### Fixed

- The knowledge graph no longer renders hub nodes as isolated points: node selection is now edge-driven and `File` to `Function` `defines` edges are emitted.
- Ghost endpoints (edges pointing at nodes outside the delivered viewport) are excluded.
- The viewer keeps the current graph when the viewport moves to a region with no data, instead of clearing the drawing.

### Trail Core (trail-activity / trail-server / trail-viewer / mcp-trail)

- Viewport-scoped knowledge graph delivery API, backed by index-driven queries with a fixed join order (CROSS JOIN) for the link lookup.
- Server-side layout precomputation with the resulting coordinates marked as `source: 'server'`.
- Hardened the delivery path against windows where coordinates are not yet computed or are being rewritten.

## [0.44.0] - 2026-08-08

### Added

- Flight Record gained a Knowledge Graph tab that renders the memory-core knowledge graph as a cooccurrence network.

### Changed

- Database files were renamed to `activity.db` (activity) and `caravan-book.db` (memory). Existing `trail.db` / `memory-core.db` are renamed automatically the first time the extension opens them.

### Fixed

- `daemon_session` rows stuck in the `running` state are now reclaimed by the watchdog, so a database swap no longer leaves the analysis pipeline skipping indefinitely.

### Trail Core (trail-core / trail-server / trail-viewer / mcp-trail)

- Ported the ADR threat taxonomy, detection prompts and schema into trail-core / mcp-trail.
- Dropped release-scoped analysis and reclaimed the duplicate indexes and raw NUL bytes it left behind.
- trail-server now serves the memory-core knowledge graph that backs the new tab.

## [0.43.1] - 2026-08-08

### Fixed

- Fixed Flight Record showing only "Cannot read flight records (the Trail server may be stopped)". When 0.43.0 moved Flight Record storage to memory-core.db, that connection alone was opened without an explicit native module path, so it always failed to initialise in the bundled extension. The server was in fact running; only the Flight Record APIs could not answer. Recording was broken for the same reason, so sessions that ended while 0.43.0 was running were never written.

### Trail Core (trail-core / trail-server / trail-viewer)

- Consolidated SQLite connection opening into a single entry point so the bundled native module path is resolved in one place instead of being copied into each class, and a missing bundled binary is now reported instead of failing silently.

## [0.43.0] - 2026-08-08

### Added

- Added a Flight Record tab. Records are now keyed by instruction rather than by session, so one request that spans several sessions stays a single row. Each instruction shows its review findings, fixed bugs, drift, and verification status side by side.

### Changed

- Updated the bundled `anytime-dev-retro` skill to v19: Flight Record metrics, three-period averages for hygiene behaviour, mining queries that separate missing instructions from calibration failures, and observed token-budget values.
- Updated the bundled `anytime-trail-review` skill to v5.
- Renamed the Memory tab to Trail Pipeline and moved the Drift sub-tab under Flight Record. The old name did not describe what the tab showed (the state of the ingest pipeline).

### Removed

- Removed the Logs tab. The dedicated extension-log database (`extension-logs.db`) is gone and logs now live in the run ledger (`pipeline_run_logs`), which left the standalone viewer without readers.
- Removed the document-search (doc-core) ingest wiring from the extension.

### Trail Core (trail-core / trail-server / trail-viewer / memory-core / trail-db / mcp-trail)

- Redesigned Flight Review into a per-instruction Flight Record and moved its three tables from `trail.db` to `memory-core.db`.
- Promoted doctrine judgment to D2 (delegating low-severity, highly reversible "what" approvals), adding records for each delegation and a path for spot audits. Declaring underspecified points up front (DCT-14) now keeps calibration failures and missing instructions in separate counters.
- Added an ODD policy registry and approval rule engine, moving "always ask a human" decisions out of prose compliance and into the coverage gate.
- Consolidated PR reviews into `memory_reviews`, and gave review records a workspace and target repository so they can be matched. The review list gained severity, category, and status filters, and the handled state became three-valued so "unhandled" is no longer misread.
- Narrowed LLM extraction from conversations to human input only, and closed fabrication, index-collision, and missing-stamp paths to lower the failure rate.
- Generalised `pipeline_runs` into a run ledger for every LEP wave, and added a wave filter, links to failure reasons, and a per-run log API to the Runs view.
- Moved the verification ledger into `trail.db` and surfaced verification status on the Flight Record instruction tab.
- Migrated raw `<select>` elements to the shared ui-core Select. The native popup fell back to the OS default palette and became unreadable in dark themes.

## [0.42.0] - 2026-08-04

### Added

- The alignment tree and its diagnostics now show undetermined results (`unknown`) separately from `stale`.

### Fixed

- Alignment coverage is now judged against the ingest run time, so a design-document repository with un-ingested commits is no longer misreported as `stale`.

### Trail Core (trail-core / trail-server / trail-viewer)

- The code graph tab gained a Time Scrubber and Auto Playback, and State Replay can now be driven at commit granularity.
- Added a table and generation API for per-commit code graphs, including backfill from release tags.
- The code graph tab gained a diff view against the previous snapshot and coloring by last editor / edit frequency (`GET /api/author-heatmap`).
- Migrated every git invocation to an absolute path instead of a PATH lookup, with a CI gate to prevent regressions (SonarCloud S4036).

## [0.41.0] - 2026-08-03

### Added

- Bundled the `anytime-reverse-doctrine` skill, which turns code, git history, design documents, and review records into explicit doctrine documents.

### Fixed

- Fixed the extension not activating unless the Trail view was opened, which left both the Stop-hook spool drain and the TrailDataServer down. Added `onStartupFinished` to `activationEvents` so record ingestion no longer depends on UI interaction. The spool mechanism removed total record loss but not ingestion latency; that latency was caused by this activation condition.
- Moved Stop-hook records to a spool (`<git-common-dir>/anytime/stop-hook-spool.jsonl`) drained by the extension, instead of POSTing directly to the daemon and swallowing failures. Records made while the daemon was down were previously lost without a trace.
- Delegation prompts now inline the rule text instead of pointing at an unresolvable `{repoRoot}/SKILL.md`.

### Changed

- Added `homepage` to the extension manifest so the Marketplace listing links back to the project site.

### Trail Core (trail-core / trail-server / trail-viewer / trail-db / memory-core / mcp-trail)

- ドクトリン接地判断の記録・照会ツール 3 点（D1）と、承認状態（canon / draft）の解決・集計を追加
- ドクトリンカバレッジゲート（DCT-10〜12）を shadow mode で追加し、受け入れ確認インターフェース（DCT-13）を追加
- 境界ドリフトの判定・記録（`boundary_drift_warnings`）と `list_boundary_drift` による照会を追加
- mcp-trail のワークスペースルート解決を一元化し、全ツールへ注入して fail-closed 化
- memory-core.db の解決を呼び出し側の責務にし、cwd 基準の暗黙フォールバックを廃止
- `safe_points` の INSERT を内容キーで冪等化
- trail-server の `handleHttp` をルートテーブル化し、解析方式を判別子にして HTTP 経路の縮退を型で封じた
- `TrailDatabase` の認知的複雑度（S3776）超過を 15 件から 0 件へ
- Python 解析で `node_modules` を常に除外（依存パッケージ同梱の `.py` による汚染を停止）

## [0.40.1] - 2026-08-01

### Changed

- Bundled skill updates: `anytime-dev-retro` took in three retrospective proposals, and `anytime-proposal` was renamed to `anytime-analysis`.

### Trail Core (trail-core / trail-server / trail-viewer)

- trail-viewer のミニマップ定数を graph-core と共有
- jest の兄弟ソースマップを `exports` から導出（テスト基盤のみ）

## [0.40.0] - 2026-07-30

### Added

- Auto-registration of the Trail MCP server into the workspace `.mcp.json`, using the shared registration logic in `@anytime-markdown/vscode-common`.

### Fixed

- `ts-loader`'s `configFile` is now an absolute path, removing intermittent build failures where the parent-directory lookup picked up the root `tsconfig`.

### Trail Core (trail-server / mcp-trail / doc-core / memory-core)

- `mcp-trail` の `search_docs` semantic に `granularity: doc/section` を追加
- `doc-core` に節単位埋め込みを追加し、doc 埋め込み入力へ見出しアウトラインを混ぜ込む。節の選定を葉節限定から固有本文の disjoint 分割へ変更
- `trail-server` の docCoreRunner へ節埋め込みの backfill を配線
- 空 body へ遷移した doc の節埋め込み残留を洗い替えで削除。節の意味検索を格納モデルの行に絞り、新旧混在による無言の劣化を防止

## [0.39.0] - 2026-07-22

### Added

- Bundled skills: `anytime-dev-retro` gained a two-tier trigger for pricing-table drift — a mechanical layer (`grounding.token-budget.cjs` detects models missing from the pricing table via `session_costs` and surfaces them in the health report) and a manual layer (`weekly-research`'s Claude/Anthropic section now asks about model pricing revisions).
- Bundled skills: `anytime-dev-retro`'s cost-analysis guidance gained a call-count-priority heuristic (sessions with a high `message_count` but flat `peak_context_tokens` should prioritize reducing round-trips over reducing per-call cost).

### Fixed

- The `anytime-dev-retro` manifest version was bumped to 15 after two sessions independently bumped it 13 → 14 with different content, so the merged revision actually reinstalls.

### Trail Core (trail-core / trail-db / trail-server / trail-viewer)

- trail-core: added `normalizeWorkspaceName` and resolved `MODEL_PRICING` per model generation (added `fable`, corrected `opus` / `haiku`, surfaced unknown models via WARN, excluded synthetic rows from aggregation).
- trail-db: fixed a uuid-collision bug in Codex message normalization that silently dropped most Codex sessions' messages (plus a follow-up fix for a `message_tool_calls` cleanup gap and a seq mismatch between the two ingestion paths). Added a workspace filter and a `workspaces` listing to the combined analytics aggregation (including the `trail-server` `/api/trail/combined` query parameter). Fixed the workspace picker listing non-workspace names by scoping choices to repos with activity in the period and resolving repo names via the git root instead of the cwd basename, with follow-up fixes for a truncated-probe misattribution and for aligning commit-side filtering to the session-based repo.
- trail-viewer: the analytics token chart gained a LOC mode; analytics gained a workspace switcher and dropped the repository chart; fixed the agent-series brand colors and a missing-rate false assertion.

## [0.38.0] - 2026-07-19

### Added

- Bundled skills: the review format gained a checklist-reference line, and retro now detects checklist-promotion candidates (P1/P2). Promotion has a formalized exit and clause-effect measurement (P3/P4).

### Changed

- `anytime-token-budget` was merged into `anytime-dev-retro`, which also gained ticket creation.

### Fixed

- The `anytime-dev-retro` manifest version was bumped to 13 so the updated skill actually reinstalls.

### Trail Core (trail-core / trail-server / trail-viewer / memory-core)

- Acceptance ledger (`acceptance_records`) with miss-rate aggregation and API.
- Phase 6 S5: shared C4 Component Rollup, Bus Factor Score, Drift History Graph and Newly Active Code Detection.
- Review findings gained a `checklist_ref` checklist key (memory-core).
- Analytics period is a day-count input with a 1day/1week bucket toggle; pie charts keep a fixed size when empty.

## [0.37.0] - 2026-07-17

### Added

- Phase 6 Flight Review UI: a flight-review list / detail view with manual correction and CSV export in the viewer.
- Rationale Audit UI: audit status and a rationale reference view.

### Trail Core (trail-core / trail-server / trail-viewer)

- Flight Review foundation: `flight_reviews` schema, a Stop-hook debrief that mechanically aggregates the transcript server-side, and User Feedback Logging (post-hoc "revert" detection).
- Tickets: assignee and workspace became selectable fields, effort is tracked in minutes, and `labels` / `progress` were dropped (`assignee` strictly validated as an enum).
- Cross-review fixes across trail-server / trail-viewer / trail-core (editing latch, store encapsulation, serverUrl follow, CSV formula injection, 415 guard, CHECK-constraint fail-open).

## [0.36.0] - 2026-07-17

### Added

- Phase 5 emergency protocol: Kill Switch, safe-point and non-destructive rollback commands; a floating Kill Switch button and EmergencyPanel in the viewer; HTTP APIs for emergency state, trigger, release and rollback.
- Knowledge-base persistence: pre-write snapshots and shrink audit for graph-destructive writes, with a shrink warning notification and a restore command.
- Periodic drain of the emergency spool written by agent hooks while the server is unreachable.
- Quality metrics: MTTR / TCR cards in the viewer.
- "Export to Agent Note" on the node context menu, delegated to the Anytime Agent extension via a new WS command / IPC event.

### Fixed

- Kill Switch: cancelling the reason input no longer aborts silently without a record (FR-S5-5 / FR-S5-6).
- Removed the startup cliff when `trail.db` exceeds 2 GiB (backup and save paths no longer load the whole file into memory).
- Cross-review fixes across trail-server / trail-viewer / trail-db.

### Security

- Extended the CSRF Content-Type guard to every persistent-write POST endpoint of the local trail server.

## [0.35.0] - 2026-07-16

### Changed

- Renamed the bundled `anytime-dev-health` skill to `anytime-dev-retro`, now focused on retrospectives. The environment/setup audit was split into `anytime-dev-audit`, which ships with the Anytime Agent extension instead.
- `anytime-dev-retro` gained an incident mode (turning production incidents into requirements), prompt feedback loops (two-window comparison of skill firing and delegation performance aggregation), per-model behavior profiles with model tags on delegation records, a meta-mechanism health check, and meta-loop promotion (when repeated revisions of a target don't stick, propose revising the feedback machinery itself).
- Updated the bundled `anytime-token-budget` skill text (manifest bumped so the update deploys).
- Skill scripts' `.test.cjs` tests are now part of the package jest run (they were previously not wired in).

### Fixed

- Delegation performance aggregation missed adopt/return markers written directly after Japanese text (JS `\b` does not match there), and no longer splits model stats between the short model alias and the full model ID.

## [0.34.0] - 2026-07-14

### Added

- Architectural alignment check. Detects code that was committed without touching the design documents describing it, and surfaces the violations in a new "Alignment" panel in the Trail sidebar. A command sends them to the Problems panel as diagnostics, grouped by file × C4 element (one element can be described by many documents, so a per-document diagnostic would flood the panel).
- The check is exposed as the MCP tool `check_alignment` through `TrailDataServer`, so agents can query alignment directly.
- The bundled `anytime-dev-health` skill gained a setup-audit mode (`references/setup-audit.md`) that diagnoses the Claude Code environment: hook wiring, settings, and bundled-skill integrity.

### Fixed

- Timestamps in trail views are rendered in the local timezone. The Extension Host runs with `TZ=UTC` on WSL, so `Date`'s local getters were returning UTC values.
- Bundled skills now actually update. Skill deployment is gated on `skills/manifest.json` versions recorded in `.claude/skills/.anytime-trail-skills.json`, so a changed `SKILL.md` reaches workspaces that already have the skill instead of being preserved forever. `anytime-reverse-codegraph` moved onto the same path as the other bundled skills.

### Removed

- Removed `installBundledSkills` from `vscode-common`. It only ever deployed `anytime-reverse-codegraph`'s `SKILL.md` and preserved any deployed file that differed, which is the preserve-forever bug this release fixes; the skill now goes through the same version-gated path as the others.

### Trail Core (trail-core / trail-db / trail-server / mcp-trail)

- `CheckArchitecturalAlignment` use case, scoped to the current worktree, with a workspace C4 element provider and real-data wiring through `SpecDocIndex` / `FileChangeResolver`.
- Commit paths are decoded from git's quoted form before comparison, so non-ASCII paths no longer mismatch forever.
- `AlignmentApiHandler` serves the check over `TrailDataServer`.

## [0.33.2] - 2026-07-13

### Trail Core (trail-core / trail-db)

- Fixed Supabase sync FK violations: referential-integrity gate, retry on transient HTTP failures, and per-chunk error isolation.

## [0.33.1] - 2026-07-12

### Changed

- Renamed the bundled `anytime-review` skill to `anytime-trail-review` so the name reflects that it is trail's memory-core ingest contract. The old `.claude/skills/anytime-review/` directory is removed automatically on extension activation.

## [0.33.0] - 2026-07-11

### Added

- Bundled the `anytime-review` skill (code-review finding format for memory-core ingest, renamed from `review-finding-format`) and install it into `.claude/skills/` automatically.

### Trail Core (memory-core)

- Updated review-ingest references to follow the skill rename (`review-finding-format` → `anytime-review`).

## [0.32.2] - 2026-07-11

### Changed

- Updated the bundled anytime-dev-health skill: the cost signal now uses a rolling 30-day window to correct false positives from cumulative metrics.

## [0.32.1] - 2026-07-11

### Changed

- Stopped bundling the `anytime-cross-review` skill; it is now distributed by the Anytime Agent extension. An already installed `.claude/skills/anytime-cross-review/` is left untouched, but you need the Anytime Agent extension to receive further updates.

## [0.32.0] - 2026-07-09

### Added

- `get_verification_status` MCP tool: reads the verification ledger (`verification.db`) and reports which verification commands ran, with a protected-path guard and a `busy_timeout`.

### Trail Core (trail-core / trail-server / trail-viewer / agent-core)

- `agent-core`: the worker entry point now validates the `workspaceRoot` taken from `argv` and warns when `chmod` fails.
- `trail-viewer`: pass an explicit wrapper to `flatMap` instead of a bare unary callback (CodeQL js/superfluous-trailing-arguments).
- `trail-server`: dropped an unnecessary `await` on a non-Promise value (Sonar S4123).

## [0.31.2] - 2026-07-02

### Trail Core (trail-viewer)

- De-React parity recheck: restored missing behavior/appearance across C4, the shell/panels, logs/messages/memory, analytics tooltips, the C4 toolbar (i18n/a11y), the C4 canvas dynamic aria-label, and the codeGraph/evaluation/sessionList panels; restored loading/empty-state presentations; circled the metric-card `?` help icon; restored visible labels, aria, and variants (Alert fallback color, Spinner aria).

## [0.31.1] - 2026-06-30

### Security

- Updated bundled dependencies for security: `ws` 8.20.1 → 8.21.0, `dompurify` 3.4.0 → 3.4.11.

### Changed

- Bundled `anytime-dev-health` skill: added scanning and ledgering of intentional-simplification markers (`// SHORTCUT: … ceiling … upgrade`).

## [0.31.0] - 2026-06-27

### Changed

- Documentation: the Stop hook script is now `token-budget.sh` (renamed from `trail-token-budget.sh`); the hook is registered by the Anytime Agent extension.

### Trail Core (trail-viewer)

- C4: architecture-layer annotation and visualization wired through `classifyLayer`; completed the vanilla wiring of the Scatter / Code Graph popups; turned element-tree type badges into SVG icons (dropped the S / C / Co text); consolidated the C4 left-panel controls into a single scrollable column (Ghost Edges / Hotspot / overlay-legend / defectRisk-TC overlap fixes); restored the selected-element details panel's missing sections and enlarged its fonts; removed the C4 layer-container auto-seed (Phase 4).

## [0.30.1] - 2026-06-24

### Trail Core (trail-viewer / memory-core)

- `trail-viewer`: fixed the resizable popup maximize / resize regression, restored the ↗ popup trigger on combined charts, and matched the popup top-right icon color to the theme.
- `memory-core`: generalized failed-items retry so it also picks up the `conversation_incremental` scope, and resolved the `spec_incremental` partial warning (added the `reference` type and a soft-skip for `related:`-only frontmatter).

## [0.30.0] - 2026-06-23

### Added

- Bundle the `anytime-dev-health`, `anytime-cross-review`, and `anytime-token-budget` skills and auto-install them into `<workspace>/.claude/skills/` on activation (version-diff overwrite via `installStaticSkillDir`).

### Trail Core (memory-core / doc-core / trail-server)

- `memory-core`: record `reviewer` and `severity_overall` on review ingest, and anchor `linkAddresses` on `reviewed_at` to close the review→fix linkage (RC1).
- `memory-core`: fix the review session parser dropping findings past a 2048-char message truncation and ignoring the explicit `重大度:` severity marker (now parses from full text and honors the marker).
- `memory-core`: map synthetic drift subject IDs (`file:` / `package:` …) to canonical entities to stop FK silent drops (RC5).
- `doc-core` / `trail-server`: wire the doc-core runner into the trail daemon child process, stop the embed silent failure (per-item resilience + status persistence), and cap embed input to 3000 chars to avoid bge-m3 context-length errors (RC3).

## [0.29.0] - 2026-06-22

### Trail Core (trail-viewer / mcp-trail / trail-server / chart-core)

- `mcp-trail`: add discovery tools — `get_important_files` and `get_code_dependencies` (wrapping the existing TrailDataServer HTTP analysis), plus `query_code_graph` / `find_code_path` / `get_cochange_partners`.
- `mcp-trail`: redesign `query_code_graph` as search-only (depth=0 default, ranked by node size, detail mode), with induced-subgraph and edge caps to prevent result blowup.
- `trail-viewer`: full migration to vanilla DOM on `ui-core` (replacing React/@mui); Trace/Prompts kept as React islands via a vanilla→React bridge. Drop `@mui` / `@mui/x-charts` / `@emotion` dependencies.
- `trail-viewer`: migrate all charts to the `chart-core` web component (`<anytime-chart>`); add `AnytimeChartView` wrapper and pie/stacked-bar spec transforms.
- Fix several regressions surfaced during the vanilla/chart migration (C4 level buttons, empty C4/Prompts panels, embedded popup overlay, bar-selection highlight, combined chart series).

## [0.28.0] - 2026-06-20

### Trail Core (trail-core / trail-server / mcp-trail / memory-core)

- Added `doc-core` package: document search with structural index, FTS5 keyword search, and embedding-based semantic search in a single `doc-core.db` (trigram tokenizer for Japanese).
- Added `search_docs` tool to `mcp-trail` for cross-document search via `doc-core.db`.
- Wired `doc-core` into the `trail-server` daemon; document root is now sourced from `lep.json` `sources.docs.root` (legacy `DOC_CORE_DOCS_ROOT` env removed).
- Fixed `memory-core` episode summary persistence: added missing `summary` column to the ollama INSERT and introduced `summarizeSpecDoc` for whole-document spec summarization.

## [0.27.2] - 2026-06-13

### Trail Core (trail-core / trail-viewer)

- Updated the bundled C4 viewer to import React-coupled canvas helpers (`useCanvasBase`, `MinimapCanvas`) from `graph-react-islands`, following the graph-core React peer-dependency removal.

## [0.27.1] - 2026-06-13

### Fixed

- Upgrade TypeScript to 6.0.3 (build toolchain update).

### Trail Core (trail-core / trail-server / memory-core)

- Escalate daemon `dispose` to SIGKILL to prevent daemon orphaning on Extension Host crash.
- Yield to the event loop periodically in `bug_history` sweep to reduce blocking on large data sets (perf).
- Fix unawaited `ChatBridge.dispose` (S4822).
- Resolve SonarCloud findings in trail-core / memory-core.

## [0.27.0] - 2026-06-08

### Fixed

- Update `VSCODE_NODE_TARGET` to 24.15.0 and bundle `better-sqlite3` for the Node 24 ABI; limit `prepare-native` reuse to matching targets.

### Trail Core (trail-server / memory-core)

- trail-server: resolved CodeQL tainted-format-string & log-injection in `computeImportance` and fixed an unawaited async attach in `openReadOnly`.
- memory-core: hardened embedding regex patterns (S5850 / S5868) and added Stryker mutation-test coverage for embedding helpers.

## [0.26.0] - 2026-06-03

### Fixed

- Await the MCP command handler and reuse the trace terminal.

### Trail Core (trail-core / trail-server / trail-viewer)

- `lep.json`: per-analyzer toggle for primary analyzers (ReleaseResolver, CoverageImporter, BehaviorAnalyzer, CommitFilesBackfiller, SubagentTypeBackfiller, MessageCommitMatcher).
- trail-server: serialized chat init and stopped swallowing analyzer errors.
- trail-core: fixed call-graph cycles, null entries, division-by-zero, and O(n^2) aggregation.
- trail-viewer: fixed async races / pagination gaps / per-frame canvas resets and deferred C4 / prompts fetch until first access.
- trail-db: pushed the message cutoff into SQL in `SyncService`.

## [0.25.0] - 2026-05-31

### Added

- Auto-generate `lep.json` with sensible defaults on activation when the file is absent.
- `lep.json` workspace configuration wired end-to-end: `configPaths`, `defaultRepoName`, and trace-directory injection decouple the data server / daemon from a single git root.

### Changed

- Decoupled the daemon HTTP server from `configure()` and routed `lep.json workspace.excludeRoot` / `configPaths` through to the daemon `CodeGraphService` and data server.

### Fixed

- Clean `dist` before production packaging so stale artifacts are excluded from the VSIX.
- Anchor the trail hook `TRAIL_HOME` at the workspace root (`vscode-common`).

### Trail Core (trail-core / trail-server / trail-db)

- `trail-server`: add `/config` lep helpers and `workspace.configPaths` schema; inject trace dir and default repo name to decouple display from a single git root.
- `trail-db`: create the database parent directory in `init()` before opening better-sqlite3.

## [0.24.0] - 2026-05-29

### Added

- L5 function-level graph viewer in the C4 model view: select a component to inspect its function-call graph (new C4 level 5).
- C5 component scope: the function graph can now be scoped to an individual component in addition to container / system.

### Changed

- Migrated the extension host to the trail-daemon architecture (HTTP + IPC clients via `DaemonClient`), reaching the milestone of zero bundled TypeScript in `extension.js`.

### Fixed

- Externalized optional native dependencies in node bundles to avoid resolution failures.
- Plugged a `ChatBridge` leak and hardened daemon error logging.

### Trail Core (trail-core / trail-server / memory-core / mcp-trail)

- trail-server: new `/api/c4/function-graph` endpoint and trail-daemon host with IPC analyze pipelines (`AnalyzeAllRunnerClient` / `AnalyzeCommandClient`); added `/services` `/analyze-utils` `/llm` `/github` `/config` subpaths.
- trail-core: L5 function graph engine (`filterTrailGraphByElement`) and generated service icon data that drops `simple-icons` from bundles.
- memory-core / mcp-trail: split TypeScript-consuming exports into `/pipeline` and `/query` subpaths to keep root barrels TypeScript-free.

## [0.23.2] - 2026-05-27

### Fixed

- `analyze_current_code` now persists `current_code_graphs` and communities to the same repository as the analyzed workspace (per-call `repositories` override). Previously the statistics (saved to the analyzed workspace) and the code graph / communities (generated for the fixed activation-time repo) could diverge to different projects.

### Security

- Hardened `handleTraceFile` with resolved-path containment check to defend against path injection (S2083).
- The analyze child process now writes results to a private directory created via `mkdtempSync`, resolving an insecure temporary file issue.
- Replaced `parseGitHubRemote` with an `indexOf`-based implementation to eliminate a polynomial ReDoS.

### Build

- Reduced VSIX size by ~40% by excluding development and build artifacts from the package.

### Trail Core (trail-core / trail-server / trail-db / memory-core)

- Reduced cognitive complexity (S3776) across trail-server, trail-db, memory-core and trail-core.
- Added +181 coverage tests in trail-db (package coverage 77.5% → 80.6%).
- Various SonarCloud mechanical safe fixes (S4624, S7735, S7780, S4325, etc.).

## [0.23.1] - 2026-05-26

### Changed

- Analyze now runs the heavy TypeScript analysis in an isolated child process (`analyze-child`). A native crash in analysis no longer takes down the extension host; the host survives, retries once, and returns a structured error instead of an opaque failure.
- Pipeline panel shows all 4 LEP waves, grouped by wave.
- `analyze-exclude` / `excludeRoot` is resolved from the open VS Code workspace folder (`lep.json` `workspace.excludeRoot`).
- Analyze supports Python-only repositories (no `tsconfig.json`).

### Fixed

- Notify `model-updated` after analyze so the C4 model view refreshes.

### Build

- Build the webpack multi-config sequentially (`parallelism: 1`) to reduce peak load and mitigate non-deterministic SIGSEGV on Node 24 / WSL2.

### Trail Core (trail-core / trail-server)

- Heavy TS analysis isolated into a child process (compute in child, persist in host) for crash resilience.
- Language-agnostic CFG-IR shared by the flow and sequence analyzers.
- Python file classification (ui / logic / excluded) applied in the analyze pipeline.
- Ollama load throttle: skip conversation scopes while COOLING.
- Recover in-repo built `.d.ts` resolution imports to source nodes.
- Localized code-graph kind badges (`c4.kind.*`).

## [0.23.0] - 2026-05-24

### Changed

- trail-viewer: show repository / release selector when the current C4 model is empty
- Resolved embed ambiguity in `trail_repos` (`!repo_id`)

### Trail Core (trail-core / trail-server / trail-db / memory-core)

- `trail-core`: Python multi-language code graph analysis (tree-sitter-python, import / inheritance / call edges, `PythonExportExtractor`, function list / tree, importance scoring)
- `trail-core`: Ollama thermal throttle (`OllamaThrottleGovernor`) — EWMA latency / error / run-cap detection; serializes background analysis; `throttle` config in `lep.json`
- `trail-core`: repository normalization — `repo_id` / `release_id` introduced; Supabase mirror synced

## [0.22.1] - 2026-05-21

### Security

- Fixed polynomial ReDoS in `trail-db` session-metadata parsing (`sessionMeta`, S5852 / js/polynomial-redos)
- Fixed OS command injection in `trail-db` `GitStateService.getCommitsSince`

### Trail Core (trail-core / trail-db / mcp-trail / memory-core / trail-server)

- `trail-core`: resolved SonarCloud findings (S3358/S2871/S4325/S7748/S6397/S3735 and others)
- `trail-db`: resolved SonarCloud findings (S4325/S3358/S7718/S7776/S3863/S1854 and others)
- `mcp-trail`: resolved SonarCloud findings (S1874/S7735/S4325/S7772/S2486/S4043); raised sqlite/tools coverage (`searchMemory`/`read`/`write`/`client`/`dbPath`/`sqlJsUtil` to 100%)
- `memory-core`: raised coverage (statements 85.6→92.1%, branches 69.9→77.7%)
- `trail-server`: added `TrailDataServer` WebSocket integration tests (statements 52→57%); improved LEP pipeline (analyzers/ingesters) and server/analyze/runtime coverage
- `vscode-common`: improved `claudeHookSetup`/`installSkills` coverage (69→94% / 75→99%)

## [0.22.0] - 2026-05-20

### Added

- **LEP (Layered Event Pipeline) — GitHub PR review ingestion**: `GitHubPrReviewIngester` ingests GitHub PR review findings as a new `github_pr_review` source event type; `FindingAnalyzer` parses and stores review findings into the DB
- **LEP — DORA metrics aggregation**: Layer 4 `DoraMetricsAggregator` computes deployment frequency, lead time, change-failure rate, and MTTR from the unified event stream
- **LEP — cross-source correlation**: `CrossSourceCorrelator` links events across sources (commits, sessions, PR reviews) and writes `cross_source_correlations` to the DB; enables surfacing related signals in the Trail viewer
- **`lep.json` config unification**: `LepConfig` schema extended to cover all pipeline settings; `config.json` is automatically migrated and renamed on first startup. All schedule / LLM / memory / gitRoots settings now live exclusively in `lep.json`

### Changed

- **LEP — stage enum and `memory` scope skip**: when the pipeline stage does not include memory processing, the memory scope is now displayed as `skipped` instead of failing silently
- **LEP — LLM pre-flight health check**: the pipeline performs an LLM reachability check before memory analysis stages; unreachable analyzers are skipped gracefully with partial-skip reporting
- **`memory-core` 7-analyzer decomposition**: the monolithic memory pipeline is now split into 7 focused analyzers wired through LEP `lep.json`

### Fixed

- `LEP ingester → consumer` initialization-order bug: `import_sessions` events were ingested as 0 items due to incorrect startup ordering; fixed by reordering `LepOrchestrator` initialization
- `ollama-core` / `memory-core` split-brain: `resolveOllamaBaseUrl` now resolves a single authoritative `baseUrl` from `lep.json`, eliminating divergent configurations between the daemon and the extension

### Security

- Sanitized stack-trace exposure in 13 HTTP 500 error handlers in `trail-server`
- Validated daemon URL before `fetch` in `trail-server` and `vscode-trail-extension`
- Used `mkdtempSync` for trail-attach temporary files in `memory-core` to eliminate TOCTOU race
- Closed TOCTOU file-system-race in 4 spec/install/loader paths
- Bumped `hono` / `mermaid` / `next-intl` / `ws` to patch 4 moderate CVEs

### Trail Core (trail-core / trail-server / memory-core / trail-db)

- `trail-server`: `Config.ts` (`config.json` loader) removed; daemon and extension wired entirely to `lep.json`
- `trail-db`: cognitive complexity reduced to ≤15 in 16 methods (`SyncService.doSync/syncManualElements`, `ClaudeCodeBehaviorAnalyzer.analyze`, `communityCarryOver` resolve helpers, `ExecFileGitService` numstat/namestatus helpers) (S3776)
- `trail-db`: statement coverage raised from 56% to 70%; new characterization tests for analytics, search, stats, and session interruption
- `trail-core`: cognitive complexity reduced to ≤15 in 30+ functions (S3776)
- `trail-core`: boundary-regex bounds tightened to prevent polynomial ReDoS
- `trail-db`: `sessions.repo_name` now derived from JSONL `cwd` field
- `memory-core`: `FIX_COMMITTED_AT` anchored to frontmatter date in E5 test

## [0.21.0] - 2026-05-17

### Added

- `anytime-reverse-spec` skill expanded to chapters 9-11 and now supports `evaluate=true` with Phase E1-E4 to generate evaluation reports for produced spec docs; backed by the new `mcp-trail` tool `evaluate_reverse_spec`
- Prompt popup renders Markdown via the `markdown-core` read-only viewer
- Trail Memory tab: structured bug causal info panel (replaces the prior graph), bug-fix session link with "open in messages" action, Drift sub-tab `Fix Target` column + filter, Drift Type help tooltip listing 11 definitions, Reviews sub-tab UX improvements with session reviewer surfacing
- Trail Commits: cumulative stacked area mode with regression rate
- Memory pipeline panel surfaces "memory backup" runs (memory-core.db backup rotation)
- `trail-server` propagates the `repo` parameter through code-graph and pipeline/refresh routes

### Changed

- Conversation backfill default window extended to 30 days; widening `config.json` `backfillDays` now auto-triggers a re-backfill; `readMessagesSince` streams per session with an incremental heartbeat
- Right axis of the cumulative commits chart swapped from regression rate to fix ratio; pre-window commits folded into the cumulative baseline
- Memory pipeline aggregates runs per (day, scope) for the stacked chart
- `anytime-reverse-spec` template structure stabilized for 02 / 04 / 07 chapters and 05 interface MCP sub-categorization for evaluation use
- `memory-core` review finding parser recognizes Sample 1/2/3 session formats; backfill progress and total are forwarded to `PipelineStatusWriter`

### Fixed

- `memory-core` clears `failed_items` on embedding success
- `memory-core` purge script wrapped in a transaction with a valid reason
- `memory-core` conversation pipeline is reload-safe (mid-run cursor advance removed)
- `memory-core/spec` excludes `90.skill/` from spec ingestion and constrains `caused_by` root causes to concrete entities
- `trail-server` decodes percent-encoded drift event ids in path params
- `trail-viewer` `CombinedDataReader` test mock aligned with current schema

### BREAKING

- Removed the AI Note panel and `anytime-trail.openAiNote*` commands.
  This functionality moved to the new Anytime Agent extension
  (`anytime-trial.anytime-agent`) as `anytime-agent.openAiNote*`.
  Existing notes under `.anytime/notes/` and the `anytime-note` skill
  are reused without any data migration.

### Refactor

- Moved `installBundledSkills` / `installTemplatedSkill` /
  `installStaticSkillDir` and their tests from `vscode-trail-extension`
  to `@anytime-markdown/vscode-common` so the agent extension can
  share the same skill-installer.

### Trail Core (trail-core)

- バージョン同期のみ (ソース変更なし)

## [0.20.0] - 2026-05-16

### Added

- New VS Code command `Anytime Trail: Analyze Code (Pick Tsconfig)` (`anytime-trail.analyzeCurrentCodePickTsconfig`). Exposes the legacy QuickPick tsconfig selection flow for monorepos where the default shallowest pick is not desired. Available from the command palette only (not bound to the dashboard icon)
- New VS Code command `Anytime Trail: Register MCP Server (write .mcp.json)` (`anytime-trail.registerMcpServer`). Adds/updates the `mcpServers.mcp-trail` entry in the workspace root's `.mcp.json` (preserving other server entries), including a `TRAIL_SERVER_URL` env that reflects the current `anytimeTrail.viewer.port` setting. Unparseable JSON is backed up to `.bak.<timestamp>` before recreating (avoiding silent data loss)
- Expanded `DEFAULT_ANALYZE_EXCLUDE_CONTENT` (used by `seedAnalyzeExclude` to create `.anytime/analyze-exclude` on first analyze). Added `.claude/` / `.changeset/` / `.github/` / `.config/` / `.playwright-mcp/` / `.serena/` / `.vscode/` / `__mocks__/` / `demos/` / `dist/` / `**/CHANGELOG.{ja,}.md` / `**/README.{ja,}.md` to match the patterns we keep in our own workspace
- `loadConfig` now **auto-generates `config.json` on disk** when the file is missing (used by both the extension and daemon), giving users an editable starting point. Falls back to in-memory DEFAULT_CONFIG if the write fails
- **Breaking:** New VS Code setting `anytimeTrail.analyzeAll.enabled` (boolean, default `false`). When disabled, the Pipelines tree view is hidden and AnalyzeAllRunner is not constructed (automatic / manual command / HTTP API all become no-ops). Existing users who want to keep auto-runs must set this to `true` and reload the window
- Bundled `anytime-basic-design` skill: installed automatically on activate via the new `installStaticSkillDir` helper
- Bundled `anytime-note` skill as a template: installed via the new `installTemplatedSkill` helper, with agent notes stored under `<workspace>/.anytime/notes`
- Renamed the bundled `anytime-reverse-*` skill family (dirs + content + install helpers wired to the new names)
- Multi-repo `code-graph` support: `trail-server` honors the `repo`/`repoName` parameter across `/api/code-graph` current mode, query/explain/path routes, and pipeline/refresh paths; `CodeGraphService` cache is now per-repo
- `mcp-trail` `list_community_nodes` read tool

### Changed

- `Anytime Trail: Analyze Code` (dashboard icon / command palette) no longer prompts for tsconfig selection when multiple `tsconfig.json` files are found. It auto-selects the shallowest one (workspace root preferred) with an info notification, matching the HTTP / MCP behavior. Use the new `Anytime Trail: Analyze Code (Pick Tsconfig)` command from the command palette to choose a specific tsconfig
- **Breaking:** Default `analyzeAll.runOnStart` flipped from `true` to `false`, and `startupDelaySec` raised from `5` to `30`. AnalyzeAll now requires explicit opt-in
- **Breaking:** Simplified `TrailServerConfig`: removed `scheduler.*` (periodicImport / memoryCore) and `memory.ingest`, and reset `schemaVersion` to `1`. **No migration is performed** from prior schemas — unknown legacy fields are silently ignored and defaults are used. Users with existing configs must either rewrite to the new `analyzeAll.*` shape or delete the file to regenerate DEFAULT_CONFIG
- **Breaking:** Consolidated memory-core pause/resume into AnalyzeAll-level (importAll + memory-core runOnce)
- **Breaking:** Renamed VS Code commands `anytime-trail.memory.{pause,resume,status}Ingest` to `anytime-trail.analyzeAll.{pause,resume,status}` (old commands removed)
- **Breaking:** Renamed HTTP endpoints `/api/memory-core/{pause,resume,status}` to `/api/analyze-all/{pause,resume,status}` (old endpoints removed)
- **Breaking:** Renamed trail-server CLI subcommands `ingest {pause,resume,status}` to `analyze-all {pause,resume,status}` (old subcommand removed)
- Added AnalyzeAllRunner that centralizes importAll → memory-core orchestration, pause/resume, and persistent ticks/lastRunAt/lastError tracking (`<TRAIL_HOME>/analyze-all-runner.json`). `memory-core-runner.json` remains for diagnostics but its paused field is no longer consulted

### Fixed

- Per-character pipe escape in feature-list summary is now forbidden (`anytime-reverse-spec`)
- `anytime-note` skill is installed at activate so users see it on first launch
- `pipeline-status.json` reader / writer kept in sync

### Removed

- **Breaking:** VS Code commands `Anytime Trail: Pause AnalyzeAll Pipeline` (`anytime-trail.analyzeAll.pause`) and `Anytime Trail: Resume AnalyzeAll Pipeline` (`anytime-trail.analyzeAll.resume`). Pause/resume remain available via HTTP API (`POST /api/analyze-all/{pause,resume}`) and `trail-server analyze-all {pause,resume}` CLI for daemon/automation use. `anytime-trail.analyzeAll.status` command stays
- **Breaking:** VS Code command `Anytime Trail: Analyze Release Code` (`anytime-trail.analyzeReleaseCode`). The underlying `runAnalyzeReleaseCodePipeline` and HTTP endpoint (`onAnalyzeReleaseCode` / `mcp-trail`'s `analyze_release_code` tool) remain functional for MCP / automation use
- **Breaking:** VS Code command `Anytime Trail: Register MCP Server to Claude Code (mcp-trail)` (`anytime-trail.registerMcpToClaudeCode`) and its helper `buildClaudeMcpAddCommand`. The clipboard-based `claude mcp add` flow is superseded by the new `Anytime Trail: Register MCP Server (write .mcp.json)` (`anytime-trail.registerMcpServer`) which writes the workspace-level `.mcp.json` directly. Users who registered via the old command can re-run the new one (and optionally `claude mcp remove mcp-trail` to drop the user-scope registration)
- `createAnalyzeAllJob` / `createPeriodicImportJob` (replaced by AnalyzeAllRunner)
- `TrailDataServer.setMemoryCoreService` (AnalyzeAllRunner hosts the service)
- Backward-compatibility shims in trail-server and vscode-trail-extension

### Security

- Hardened regex literals against polynomial backtracking (ReDoS)
- Webview message listeners verify message origin before handling events

### Trail Core (trail-core)

- Expanded `DEFAULT_ANALYZE_EXCLUDE_CONTENT`
- **Breaking:** Agent mapping moved from `trail-core` to the new `agent-core` package
- Hardened regex literals against ReDoS

### Changed

- `Anytime Trail: Analyze Code` (dashboard icon / command palette) no longer prompts for tsconfig selection when multiple `tsconfig.json` files are found. It auto-selects the shallowest one (workspace root preferred) with an info notification, matching the HTTP / MCP behavior. Use the new `Anytime Trail: Analyze Code (Pick Tsconfig)` command from the command palette to choose a specific tsconfig
- **Breaking:** Default `analyzeAll.runOnStart` flipped from `true` to `false`, and `startupDelaySec` raised from `5` to `30`. AnalyzeAll now requires explicit opt-in
- **Breaking:** Simplified `TrailServerConfig`: removed `scheduler.*` (periodicImport / memoryCore) and `memory.ingest`, and reset `schemaVersion` to `1`. **No migration is performed** from prior schemas — unknown legacy fields are silently ignored and defaults are used. Users with existing configs must either rewrite to the new `analyzeAll.*` shape or delete the file to regenerate DEFAULT_CONFIG
- **Breaking:** Consolidated memory-core pause/resume into AnalyzeAll-level (importAll + memory-core runOnce)
- **Breaking:** Renamed VS Code commands `anytime-trail.memory.{pause,resume,status}Ingest` to `anytime-trail.analyzeAll.{pause,resume,status}` (old commands removed)
- **Breaking:** Renamed HTTP endpoints `/api/memory-core/{pause,resume,status}` to `/api/analyze-all/{pause,resume,status}` (old endpoints removed)
- **Breaking:** Renamed trail-server CLI subcommands `ingest {pause,resume,status}` to `analyze-all {pause,resume,status}` (old subcommand removed)
- Added AnalyzeAllRunner that centralizes importAll → memory-core orchestration, pause/resume, and persistent ticks/lastRunAt/lastError tracking (`<TRAIL_HOME>/analyze-all-runner.json`). `memory-core-runner.json` remains for diagnostics but its paused field is no longer consulted

### Removed

- **Breaking:** VS Code commands `Anytime Trail: Pause AnalyzeAll Pipeline` (`anytime-trail.analyzeAll.pause`) and `Anytime Trail: Resume AnalyzeAll Pipeline` (`anytime-trail.analyzeAll.resume`). Pause/resume remain available via HTTP API (`POST /api/analyze-all/{pause,resume}`) and `trail-server analyze-all {pause,resume}` CLI for daemon/automation use. `anytime-trail.analyzeAll.status` command stays
- **Breaking:** VS Code command `Anytime Trail: Analyze Release Code` (`anytime-trail.analyzeReleaseCode`). The underlying `runAnalyzeReleaseCodePipeline` and HTTP endpoint (`onAnalyzeReleaseCode` / `mcp-trail`'s `analyze_release_code` tool) remain functional for MCP / automation use
- **Breaking:** VS Code command `Anytime Trail: Register MCP Server to Claude Code (mcp-trail)` (`anytime-trail.registerMcpToClaudeCode`) and its helper `buildClaudeMcpAddCommand`. The clipboard-based `claude mcp add` flow is superseded by the new `Anytime Trail: Register MCP Server (write .mcp.json)` (`anytime-trail.registerMcpServer`) which writes the workspace-level `.mcp.json` directly. Users who registered via the old command can re-run the new one (and optionally `claude mcp remove mcp-trail` to drop the user-scope registration)
- `createAnalyzeAllJob` / `createPeriodicImportJob` (replaced by AnalyzeAllRunner)
- `TrailDataServer.setMemoryCoreService` (AnalyzeAllRunner hosts the service)

## [0.19.0] - 2026-05-15

### Changed

- **Breaking:** Workspace config folder renamed from `.trail/` to `.anytime/`. Affected files: `analyze-exclude` / `dead-code-ignore` / `commit-categories.json` / `tool-categories.json` / `skill-categories.json` / `anytime-history.json`. Existing workspaces must manually rename `.trail/` to `.anytime/`
- **Breaking:** Default storage location for `trail.db`, Claude Code status files, and trace output changed from `.vscode/` to `.anytime/`. Affects empty default of `anytimeTrail.database.storagePath`, the default value of `anytimeTrail.claudeStatus.directory` (`.vscode/trail/agent-status` → `.anytime/trail/agent-status`), and trace output (`.vscode/trace` → `.anytime/trace`). Existing setups must override settings or manually relocate
- **Breaking:** Default `memory-core.db` location changed from `~/.claude/memory-core/memory-core.db` to `<workspaceRoot>/.anytime/db/memory-core.db`. The `MEMORY_CORE_DB_PATH` environment variable still takes precedence. Existing databases must be manually copied/moved
- **Breaking:** Default `TRAIL_HOME` changed from `~/.claude/trail` to `<workspaceRoot>/.anytime/trail`. `config.json` / `daemon.json` / `daemon.lock` / `memory-core-runner.json` / `pipeline-status.json` / `logs/` / `db/` all move to the new directory. The `TRAIL_HOME` environment variable still takes precedence. Existing `config.json` must be manually copied
- **Breaking:** Consolidated all runtime artifacts under `${TRAIL_HOME}`. `anytimeTrail.database.storagePath` default changed from `.anytime/db` to `.anytime/trail/db` (`${TRAIL_HOME}/db`). memory-core.db, pipeline-status.json, trace output, and hook state (session-guard / git-state) all live under `${TRAIL_HOME}/`. `.anytime-trail/metrics-thresholds.yaml` unified to `.anytime/metrics-thresholds.yaml`
- Removed `*_DB_PATH` env vars and dead `opts.dbPath` override
- `DaemonClient` now receives `workspaceRoot` explicitly; status file reads share the writer's path resolution

### Fixed

- `pipeline-status.json` reader aligned with the writer
- VS Code extensions removed `sql.js` and rely on native sqlite (Phase 4)

### Trail Core (trail-core)

- `TRAIL_HOME` 集約 — 共有 `getTrailHome` で trail 関連ストレージを解決
- `trail-db` の既定 DB ディレクトリを `<cwd>/.anytime/trail` に変更、`.anytime` を `SNAPSHOT_SKIP_DIRS` に追加
- `mcp-trail` / `memory-core` / `trail-server` を `TRAIL_HOME` 既定に整列、memory-core のフォールバック先を厳格化
- `saveCurrentGraph` の OOM 回避のため sql.js を WASM に切替

## [0.18.0] - 2026-05-08

### Fixed

- `collectAllRelFilePaths` now correctly restores CodeGraph node file extensions to `.ts`/`.tsx`
- `CodeGraphService.runAnalyze` now respects `analyze-exclude` patterns
- Importance analyzer now respects `analyze-exclude` patterns
- Extension webpack config now includes `extensionAlias` for correct TypeScript path resolution
- `noRecentChurn` recent window shortened from 90 to 30 days
- TypeScript `moduleResolution` changed to `bundler` in tsconfig

### Changed

- `.trail/analyze-exclude` is now interpreted as `.gitignore`-compatible. The auto-wrap `**/<pattern>/**` in `AnalyzePipeline` is removed; users can write `!` negation and `/dist`-style root-anchored patterns directly. `GraphDetector` now accepts an `ignore` instance
- `computeAndPersistImportance` now receives the `analyze-exclude` `Ignore` instance and applies exclusion to every SourceFile, making patterns like `__tests__/` propagate to importance analysis consistently

### Trail Core (trail-core)

- `.trail/analyze-exclude` now uses `.gitignore`-compatible syntax; `AnalyzeOptions.exclude` type changed from `string[]` to `Ignore`
- `analyze()` now shares `ts.Program` with `ImportanceAnalyzer`
- `mapFileToC4Elements` absolute path matching fixed
- `ProjectAnalyzer.getSourceFiles` now excludes `.d.ts` files
- SQLite schema: ISO 8601 + Z CHECK constraints and unified index naming added

## [0.17.0] - 2026-05-06

### Added

- Configurable backup interval via `backupIntervalDays`
- Commit import from repos listed in `anytime-history.json`
- Dead code persistence integrated into the analyze pipeline
- `/api/c4/file-analysis` and `/api/c4/function-analysis` REST endpoints
- `mcp-trail` MCP server: `TRAIL_WORKSPACE_PATH` propagation, `better-sqlite3` externalized in bundle
- `perf-report` measurement path (Phase B-1)

### Fixed

- Manual elements merged into the C4 model even when `C4Provider` is unavailable
- `analyzeExclude`: silent catch / TOCTOU / first-time exclusion miss / broken export reference
- Repo-aware commit activity indexing
- `tsc --noEmit` errors reduced from 37 to 9

### Changed

- Skill install destination moved from `~/.claude/` to `<workspace>/.claude/`
- Bundled `anytime-reverse-engineer` skill now documents how to register `mcp-trail`
- `mcp-trail` bundle externals switched to `sql.js`
- File analysis importance is persisted to the DB instead of pushed via WebSocket

### Performance

- `webpack-bundle-analyzer` introduced for the extension bundle
- SQL/perf instrumentation foundation for trail-db

### Trail Core (trail-core)

- Dead code detection (`DeadCodeSignals`, `computeDeadCodeScore`, `parseDeadCodeIgnore`)
- Cyclomatic complexity in TypeScriptAdapter; `file_analysis` / `function_analysis` tables
- `.trail/analyze-exclude` for analysis filter externalization
- `dead-code-score` MetricOverlay with color mapping
- Size metrics overlay (LOC / Files / Functions) for the C4 viewer
- WSL UTC timezone fix; renamed complexity metric overlays
- `SERVICE_CATALOG` isolated; mcp-trail bundle reduced 86%; `zod` deduped at 4.3.6
- Removed unused `release_features` / `imported_files` / `c4_models` tables

## [0.16.0] - 2026-05-04

### Added

- Agent Mapping TreeView showing Claude sessions grouped by git worktree
- Context token usage, Today summary, and filter icon in Agent Mapping panel
- AI session title display in Session TreeView
- Automatically open Trail Viewer after `analyzeCurrentCode`
- Bundle anytime-reverse-engineer skill and auto-install on activate
- `/api/c4/sequence` endpoint for C4 sequence display
- Release filter support for `/api/c4/coverage` and `/api/code-graph`
- Docs repository auto-generation from `docsPath` setting

### Fixed

- Stale session filtering at both worktree and session level
- C4 importance score display and transmission to Trail Viewer
- Code graph repo label derived from path basename

### Changed

- Commands unified to `analyze` verb: `analyzeCurrentCode`, `analyzeAll`
- AI Note command IDs unified to `AiNote` prefix; labels unified to "AI Note"
- Configuration keys reorganized into subsections
- `workspacePath` promoted to top-level setting shared by C4 and CodeGraph
- Removed: C4 model panel, Memory panel, `loadCoverage`, `regenerateCurrentCodeGraph`, `codeGraph.autoRefresh`, `codeGraph.outputDir`, `coverage.historyLimit`, `test.coverageCommand`, `test.e2eCommand`, Supabase/sync commands

### Trail Core (trail-core)

- `agentMapping` pure functions for Claude session to worktree mapping
- `SequenceAnalyzer` for C4 cross-element call extraction
- Bash `cwd` recorded as workspace path for improved worktree detection
- Fixed: worktree mappings maintained after docs changes
- Fixed: sessions from separate repos no longer mapped to main worktree
- Removed: CLI entry point and CLI-only transforms

## [0.15.0] - 2026-05-03

### Added

- F-cMap data generation and display via TrailDataServer
- L4 code element function list API endpoint
- open-file WebSocket message type and dispatch handling
- L4 file open command wiring via VS Code (`onOpenFile`)
- Trace CodeLens and `runWithTrace` command (M5)

### Fixed

- Trace tab not showing in trail viewer

### Changed

- Refactored M1-M6 trace implementation: removed duplication and improved quality

### Trail Core (trail-core)

- F-cMap color map computation for C4 graph node overlay
- DSM L4 aggregates from C4 code elements instead of raw files
- c4Mapper duplicate logic reduction

## [0.14.0] - 2026-05-02

### Added

- Sync `current_coverage` and `current_code_graphs` to Supabase via `SyncService`

### Changed

- Removed `anytimeTrail.coverage.path` configuration setting

### Fixed

- Load code graph after DB initialization instead of before
- Guard `regenerateReleaseCodeGraphs` command against missing workspace folder

### Trail Core (trail-core)

- Added `current_coverage` table and `LOC` metric for release-independent coverage snapshots
- Added CodeGraph DB persistence tables and persistence layer
- Fixed coverage sync NaN values, community summary preservation, and code graph initialization guard

## [0.13.0] - 2026-04-28

### Added

- Integrated code graph service and related HTTP/WS command handling in the extension flow

### Trail Core (trail-core)

- Added code graph pipeline (detect/extract/build/cluster/layout/query/orchestrate)
- Added code graph repository scope and exclude-pattern configuration support

## [0.12.0] - 2026-04-26

### Trail Core (trail-core)

- Added `source` column to `sessions` table to distinguish log origins

## [0.11.0] - 2026-04-26

### Fixed

- Added `/api/trail/days/:date/tool-metrics` endpoint to `TrailDataServer`

### Trail Viewer (trail-viewer)

- Timing Breakdown chart, Tool/Skill mode toggle, and TurnLaneChart in Session Timeline
- Error/CommitType bar charts replaced with side-by-side pie charts
- DORA metrics as individual overview cards
- Sub-agent lane with dominant-tool coloring; dynamic timeline height
- Removed Quality Metrics tab and several legacy chart/card components
- Performance: removed heavy queries from `getSessions`

## [0.10.0] - 2026-04-25

### Added

- `upsertCommitFiles` implementation in `PostgresTrailStore` and test fake
- Deployment frequency + quality API endpoint (`/api/deployment-frequency-quality`)
- Sync commit files to Supabase `trail_commit_files` table

### Changed

- Aggregate assistant cost per user turn with turn-based attribution
- Include tokens/LOC in metrics inputs sent to Supabase

### Fixed

- Replace `leadTimeForChanges` with `leadTimePerLoc` / `tokensPerLoc` in web-app reader
- Restrict LEAD-based token aggregation to assistant messages within range

### Performance

- Replace heavy CTE + LEAD aggregation with two simple range scans
- Push `match_confidence` filter into SQL

### Trail Core (trail-core)

- Rewrite Change Failure Rate to 168h time-window + file-overlap logic
- Add `leadTimePerLoc` (min/LOC) and `tokensPerLoc` (tokens/LOC) metrics
- Add `computeReleaseQualityTimeSeries` for stacked Release Quality chart
- Replace prompt-to-commit rate with AI first-try success rate
- Add DB indexes for productivity metrics queries

## [0.9.1] - 2026-04-24

### Changed

- Restructure README around vision and current capabilities
- Update extension icon and marketplace logo to `anytime-control-256`

### Fixed

- Path traversal vulnerabilities in `TrailDataServer` (hardened path handling)
- Add missing `touchedFiles` field to `PerAgentState` initialization

### Trail Core (trail-core)

- No changes (version aligned with extension)

## [0.9.0] - 2026-04-23

### Added

- `backupGenerations` VS Code setting: configures the number of backup generations to retain
- Manual groups persistence (Supabase, Web API, TrailDataServer, MCP)
- Group rendering, keyboard shortcuts, and `GroupLabelDialog` in Trail Viewer
- `MinimapCanvas` added to C4 tab in Trail Viewer
- MCP server for C4 model element and relationship management (`list_relationships`, `GET /api/c4/manual-relationships`)

### Trail Core (trail-core)

- Add `ManualGroup` type and service catalog icons (framework, runtime, language, GitHub, VS Code, AI)
- Extract dynamic/re-export/type import edges with metadata

## [0.8.0] - 2026-04-19

### Added

- Token budget monitoring with real-time indicator in the tab bar
- Auto-setup all Claude Code hooks (PostToolUse, Stop, etc.) on extension activate
- Session ID copy button in session list and analytics panel
- Error count column in analytics session table and session list
- Sub-agent count display in session list
- `TrailDataServer` for serving trail data over HTTP to the viewer
- `JsonlSessionReader`, `GitStateService`, `MetricsThresholdsLoader`, `SqliteSessionRepository` implementations
- Quality metrics SQL queries, REST endpoint, and reader implementations for DORA metrics

### Trail Core (trail-core)

- DORA 4 metrics: deployment frequency, lead time for changes, prompt-to-commit success rate, change failure rate
- `computeQualityMetrics` orchestrator and `getQualityMetrics` port
- `BackfillMessageCommits` use case for retroactive message-commit linking

## [0.7.0] - 2026-04-18

### Added

- Add Note treeview (moved from vscode-markdown-extension)

### Changed

- Split `storagePath` into `database.storagePath` and `claudeStatus.directory`
- Migrate `ClaudeStatusWatcher` to `vscode-common`

### Fixed

- Clear `sessionEdits` and `plannedEdits` from status file on reset

### Trail Core (trail-core)

- Introduce `trail_daily_counts` replacing `trail_daily_costs`
- Filter sync to `anytime-markdown` repository only
- Fix parameterized query in `getAllMessageToolCalls`

## [0.6.0] - 2026-04-13

### Added

- Dashboard panel with Trail Viewer button for quick access
- i18n keys for dashboard panel labels
- Log C4 analysis and trail import steps with repository name

### Changed

- Rename "Import JSONL Logs" to "Refresh Trail Data" with refresh icon
- Rename "Analyze Workspace" to "Analyze Code" with `symbol-class` icon (broader VS Code compatibility)
- Remove `c4Export` and `c4Import` commands
- Remove Trail Viewer icon from database panel

### Fixed

- Surface all repositories in C4 panel repository selector
- Persist `trail_graphs` migration result to disk

### Trail Core (trail-core)

- Introduce `IC4ModelStore` port and `fetchC4Model` service
- Replace remote sync with full wipe-and-reload strategy
- Split `trail_graphs` into `current_graphs` / `release_graphs`
- Fix `daily_costs` JST boundary aggregation and silent sync errors

## [0.5.3] - 2026-04-12

### Trail Core (trail-core)

- Fix `.gitignore` pattern that inadvertently excluded `src/c4/coverage/` source files from version control, causing CI build failure

## [0.5.2] - 2026-04-12

### Added

- `analyzeReleases`: git worktree-based release file and feature analysis
- `release_files` and `release_features` sync replacing task sync
- `/api/trail/releases` endpoint
- `resolveReleases` for release tag resolution
- `saveTrailGraph` / `getTrailGraph` DB methods
- `getTrailGraphIds` for trail graph ID listing
- `releasesAnalyzed` count in import result message

### Changed

- Removed C4 model sync from `SyncService`; C4 data now served from DB via `trail-viewer`
- Replaced `saveC4Model` call in `C4Panel` with `getTrailGraphIds`

### Fixed

- Cleanup stale worktree before `git worktree add` in `analyzeReleases`
- `releasesAnalyzed` added to early return path in `importAll`

### Trail Core (trail-core)

- Domain layer (model, schema, engine, port, reader, usecase) added
- `releases`, `release_files`, `release_features`, `trail_graphs`, `release_coverage` tables added
- `session_costs`/`daily_costs` tables added; import performance improved with batch processing

## [0.5.1] - 2026-04-11

### Added

- Memory treeview with `AiMemoryProvider` for Claude memory file management
- Memory commands and NLS labels

### Changed

- Trail icon updated (camel_trail.png)
- Dashboard changed to 2-tier hierarchy
- DB date/time unified to UTC ISO 8601 format
- Cost classification columns added; classify on import
- Last import/sync display in local timezone format

### Removed

- Git features (Changes, Graph, Timeline, SpecDocs panels) extracted to Anytime Git extension

### Fixed

- Migration failure error logging added
- syncToSupabase command implementation and sync error logging
- Multiple bugs in Trail Viewer import and display

### Trail Core (trail-core)

- `formatDate` utility for locale-aware date formatting
- Date/time display unified to local timezone

## [0.5.0] - 2026-04-09

### Added

- Remote sync command and VS Code settings for Supabase connection
- Supabase CSP configuration

### Trail Core (trail-core)

- Remote DB sync layer (SQLite → Supabase/PostgreSQL)
- Session commit stats and commit resolution queries
- Analytics fields: `totalFilesChanged`, `totalAiAssistedCommits`, `totalSessionDurationMs`

## [0.4.0] - 2026-04-08

### Added

- SQLite database for trail data storage (sql.js with sql-asm.js)
- Dashboard panel with manual JSONL import button
- Progress notification during JSONL import
- Prompts tab with skills and settings.json display
- Analytics tab with cost estimation and tool usage statistics
- Prompts API endpoint for prompt file loading

### Changed

- Viewer/import buttons moved to Dashboard title bar

### Fixed

- Recursive scan for JSONL files including subagent sessions
- Session row snake_case to camelCase conversion
- FTS5 removed in favor of LIKE search for compatibility
- sql.js loading via `__non_webpack_require__` from dist/
- TrailDatabase init runs in background to avoid blocking activation
- Filter dropdowns retain all branches/models
- `searchSessions` called on filter change

### Trail Core (trail-core)

- Version sync only (no code changes)

## [0.3.0] - 2026-04-07

### Added

- Coverage file watching with debounced monitoring (`CoverageWatcher`)
- Coverage snapshot history persistence (`CoverageHistory`)
- Coverage loading, history, and diff integration in C4 Panel
- C4 tree provider with C1-C4 level nodes
- C4 viewer in root node context menu
- Context menus and test command settings for C4 tree
- `runE2eTest` and `runCoverageTest` commands
- Auto-install Claude Code skills on activation
- L1 editing UI for standalone C4 viewer
- Manual element merge and editing handlers
- System boundary for monorepo analysis
- Analysis progress overlay
- Marquee selection and node click/double-click in C4 graph

### Changed

- C4 toolbar icons moved to context menu

### Fixed

- Set `projectRoot` on `restoreSavedModel` for coverage loading
- Watch directory instead of file for coverage detection
- tsconfig.json picker for workspace analysis
- Always open viewer on analyze command

### Trail Core (trail-core)

- Added `--format c4` option for CLI output

## [0.2.0] - 2026-04-05

### Added

- Auto-start server on C4 analyze with user confirmation
- Shared TrailLogger utility
- C4DataServer with HTTP and WebSocket
- Standalone viewer (React entry point + webpack config)
- Open standalone viewer in browser after import/analyze
- C4 model persistence and auto-load
- Tab bar for C4 Model and DSM views
- DSM canvas renderer with hit testing
- DSM commands and menu items

### Fixed

- Register empty tree view for c4Elements panel
- Send current data to new WebSocket clients on connection
- Open browser only on first import/analyze, not repeatedly
- Treat boundaries as optional in model endpoint and message

### Changed

- Remove VS Code webview, use standalone viewer only
- Extract command registrations into separate modules
- Split ChangesProvider and SpecDocsProvider into focused modules
- Replace empty catch blocks with TrailLogger output
- Replace non-null assertions with guard clauses

### Security

- Add CORS headers, WS origin check, and message type guard

### Tests

- Set up Jest infrastructure and add GitStatusParser tests
- Add C4DataServer type guard tests

### Trail Core (trail-core)

- CLI --help and parseArgs export
- EdgeExtractor O(1) lookup improvement
- ReDoS prevention

## [0.1.0] - 2026-04-04

### Added

- C4 architecture diagram viewer panel with Mermaid C4 parsing and graph-core rendering
- C4 model JSON export and Mermaid dependency export
- Highlight changed files on git graph commit select
- Open file on node click in C4 viewer
- Auto-open git repos and C4 level toggle

### Fixed

- Use .mmd extension for Mermaid export
- Exclude .vscode-test and .worktrees from C4 tsconfig list
- Increase tsconfig.json search limit to 50 for C4 analyze
- Pass deltaY directly to zoom function in C4 viewers
- Prevent webview scroll capture for C4 wheel zoom
- Bundle typescript in extension to resolve module not found

## [0.0.3] - 2026-04-01

### Fixed

- Prefix unused isDoubleClick variable in changes panel

## [0.0.2] - 2026-03-29

### Changed
- Updated extension icon image

## [0.0.1] - 2026-03-27

Initial release. Git treeview features extracted from Anytime Markdown extension.

### Added

**Repository**
- Open folders and clone repositories
- Multi-root repository support with simultaneous display
- Branch switch from context menu
- File CRUD, drag-and-drop, cut/copy/paste
- Markdown-only file filter toggle

**Changes**
- Staged / unstaged changes view per repository
- Stage, unstage, discard individual files
- Stage all, unstage all, discard all batch operations
- Commit with message dialog
- Push and sync (pull + push)
- Change count badge on sidebar
- Auto-refresh on file changes (debounced)

**Graph**
- ASCII commit graph with `git log --graph`
- Local / remote commit color indicators (blue / red)
- Branch and tag decorations
- Custom SVG icons for HEAD, branches, and commits

**Timeline**
- Per-file commit history (VS Code Git API + git command fallback)
- Compare any commit with the working copy

**Integration**
- Markdown compare mode via Anytime Markdown (optional, command-based interop)
- Fallback to VS Code standard diff editor when Anytime Markdown is not installed
- `execFileSync` for all git commands (command injection prevention)
- `--` separator for git file path arguments
