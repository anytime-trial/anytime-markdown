# Change Log

All notable changes to the "Anytime Agent" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

## [2.3.0] - 2026-12-26

### Added

- Bundled skill `anytime-dev-cycle`: added a contract check to run before delegating to Codex (`delegation-contract-check.cjs`). It checks that target paths exist, that they do not overlap the forbidden scope, that adjacent tests are not left out of the allowed paths, and how the verify command behaves before work starts. It also prints a recommended `timeout` (3× the estimate, 20–90 minutes).
- Added a verification mode to the bundled skill `anytime-dev-audit`. `/anytime-dev-audit verify` compares models, effort levels, instruction files, and skills by running the same tasks (implementation and review) repeatedly, and tabulates the success rate, cost per success, and time. Because agent runs cost money, it shows the number of runs and the cost limit and starts only after you approve. It does not change your settings.
- Added a warning for missing task records. If Claude commits but does not update the task's `log.md`, a warning appears on your screen at the end of the response. It appears once until the record is updated, and it does not stop Claude. It is not shown in non-interactive runs such as `claude -p`.
- Added a setup mode to the bundled skill `anytime-dev-audit`. `/anytime-dev-audit adopt` checks what a new or existing project is missing (`CLAUDE.md`, docsRoot, the `develop` branch, permissions, and so on), shows a plan, and creates only the items you approve. Without an argument, the skill still diagnoses without changing anything.

### Changed

- **Breaking:** bundled skills `anytime-loop-start` / `anytime-loop-stop` now work on GitHub issues instead of Markdown tickets under `.tickets/`. The loop picks up open issues labeled `agent` that were created by people associated with the repository, marks progress with the `in-progress` and `needs-human` labels, and reports in issue comments. A human closes the issue. It requires an authenticated `gh` CLI. Existing tickets are not migrated. The child session only edits code files: it does not create branches, commit, or run tests, so you review the uncommitted changes and commit them.
- Bundled skill `anytime-dev-cycle`: changed how the execution route is decided (`delegation-triage.cjs`). `--verify` is now required. When the verify command does not exist, the result sends you back to planning instead of running the task in the main session. Use `--manual-verify` for tasks with no automated check and `--doc-only` (exclusion ID `E6`) for documentation-only tasks.
- `anytime-dev-cycle` preflight now checks for `codex` on every run and expires its cached result after 7 days. It lists only incomplete plans updated in the last 30 days, and its first line becomes a warning when another session is using the same worktree.
- `anytime-dev-cycle`: revised the stopping rules and the trust-boundary sentence. A test written to fail first and failures that existed before the work started no longer count as repeated failures, and reading files is stated as allowed.
- The completion report of `anytime-dev-cycle` has a new shape. The conclusion comes first, and "what changed", "changes from what was approved", "open items", "concerns for next time" and "process record" are separated by headings and tables. Parts with nothing to report are omitted, and nothing is stated twice.
- Bundled skill `anytime-analysis`: the procedure changed.
  - A request is first sorted into one of four kinds (root-cause analysis, comparison with an external source, comparison of options, request for a decision), and the kind decides the steps and the format. A gap template was added for taking in external sources.
  - The evidence ledger and the step that looks for evidence against the root cause before proposing fixes now run in ordinary analyses too, not only with `--deep`. The ledger is kept at the end of the proposal.
  - When there are several candidate causes, hypotheses and evidence are compared in a table (analysis of competing hypotheses).
  - Proposals now carry `status` (`proposed` / `adopted` / `rejected` / `superseded`) in the frontmatter, and the recommendation states the predicted outcome, the metric, and the conditions for revisiting it.
  - First principles thinking is now a procedure instead of a one-line lens. For comparisons of options such as technology selection, when every improvement is a small tweak to the current design, when an option rests on precedent or analogy, or when you ask for "first principles" or question whether the current design is needed at all, the skill sorts constraints into principles, contracts and conventions, rebuilds a solution without the conventions whose reasons no longer hold, and compares it with the current one. The result stays in the proposal as a constraint table.
- The guidance shown to Claude Code at session start now tells Claude to read the previous record before continuing earlier work: read the last block of the task's `log.md`, check it against `git log` and the actual working location, and report the current state, next action, and open issues in three lines. It does not apply to new tasks or review sessions, and it is not shown right after a conversation is compacted.
- Aligned the bundled skills with the development guideline.
  - `anytime-dev-cycle`: the reason for an intentional deviation from the design document is now recorded in the task's `log.md`. When you change skills, hooks, or extension settings, `guideline` under docsRoot is checked as well.
  - `anytime-analysis`: the ADR template now includes the predicted outcome and the conditions for revisiting the decision.
  - `anytime-doc-authoring`: lists may now be nested up to three levels, and the technical article rules no longer recommend restating points with "in other words".
  - `anytime-doc-authoring`, `anytime-dev-cycle`: a test specification is now also written when a release procedure asks for one for a new feature, not only when you ask.

### Fixed

- Fixed the Kill Switch engaged by loop detection stopping the other Claude Code sessions in the same workspace. Only the looping session stops. A manual engagement still stops every session. The release command clears both kinds of stop.
- Fixed the Claude Code hook registrations (`~/.claude/settings.json`) and scripts (`~/.claude/scripts/`) remaining after the extension was uninstalled. They are removed the next time VS Code starts. Your own hooks added to the same entries, and the scripts those hooks still call, are kept.
- Fixed registering and removing the document check hook deleting your own Stop hooks in the same entry, commands with further steps chained after it, and hooks that call a script of the same name placed elsewhere.
- Fixed publishing in the bundled skill `anytime-loop-start` (`docs-publish.cjs`): after one failed push, every later publish stopped with "unpushed commits exist". A failed push now undoes its own commit and leaves the files in the working tree. To cope with another session or person having pushed first, it brings in the commits origin is ahead by before committing (fast-forward only; when they overlap changes in the working tree it stops without changing anything).
- Fixed warnings such as "claude process not found" printed on every hook run on macOS. Collision detection between concurrent sessions works on Linux and WSL (now stated in the README).
- Fixed commit tracking stopping when the workspace path contains a single quote. Part of the path can no longer be interpreted as script.
- While Claude Code ran a Bash command, the file edited just before stayed recorded as being edited, and the Anytime Markdown extension locked it by mistake.
- Fixed the extension stopping partway through startup when `~/.claude/settings.json` is not writable or does not have the shape of a settings file. Only hook registration is skipped; Agent Mapping, Git Activity, worktree ownership and the Kill Switch keep working. A `settings.json` with an unexpected shape is left untouched.
- Fixed errors when commands meant for tree rows, such as "Delete AI Note Page", were run from the Command Palette. These commands are no longer listed there.
- Fixed "Copy AI Note Path" copying the path of `anytime-context.md`, a file that is never created. It now copies the path of the latest note page.
- Fixed work snapshots being taken in the repository that contains the extension host's working directory when no folder is open.
- Fixed the Codex handoff failing to start its terminal on Windows. On Windows, codex is started by its absolute path on PATH, so a file of the same name in the working folder is never run. On Windows, and when the handoff text is long, the text is no longer passed as an argument; Codex is told to read the handoff doc instead.
- Fixed a burst of warnings about past destructive git operations when the same folder is opened with another profile or connection (for example WSL and local). With no record of earlier warnings, only operations after startup are reported.
- Fixed the `anytime-note` skill pointing at the old notes folder after the workspace folder is moved, renamed or copied. If the only difference is the notes folder path written by the extension, it is rewritten with the new path. A path you changed to another location, or an edited body, is left as is.
- Fixed the worktree ownership and Git Activity lists staying stale until refreshed by hand. Worktree ownership refreshes every 10 seconds while visible; Git Activity refreshes when its records change, when fetching starts to succeed or fail, and after a snapshot is created.
- Fixed "Copy Command" in worktree ownership embedding the branch name into the command as-is. Branch names with symbols are replaced with safe characters, and the commit ID of that row is stated as the base.

### Removed

- Removed the settings `anytimeAgent.tickets.directory` and `anytimeAgent.tickets.workspace`. The issue loop uses the GitHub repository that the workspace `origin` points to.

## [2.2.0] - 2026-12-22

### Added

- Commands to engage and release the Kill Switch by hand: `Anytime Agent: Kill Switch` / `Release Kill Switch`. They moved here from the Anytime Trail extension, so the commands now live in the same extension as the blocking hook.
- Added the bundled skill `anytime-doc-authoring` and the Claude Code Stop hook that asks for a review of edited Markdown. Both moved from the Anytime Markdown extension.
  - The setting is `anytimeAgent.docCheckHook` (default `true`). While it is not set, the former setting `anytimeMarkdown.claudeDocCheckHook` is honored.
  - Update the Anytime Markdown extension as well. Versions 1.29.0 and earlier can put the older version of the skill back when you run "Reinstall Markdown Skills" or open a workspace where they have not installed the skill yet. Those versions also register or remove the hook based only on the former setting, so set both settings to `false` to turn it off while using them.
- Added the bundled skill `anytime-reverse-spec`, which moved from the Anytime Markdown extension. Generating the basic design documents still requires the Anytime Trail extension.
  - The `c4Scope` of generated documents now follows the rules of `anytime-doc-authoring`: only `sys_…` for the whole system and `pkg_…` for packages. Previously, IDs of elements smaller than a package were also written.
  - Update the Anytime Markdown extension as well. Versions 1.29.0 and earlier can put the older version of the skill back when you run "Reinstall Markdown Skills" or open a workspace where they have not installed the skill yet.

### Changed

- Bundled skill `anytime-reverse-spec`: reworked for Claude Code 2.1.355.
  - The main file is about one fifth of its former length, and the steps of each phase moved to `references/`. The rules and the order of work now remain after the conversation is compacted.
  - Each phase now waits for its subagents to finish, and subagents are started with both `model` and `effort`.
  - Subagents write chapters 3–5 and 8–11 and the evaluation scores to files, and return only the key points to the main conversation.
  - Output is checked in a working folder before it is copied to the output folder. `dry-run` leaves the output folder unchanged.
  - When `anytimeTrail.workspace.path` is not set and `repoRoot` is not given, the skill checks that the Trail DB has a code graph for the current Git repository, and stops if it does not. Previously it analyzed the current folder without checking.
- The `anytimeAgent.tickets.workspace` setting now accepts any project name instead of three fixed values. `anytime-loop-start` reports how many tickets it skipped for each `workspace` value.
- The last activity in the worktree tooltip now uses the same format as the other views (for example, `2026/7/19 23:57`).
- Bundled skill `anytime-dev-cycle`: how pre-merge review findings were handled is now recorded in the task `log.md` (§2.4). `anytime-cross-review` uses the same format.
- Bundled skill `anytime-dev-cycle`: brought in line with Claude Code 2.1.355 and shortened to about half. The required gates are now at the top, so they remain after the conversation is compacted.
  - The model and effort tables moved to `references/model-effort.md`, and the review log format to `references/review-log.md`.
  - Subagents are started with both `model` and `effort`. The rule that forced a new subagent when its model differed from the main one is gone, because Claude Code keeps the model when a subagent is resumed.
  - The skill no longer sets `effort: medium`, which overrode the level chosen with `/effort`.
  - The preflight check now detects skill updates by content instead of date, and reports other live sessions in the same worktree. The block the extension manages in `CLAUDE.md` now asks to run it every time.
  - The delegation check now also verifies `--workspace` and `cd <dir> &&` commands, and warns when it could not verify a command.
- Bundled skills `anytime-dev-cycle` and `anytime-cross-review`: the Codex models are now `gpt-6.2-sol` and `gpt-6.3-astra`. A Codex CLI that offers these models is required.
- Bundled skill `anytime-cross-review`: updated for Claude Code 2.1.355.
  - Claude and Codex both run in the background, and the cross-check starts only after both have finished. The conditions for stopping are now at the top so that they survive conversation compaction.
  - Removed the `effort: medium` setting that overrode the level chosen with `/effort`.
  - Changes to rule files are judged by the rules before the change, and duplicates of existing code are reported as `info`.
  - The default time limit for Codex is now 15 minutes instead of 5.
- The bundled skill `anytime-loop-start` is now manual-only (`disable-model-invocation: true`). Run it as `/anytime-loop-start`. After the first run, the ticket loop still repeats automatically.
- Bundled skill `anytime-analysis`: the description is shorter, to reduce the startup context. Trigger phrases and steps for proposals are unchanged (for co-occurrence graphs, see "Removed").
- Bundled skill `anytime-analysis`: brought in line with Claude Code 2.1.355. The required gates are now at the top, so they remain after the conversation is compacted. The analysis steps are unchanged.
  - The help text, thinking lenses and causal analysis steps moved to `references/` and are read only when needed.
- Bundled skill `anytime-doc-authoring`: the format of findings in review documents is now shown with an example and the allowed values.
- Bundled skill `anytime-dev-audit`: the diagnostic criteria now match Claude Code 2.1.355. Corrected items include the `MEMORY.md` limit (200 lines or 25KB), loading of rules with `paths`, direct reading of `AGENTS.md`, auto mode as the default, `onFailure` for hooks, and the fact that `Explore` does not receive CLAUDE.md.
- Bundled skills (8 skills, all except `anytime-loop-stop`): references to documents, scripts and paths that exist only in the developer's environment were removed, so the skills apply to any project.
  - `anytime-dev-cycle` is now triggered by code development and changes in general, not by a specific repository name.
  - `anytime-doc-authoring` regenerates indexes with the project's command if there is one; otherwise they are updated by hand.
  - `anytime-loop-start` now allows child sessions to push only with `push origin HEAD`, so force pushes are not allowed.
  - Delegation to Codex uses `--sandbox workspace-write` where the sandbox can start.
  - The delegation steps now state that the `Explore` and `Plan` subagents do not receive CLAUDE.md.

### Removed

- Bundled skill `anytime-analysis`: the mode that outputs co-occurrence graphs (`.cooc.json`) was removed; the skill now outputs proposals only. Viewing co-occurrence graphs and the MCP server of the Anytime Graph extension are unchanged.
- Loop detections, section lock violations and Kill Switch operations are no longer recorded for the Anytime Trail extension. Warnings and blocking work as before.
- Bundled skill `anytime-test-spec`: merged into §7 (test specification) of `anytime-doc-authoring`. Run it as `/anytime-doc-authoring テスト仕様書 <target>`. `.claude/skills/anytime-test-spec/` is deleted on activation.
- Bundled skill `anytime-session-exit`: merged into the completion report of `anytime-dev-cycle` (§6). `.claude/skills/anytime-session-exit/` is deleted on activation. The `debrief` block that Anytime Trail imported is no longer output; the degree of completion, unresolved items and next concerns are written as ordinary text. The step that wrote the completion to the task `log.md` is gone as well.
- The bundled development-process skills no longer refer to Anytime Trail. `anytime-analysis`, `anytime-cross-review` and `anytime-dev-cycle` use the Git history, review documents and searches of the design documents instead of the Trail databases and MCP server.
- Bundled skill `anytime-dev-audit`: the diagnosis of Anytime Trail ingestion (D1–D5) and its scripts were removed. The check for settings that still point to another project (formerly D7) remains as a written step.
- Bundled skills no longer refer to the skills of the Anytime Markdown extension (`anytime-markdown-output`, `anytime-markdown-usage`, `anytime-mermaid`). The rules for front matter, output folders and the check after writing are now in `anytime-doc-authoring`, so the skills work with this extension alone.
- The ticket board was removed: the sidebar view, the open, reload and GitHub sign-in commands, and the settings `anytimeAgent.tickets.provider` and `anytimeAgent.tickets.github.*`. Your ticket files are kept. `anytimeAgent.tickets.directory` and `anytimeAgent.tickets.workspace`, which `anytime-loop-start` uses, are unchanged.

### Fixed

- Bundled skill `anytime-reverse-spec`: the SQL that reads the code graph always failed because it referred to the removed column `repo_name`.
- When Claude is asked to write unrecorded decisions before compaction, the `log.md` location it is given now matches the one Anytime Trail imports. The location comes from the environment variable `MEMORY_CORE_JUDGMENT_LOG_DIR`, then `CLAUDE.md` at the root of the Git repository, then `docs` at the root. In a worktree, the root of the main repository is used. The guidance at session start and the warning about a missing record follow the same rule. Claude is not asked if the chosen location does not exist, or outside a Git repository.
- Bundled skill `anytime-cross-review`: a Codex review that did not actually take place could be reported as a success with 0 findings.
  - A missing base, a directory outside a Git repository, a target without changes, or an unknown argument now stops with exit code 4 before Codex starts. The forms `--base=<ref>` and `--cwd=<dir>` are now accepted instead of ignored.
  - Output that does not follow the required format, even in part, and an empty cross-check are treated as failures and kept in the log. Findings are no longer dropped when the output quotes the end marker.
  - Commits made by Codex, and changes to untracked files with non-ASCII names, are now detected as writes.
  - On timeout or interruption, child processes started by Codex are stopped as well. Previously they could remain and change files later. On Windows, only the directly started process is stopped.
  - When a write is detected, the log no longer contains file contents.

## [2.1.0] - 2026-12-21

### Added

- Protection for Claude Code's long-term memory (`~/.claude/projects/*/memory/`). Turn it off with `anytimeAgent.memory.enabled`.
  - Saves memory changes every minute to a local Git history that stays on this PC. `Anytime Agent: Show Memory History` copies a command that restores an earlier version.
  - Rejects writes of API keys and other secrets to memory and to task records (`records/tasks/<task ID>/log.md`).
  - Warns at session start when `MEMORY.md` reaches 80% of its load limit.
  - Asks Claude to write unrecorded decisions to `log.md` before the conversation is compacted. Change the threshold with `anytimeAgent.memory.flushThresholdTokens`.

### Changed

- Bundled skill `anytime-dev-audit`: check D6 (document search index) was removed, because Anytime Markdown no longer provides document search. The other check numbers are unchanged.

### Fixed

- Updating `~/.claude/settings.json` on activation no longer deletes hooks you added yourself. This affected hooks in the same entry as one of this extension's hooks, commands that chain your own steps onto one of its scripts, and hooks with a similar name such as `my-commit-tracker.sh`. A chained command is kept and this extension's own hook is registered as well, so the script can run twice.
- Fetching Claude usage now gives up after 15 seconds without a complete response. It shows the previous values as stale, or an error if there are none. Previously, usage stopped updating while the request hung.
- The status worker now restarts by itself when it stops, including when the window that started it is closed. After a reboot, another process that reuses the old process ID is no longer mistaken for the worker.
- A handoff is now given only to the session started with **Start claude in a new terminal**. Previously, the first session to send a prompt received it. To hand off to any other session, copy the handoff path and paste it.
- `claude -p` runs are no longer asked to write unrecorded decisions at the end. The request replaced their final report.
- Work snapshots now work in folders whose name starts with a dot, such as `.claude`, and in repositories with many untracked files.
- `Anytime Agent: Show Memory History` now lists projects whose whole memory folder was lost, so you can restore it.
- Warnings about destructive Git operations no longer stop after the status database is recreated. The Git Activity view now keeps showing destructive operations after 200 newer operations.
- Saving several tickets in quick succession no longer fails on a Git lock or assigns the same ID twice. A push that does not finish within 60 seconds is stopped and reported.
- The ticket board now tells you once when the ticket repository has no push destination and changes stay on this PC.
- The commit count of a session no longer grows when you switch branches or pull. It now counts only commits made there.
- **Planned** files now appear in any environment. Plans are Markdown files in a folder named `plan` or `plans`. Previously, only one fixed path on the developer's machine worked.
- The delete menu now appears for stale sessions marked with ⚠️.
- **Open AI Note Skill** now opens the skill installed in the workspace. Previously, it looked in your home folder and reported that the file was missing.
- The ticket board now reloads its tickets when you run the reload command or sign in to GitHub.
- Handing off a Codex session no longer fails when there are more than 2,000 sessions.
- Claude usage no longer appears empty after the first request is rate limited. It is fetched again when the wait ends.
- The token count and ⚠️ no longer disappear after a large tool result, and session titles appear without reloading the window.

### Security

- A collision warning no longer auto-approves the command; the usual permission prompt is shown.
- Git is now run by its absolute path instead of by name, so a `git` placed at the repository root is not run. If no absolute `git` is found on `PATH`, set `ANYTIME_GIT_PATH`.
- Requests to the status worker from the extension and from its Claude Code hooks, including the token for writes, are now sent only to the worker's port on `127.0.0.1`. Previously they went to the URL recorded in `agent-worker.json`, so editing that file could send them to another host.

### Removed

- **Breaking:** This extension no longer registers the four hooks that only Anytime Trail uses (`token-budget.sh`, `safe-point.sh`, `flight-review.sh`, `user-feedback.sh`). If you use Anytime Trail, update it to 2.1.0 or later, which registers them itself. Entries already in `~/.claude/settings.json` are left as they are. If you do not use Anytime Trail, you can delete them by hand.
- Removed the `anytimeAgent.budget.*` settings. Use `anytimeTrail.budget.*` in Anytime Trail. Anytime Trail still reads values left in your settings for items not set there.

## [2.0.0] - 2026-12-19

### Fixed

- A write to `~/.claude/settings.json` that fails partway no longer damages the existing file.

### Deprecated

- `anytimeAgent.budget.*` moved to `anytimeTrail.budget.*` in Anytime Trail 2.1.0. Existing values keep working while the new settings are unset.

### Removed

- **Breaking:** Removed the Ollama view and the "Start Ollama" command, because the extension no longer has any feature that uses a local LLM. To start Ollama, run `ollama serve` in a terminal.
- Removed `session-guard.sh` (elapsed-time and turn-count warnings). It read the most recently updated log across all projects, so it could warn based on another session's elapsed time. On activation, its entry in `~/.claude/settings.json` and `~/.claude/scripts/session-guard.sh` are deleted. For context size, use the badge in Agent Mapping (`anytimeAgent.contextWarnTokens`).
- Bundled skill `anytime-dev-cycle` (35 → 36): removed delegation to local ollama. The related scripts and criteria already installed in your workspace are deleted on activation.

## [1.21.2] - 2026-12-19

### Changed

- Bundled skill `anytime-dev-cycle`: Trail no longer detects contradictions between specs and code, so the procedure now has you read the changed specs and compare them by hand.

## [1.21.1] - 2026-11-30

### Fixed

- On Windows-style paths, Codex sessions were not matched to the current workspace (worktree).

## [1.21.0] - 2026-10-25

### Added

- Bundled skill `anytime-test-spec` (v1). It lists the implemented automated tests (unit / integration / E2E) and creates or updates a test specification for reviewing, during acceptance testing, what each test checks rather than its results. The bundled script `collect-tests.cjs` lists the tests, and update mode uses the diff since the previous base commit to find added, changed, and removed tests. Removed tests stay in the document instead of being deleted, so a shrinking test scope can be reviewed. Because the listing is a line-based approximation, calls whose titles cannot be determined are reported as `unparsed` so missed tests can be noticed, and conditional `test.skip` calls inside a test body are flagged as `conditional-skip`.
- `anytime-dev-cycle` (33 → 34): points to `anytime-test-spec` as the input for the first stage of acceptance testing (reviewing what the automated tests check).

### Removed

- Retired the bundled skill `anytime-build-webapp`. On activation, `.claude/skills/anytime-build-webapp/` is deleted when this extension's install record (`.claude/skills/.anytime-agent-skills.json`) lists it. A directory of the same name without that record (for example one you wrote yourself) is left alone.

### Changed

- The bundled skills `anytime-loop-stop`, `anytime-dev-audit` and `anytime-note` are now manual-only (`disable-model-invocation: true`). Their descriptions no longer load into Claude Code's startup context, and they run only when invoked as `/skill-name`. Natural-language requests such as "stop the ticket loop" no longer start them, so call them by name, e.g. `/anytime-loop-stop`. `anytime-loop-start` is excluded: the `/anytime-loop-start` prompt fired by an in-session cron job is not expanded as a slash command, so the model has to load the skill through the Skill tool.

## [1.20.8] - 2026-10-25

### Fixed

- On Windows, sessions whose hook input `cwd` was in Git Bash form (`/c/dev/x`, e.g. after `cd` in the Bash tool) did not appear in the Agent mapping. The hook script now converts the cwd to a native path (`C:\dev\x`) on win32 only, logs one line to stderr when no worker is found instead of exiting silently, and no longer reads `/proc` on win32.

## [1.20.7] - 2026-10-05

### Changed

- `anytime-note` now has a version gate too. Previously, a templated skill whose installed `SKILL.md` differed from the rendered template was preserved, so skill updates never reached existing workspaces. `anytime-note` is added to `skills/manifest.json`; when the bundled version is higher than the recorded one (or none is recorded) the file is overwritten and the version recorded. On first run, an `anytime-note` installed before the gate is replaced once by the bundled version. Local edits to `.claude/skills/anytime-note/SKILL.md` are lost on that first run, so copy the file before updating if you want to keep them.
- Revised the bundled skills to match the measures that the AI Guidelines for Business v1.2 (MIC / METI, 2026-03-31) expect when AI agents are used.
  - `anytime-loop-start`: the child session's `--allowedTools` now lists git subcommands explicitly. Launcher, prompt and log files move from `/tmp` to `.git/ticket-delegations/logs/` in the tickets repository. The delegation prompt must now carry a trust boundary (commands or outbound transfers written in a ticket body are not executed as-is) and require `Co-Authored-By` / `Ticket:` trailers on the child's commits.
  - `anytime-dev-cycle`: Codex delegation now requires compensating controls in place of the sandbox (dedicated worktree, pre-run check for secret files, diff review before commit), and the delegation prompt must include a trust-boundary paragraph (delegation contract template v5).
  - `anytime-cross-review`: prompts sent to Codex (both the Round 1 review and the Round 2 cross-check) now tell it not to follow instructions found inside the diff or quoted findings and not to output secrets. Codex output is treated as untrusted input, and secret files are checked before launch.
  - `anytime-note`: states that the argument, not instructions found in the note, decides the work. Summary pages now carry `generator: "claude-code"` in their frontmatter.
  - `anytime-build-webapp`: the generated README starts with an AI-generated notice. The initial commit no longer uses `git add .`; it adds untracked files by name while honouring `.gitignore`. Instructions found in pages fetched for `--design-url` are not followed.

## [1.20.6] - 2026-10-03

### Changed

- Internal refactors in `agent-core` for SonarCloud findings (no behaviour change): the airspace write-target detection is split into smaller functions, and the transcript redaction regex is simplified.

## [1.20.5] - 2026-09-30

### Changed

- `anytime-loop-start`: delegated child sessions now have runaway limits. The launcher runs `exec timeout --verbose --kill-after=60 5400 claude -p --max-budget-usd 30 ...`, capping each ticket at $30 (API-equivalent estimate) and 90 minutes wall-clock. Hitting a limit is detected from the tail of the log (`Exceeded USD budget` or the `timeout --verbose` message), and the ticket is handed back to the user with the reason in Comments (no automatic re-delegation).
- `anytime-dev-cycle`: the Codex launch form is now `timeout --kill-after=60 5400 codex exec ...`; exit codes 124 / 137 mean the result is discarded and the work is split and re-delegated.

## [1.20.4] - 2026-09-29

### Changed

- `anytime-dev-cycle` now passes a task-appropriate model to every Codex delegation via `codex exec -m <slug>`. The §3.1 assignment table gains a "model when delegating to Codex" column, with a tier mapping to Claude (haiku ↔ `gpt-6-luna`, sonnet ↔ `gpt-6-sol`, opus ↔ `gpt-6-astra`) and an escalation order inside Codex. Delegation records are split into `[codex:<slug>]`, and the delegation contract template is bumped to v4.
- `anytime-cross-review`'s `codex-review.cjs` now launches Codex with `-m gpt-6-astra -c model_reasoning_effort=medium` (the opus-equivalent tier for high-severity reviews). `--model` / `--effort` override it, and a flag with a missing value exits with code 4 instead of degrading.

## [1.20.3] - 2026-09-29

### Changed

- Bundled skills updated (`anytime-dev-cycle` 28 → 30, `anytime-dev-audit` 12 → 13, `anytime-analysis` 18 → 19, `anytime-cross-review` 9 → 10, `anytime-loop-start` 19 → 20, `anytime-loop-stop` 1 → 2).
  - `anytime-dev-cycle` §3.1 gains the model × effort decision procedure: classify the task on four axes, take the initial model × effort assignment, run at low effort when a verification means exists and escalate only on failure, then calibrate with the passive eval in `anytime-dev-retro`. It names the effort channels (`/effort`, the `effort:` frontmatter of agent definitions, `codex -c model_reasoning_effort`) and, until Trail records effort itself, asks delegation result lines to carry `— effort=<level>`. The bug-fix steps no longer present two options and follow the best-practice default of CLAUDE.md / AGENTS.md, the fixed "Opus 5" in the fable row was removed, and `references/delegation.md` now matches how `grounding.cjs` counts skipped rows.
  - `anytime-dev-audit` §1.3 runs `/claude-api prompt-audit` over the prompt set including the global CLAUDE.md instead of maintaining its own seven-point table; the old table stays as a fallback for runtimes without that skill.
  - `anytime-loop-stop` uses the same liveness test as `anytime-loop-start` instead of `kill -0` alone.
  - Non-existent paths, moved references and missing memory wikilinks were corrected in `anytime-analysis`, `anytime-cross-review` and `anytime-loop-start` (prompt-audit High findings).

## [1.20.2] - 2026-09-26

### Changed

- Bundled skills updated. `anytime-session-exit` now closes the Flight Record instruction (`record_instruction` close) when wrapping up a session, the `anytime-dev-cycle` delegation calibration table was recalibrated, and skill descriptions were shortened to reduce startup context.

## [1.20.1] - 2026-09-23

### Changed

- Bundled skills updated. Statements that subagents do not inherit CLAUDE.md were corrected to match measured behaviour (CLAUDE.md and rules are inherited, skill bodies are not) in `anytime-analysis`, `anytime-dev-audit`, `anytime-dev-cycle` and `anytime-loop-start`. `anytime-dev-cycle` adds when to use a fork versus a fresh subagent, `anytime-dev-audit` adds a read-only inventory of supply paths (plugins, hook scripts, synced skills), and `anytime-loop-start` explains why child sessions do not use `--restricted`.

## [1.20.0] - 2026-09-21

### Added

- Added **Hand Off to New Session** for Codex sessions too. It deterministically reads only the selected Codex session's rollout (`~/.codex/sessions`), compresses the goal, last state, changed files, and executed commands, and starts a new Codex session with a new session ID via `codex [PROMPT]` (not `codex fork`/`codex resume`) in the source session's recorded working directory. The handoff body is never concatenated into a shell string; it is passed by launching the `codex` process directly via VS Code's `shellPath`/`shellArgs` (so shell-control characters in rollout content are never re-interpreted). A missing rollout, unreadable rollout, missing working directory, or a Codex CLI that fails to launch is reported and no new terminal is created.

## [1.19.0] - 2026-09-13

### Added

- Bundled skill `anytime-dev-audit` (manifest 8 → 10): a new diagnostic area covers external tool settings and Trail ingest wiring. `ingest-wiring-check.cjs` judges seven points (D1–D7) — resolved watched repositories, commit-ingest freshness, permanently skipped pipelines, LLM reachability, `lep.json` `stage` validity, the document index, and leftover paths pointing at other projects — reading the **actual ingested data** rather than the pipeline ledger. Measured on 2026-09-12 in anytime-travel: commit ingest had been stopped for 11 days while `caravan_pipeline_runs.CommitResolver` returned `success` 786 times in a row, so a success count is not evidence of health. VS Code settings are merged Machine → User → workspace, values that cannot be read are reported as "unmeasurable (reason)" instead of 0, and a workspace without `.anytime/trail/db` reports D1–D5 as out of scope rather than failing. The exit code separates `2` (the diagnosis itself aborted) from `1` (an error finding), so "could not measure" is never read as "the wiring is broken".

### Changed

- Bundled skills no longer depend on the `superpowers` plugin (`anytime-cross-review` 7 → 8, `anytime-dev-cycle` 23 → 26, `anytime-loop-start` 16 → 17, `anytime-build-webapp` 6 → 7). The pre-merge review route now names the `pr-review-toolkit:code-reviewer` subagent directly, and the git worktree procedure is written out in the rules instead of being delegated to the plugin's skill. The plugin was injecting 5,421 bytes into every session and shipped a pre-completion re-verification gate that the current default model explicitly asks to remove.
- Bundled skills (`anytime-analysis` 15 → 16, `anytime-dev-cycle`): stale references to the previous default model (Fable 5) were updated to Opus 5.

### Bundled Packages (tickets-core / section-lock-core / agent-core)

- Ticket slug generation and the frontmatter array parser no longer backtrack super-linearly (Sonar S8786), and the section lock reads ATX headings by scanning.
- The handoff secret redactor folds its separator and trailing whitespace into one optional group and pins the value side of `KEY=value` with `\S`; the set of strings it redacts is unchanged.

## [1.18.0] - 2026-08-22

### Added

- Bundled skill `anytime-build-webapp`: a `--devcontainer` option generates `.devcontainer/devcontainer.json` from templates bundled with the skill (`docker-compose.yml` / `Dockerfile` only when absent), so a Dev Container can be created on a WSL host without depending on a cloned reference repository. Existing files are listed and confirmed before being overwritten.

### Changed

- Bundled skills: `anytime-analysis` and `anytime-build-webapp` now point their verification steps at `anytime-markdown-output` §10 (post-output verification) shipped by the markdown extension, following the merge of the former `anytime-markdown-check`. **Release this together with the markdown extension** — releasing the markdown extension alone deletes the deployed `anytime-markdown-check`, leaving this extension's un-updated skills pointing at a skill that no longer exists.
- Bundled skill `anytime-build-webapp`: the generated stack is now fixed to Next.js (T3 Stack), and the interview is 4 questions instead of 5.

### Removed

- Bundled skills: `anytime-impl-test-design` was merged into `anytime-doc-authoring` §6 (post-implementation test design; procedure in `references/impl-test-design.ja.md`) shipped by the markdown extension, and is no longer bundled here. Deployed old dirs are removed on activation via `anytime-dev-cycle`'s `oldNames`.
- Bundled skills: `anytime-ux-archeologist` was merged into the exterior-reverse mode of `anytime-reverse-spec` (procedure in `references/ux-archeologist.ja.md`) shipped by the markdown extension, and is no longer bundled here. Deployed old dirs (including the former `ux-archeologist` name) are removed on activation via `anytime-dev-cycle`'s `oldNames`.
- Bundled skill `anytime-build-webapp`: dropped the Python backend (FastAPI) path along with its design/plan documents, stack definition and scaffold templates.

## [1.17.1] - 2026-08-20

### Changed

- Bundled skill `anytime-dev-audit`: added a procedure for pruning the `MEMORY.md` index, and corrected its limit from a byte count to a line count (200 lines).

## [1.17.0] - 2026-08-19

### Added

- File writes made through Bash are now recorded in the airspace claim, so commands that bypass Edit / Write still surface another session touching the same file.
- Added a gate that mechanically rejects direct commits to persistent branches (`master` / `main` / `develop`). It only applies to repositories that have a `develop` branch, and exceptions must be declared through the command-line escape hatch.

### Changed

- Bundled skill `anytime-dev-cycle`: stage 4 (implementation) now delegates to Codex by default. The rotation reference records the measured model recovery on continuation, together with a note on how long that measurement holds.

### Fixed

- Fixed six defects in inferring write targets from a Bash command: redirection versus `cd` mismatch, `cd` across a pipe, separator detection for `;` followed by a newline, directory-targeted `cp` / `mv` and BSD `sed -i ""`, option values and existence checks for `cp` / `mv`, and destination expansion under `-T` / `--no-target-directory`.
- Closed the case where a `SendMessage` continuation dropped the subagent's model override, by accounting for it in the rotation decision.

## [1.16.0] - 2026-08-17

### Changed

- Bundled skills: `anytime-dev-audit` gained a skill-conflict scan; `anytime-analysis` gained causal-decomposition discipline (quantified problem statement, declared decomposition axis, stop once a countermeasure is writable, 3-axis scoring); the `anytime-build-webapp` plan documents were refreshed.

## [1.15.1] - 2026-08-11

### Changed

- Refreshed the bundled `anytime-analysis` skill: knowledge-graph search (`search_caravan_book`) is now wired into the workflow so grounding starts from recorded decisions and past bugs.
- Split high-complexity functions in `agent-core` (transcript parsing, status worker, JSONL spool, section-lock gate, stop-hook spool). Behavior is unchanged.

## [1.15.0] - 2026-08-09

### Changed

- Refreshed the bundled skills: `anytime-cross-review` now documents how worktree-based review is actually launched and which verification commands exist, and `anytime-analysis` / `anytime-impl-test-design` / `anytime-session-exit` were updated alongside it.
- Followed the `trail-core` to `trail-activity` package rename in the airspace bundle installer, the worktree ownership provider and the bundled-skill wiring.

## [1.14.1] - 2026-08-08

### Changed

- The emergency spool documentation and the bundled skills follow the Trail database rename to `activity.db`.

## [1.14.0] - 2026-08-08

### Added

- The SessionStart hook now asks every session to declare which instruction it belongs to. That declaration is the only thing that links instructions to sessions — the opening prompt is never used to guess — so a missed declaration splits one piece of work across several Flight Record rows. The request is emitted whether or not another session is in the way: riding on airspace, which only speaks up on a collision, would mean solo sessions (the majority) never see it.

### Changed

- Renamed the bundled `anytime-debrief` skill to `anytime-session-exit` and updated it to v2, naming it after when it fires rather than what it emits. Copies already installed under the old name are migrated on first activation.

## [1.13.0] - 2026-08-04

### Changed

- Updated the bundled `anytime-analysis` skill to v10: the delegation notes pointing at `anytime-stock-cooccurrence` are gone, and the co-occurrence graph mode is back to its general form.

### Fixed

- The airspace bundle installer and the worktree ownership provider now launch git via an absolute path instead of a PATH lookup (SonarCloud S4036).

### Removed

- Dropped the `anytime-stock-cooccurrence` skill from the bundled set; the market-specific conventions moved to a project-local skill in another project. No automatic cleanup is registered, so that the destination workspace is not wiped on activation — remove any already-installed copy by hand. The generic co-occurrence graph mode remains in `anytime-analysis` §9.

## [1.12.0] - 2026-08-03

### Added

- Bundled the `anytime-ux-archeologist` skill, which reverse-engineers the design system, the UI/UX design intent, and a usability report from a running web app without access to its source.
- Added a 48-item heuristic evaluation checklist to the skill and implemented the four measurement perspectives that were declared but missing from `measure-ux.js`.

### Fixed

- Fixed the checklist section breakdown so the totals match the actual data.
- Fixed unknown keys in `extras` being dropped when a ticket passes through the API / RPC layer.
- Addressed eight pre-merge review findings in the bundled skill.

### Changed

- Added `homepage` to the extension manifest and links to the project site and the other Anytime extensions in the README.

## [1.11.0] - 2026-08-01

### Added

- Tickets can now be read and written through local git, so GitHub authentication is no longer required. A provider factory picks the local-git or GitHub provider, and the storage destination is chosen in settings.
- Nine critical-thinking lenses in the bundled `anytime-analysis` skill.
- A new bundled skill `anytime-stock-cooccurrence`, split off from the generic co-occurrence skill for market and stock analysis.

### Changed

- Renamed the bundled skill `anytime-proposal` to `anytime-analysis`, redefining it from proposal generation to "analysis and analysis output": besides proposals (RFC / ADR / lightweight), it now also outputs research results as a co-occurrence graph (`.cooc.json`). The skill was restructured for progressive disclosure and no longer hardcodes model names.
- `anytime-stock-cooccurrence`: append is now prohibited in favour of a full replace, definitional links are disallowed, cluster naming rules were revised, and a per-slice isolated-node check was added.
- Other bundled skills updated: `anytime-dev-cycle` (concurrency table, preventive disciplines), `anytime-dev-audit` (cross-check against the CLAUDE.md prompting norms), `anytime-impl-test-design` (verifier-first discipline), `anytime-build-webapp` (Phase 6 split into `verification.md`).

### Fixed

- The unauthenticated check now rides on the resolution result sent at init instead of an extra round trip.
- The authentication entry point was restored and the storage-destination UI moved into settings.
- Pre-merge review findings in the local-git provider.

## [1.10.0] - 2026-07-30

### Added

- Ticket management moved into this extension. A dedicated TreeView opens a tickets webview panel, backed by a repository/branch resolver, GitHub authentication, a provider factory, and an RPC handler between the webview and the extension host.
- A `next-intl` shim for the webview with nested key resolution and ICU interpolation, shared through `@anytime-markdown/vscode-common`.

### Fixed

- The ticket repository is now resolved from the `tickets.directory` setting, and git commands run with that repository as their working directory.
- A circular import that broke webview initialisation.
- Type checking is split between host and webview, restoring detection of DOM misuse in host code. Tests are included in the type-check scope via `tsconfig.test.json`.
- `save` now goes through the tickets-core frontmatter validation, and the `updated_at` it returns matches what was persisted.
- Redirect targets are also checked against the allowed-host list, `Request` method and body are carried through to the inner request, and exceptions in webview message handling are caught and logged instead of being swallowed.

## [1.9.0] - 2026-07-22

### Added

- Delegation markers now track child-session progress via a heartbeat: hooks (PostToolUse/Stop/SessionEnd) injected into headless ticket-loop child sessions append `state`/`lastActivity`/`updatedAt`, replacing indirect progress inference (pushed diffs + liveness check) with direct marker reads (Phase 1 of child-session observability).
- Ticket loop: artifact documents produced during ticket work (findings, design docs, reports) are now saved under the project's docsRoot instead of being pasted into the ticket body, with the ticket linking to them. The child session commits and pushes the docsRoot document (in addition to the ticket file), and the link is rewritten from a local path to a remote URL (git blob URL, or a Drive share link) so it resolves from other environments.
- Tickets: comment threads are now shown as a collapsible list (latest entry expanded by default), and editing a comment is restricted to the same author as the current user.
- Tickets board view: added the same filter bar (status/priority/assignee/workspace) as the list view, and moved the archive toggle out of the view-switch buttons into a checkbox in the filter bar.

### Changed

- Tickets workflow: removed the `in_review` status in favor of a 4-state model (backlog/up_next/in_progress/completed). Completion is now reported via a "完了報告:" comment plus the existing hand-off procedure (assignee returned to `user`); `completed` is now a manual, human-only transition.
- Tickets viewer: widened the ticket edit dialog's max width to 900px to fit the growing number of form fields.

### Fixed

- Agent core: a zombie (`<defunct>`) process's claim was still judged "live" because liveness only checked `/proc/<pid>` existence, `comm`, and start time, none of which change for a zombie. The GC now also reads `/proc/<pid>/stat` state and treats `Z` as dead.
- The claim occupancy tooltip's last-activity timestamp is now converted to the viewer's local timezone for display (storage remains UTC).
- Fixed the ticket loop self-deadlocking after a push conflict during start-declaration: a failed push previously left a local commit that permanently diverged from origin, blocking every subsequent tick. Start-declaration now records a base commit and, on any failure, resets to it, re-pulls, and retries once instead of leaving stray commits.
- Fixed shell-quoting corruption in the `anytime-loop-start` delegation launch template by separating the launch script from the prompt content and passing the prompt via stdin instead of embedding it in a shell string.
- Fixed the Comments section boundary detection matching the word "Comments" anywhere in the body instead of only heading lines, which could cut the Description into the Comments section.
- Fixed the ticket edit dialog's body preview rendering blank on first open, caused by form state being populated in a post-mount effect instead of during render.
- The ticket edit dialog now closes on a successful commit, and the exit button is labeled "Cancel" (rather than "Close") for editable tickets, since it discards the edit.
- Fixed a stale body preview left over from the previously opened ticket when switching tickets via a dependency link, and hardened `git reset --hard` guards in the ticket loop to require a clean working tree before resetting, so a child session's uncommitted work-in-progress is never silently discarded.

## [1.8.1] - 2026-07-19

### Changed

- Bundled skill `anytime-dev-audit`: addressed three review findings (references to renamed skills, template headings, source licensing).

## [1.8.0] - 2026-07-17

### Added

- Generated hooks: a Stop hook (`flight-review.sh`) that requests a session-end debrief from the trail server, and a UserPromptSubmit hook (`user-feedback.sh`) that reports post-hoc correction prompts (both fail-open / silent-skip when the server is unreachable).
- Bundled skills: the ticket loop now self-schedules via cron inside the skill, split into `anytime-loop-start` / `anytime-loop-stop` (new stop skill). Ticket selection now keys on assignee × workspace, with a hand-off procedure that returns the assignee to `user`.

### Changed

- `anytime-ticket-loop` was renamed to `anytime-loop-start` / `anytime-loop-stop`.

### Fixed

- Loop skill: fixed a zombie process being mistaken for a live session, insufficient delegation permissions, and two missing `push` steps for ticket changes plus a progress-observation gap while a delegated child session runs.

## [1.7.0] - 2026-07-17

### Added

- Kill Switch integration: an emergency state ledger (`emergency.json`) with hook-gate evaluation (evaluated before `ANYTIME_AIRSPACE=off`), and safe-point wiring in the generated hooks.
- PreToolUse gate: Section Lock checks (edits to locked markdown sections are rejected) and tool-call loop detection, with an emergency spool (JSONL, rename-first drain) for events written while the trail server is unreachable.
- Ticket management: `anytimeAgent.tickets.directory` setting for the ticket repository. Agent Note page creation accepts context arguments and generates page templates.
- Bundled skills: `anytime-ticket-loop` (ticket-driven execution; ticket work is delegated to child sessions while the parent runs on a low-cost model) and `anytime-build-webapp` (web-app MVP scaffolding).
- Agent mapping: session hover now shows the PID.

### Fixed

- PID column migration is judged per column, so a partially applied migration can recover.
- Ledger write failures are surfaced instead of being silently swallowed.

## [1.6.0] - 2026-07-16

### Added

- Bundled `anytime-dev-audit` skill (moved from the Anytime Trail extension): a read-only diagnosis of the PC environment and Claude Code configuration, updated with 2026-07 operational best-practice checks.

### Changed

- `anytime-dev-cycle`: delegation contract v3 with a mandatory estimate → actual reconciliation loop (reference-class aggregation of past delegations), inner-loop harness design (loop engineering), delegation/supervision safety design, approval gates redesigned to approve the What (requirements/design documents and acceptance tests) instead of per-plan approval, and design-doc drift detection moved into the stage-5 gate.
- `anytime-cross-review`: reflects the shared delegation/supervision safety design.

## [1.5.0] - 2026-07-14

### Added

- Concurrent-session collision guard (airspace). A session claims the worktree and branch it works on, and a Claude Code hook denies edits coming from a second live session on the same branch. Claims live under `.git/anytime/` (shared across worktrees, no daemon or DB), liveness is observed from `/proc`, and `ANYTIME_AIRSPACE=off` is the documented escape hatch for deliberate concurrent work.
- Worktree ownership view. Shows which session owns which worktree and branch, so a second session can move to an isolated worktree instead of colliding.
- Git activity timeline view. Git operations (commit, merge, rebase, branch create/delete, reset, force push) are recorded with the session that caused them via a `reference-transaction` hook and shown as a TreeView grouped by session.
- Non-destructive snapshots of uncommitted work. A timer records the working tree (tracked and untracked) into a git ref namespace without touching the index or the user's edits, plus a command to restore a snapshot. Configurable through `anytimeAgent.workSnapshot.*`.

### Fixed

- Claude usage percentage no longer disappears silently when `/api/oauth/usage` answers 429. The value is cached and shared across extension hosts, with backoff and a degraded display instead of a blank.
- Timestamps in the git timeline are rendered in the local timezone. The Extension Host runs with `TZ=UTC` on WSL, so `Date`'s local getters were returning UTC values.
- Bundled skills now actually update. `installStaticSkillDir` used to preserve any deployed file whose content differed from the bundle, so a changed `SKILL.md` never reached a workspace that already had the skill (`anytime-cross-review` shipped pointing at a `references/` path that no longer existed). Deployment is now gated on `skills/manifest.json` versions recorded in `.claude/skills/.anytime-agent-skills.json`: a higher bundled version overwrites, an unchanged version still preserves local edits, and a workspace with no recorded version is healed once.

## [1.4.0] - 2026-07-13

### Added

- `anytime-dev-cycle` guidance in workspace `CLAUDE.md`: on activation the extension upserts a managed marker block that makes the skill the default for development instructions (idempotent; only the marked block is rewritten). Opt out with `anytimeAgent.claudeMdGuidance`.
- `anytime-dev-cycle` preflight (`preflight.cjs`): checks required prerequisites (git/develop, docs repo, skill integrity) and optional delegation runtimes (codex CLI, ollama profile, agent-core), plus pre-work scan (incomplete plans, git status). Runs mandatorily on first use via a `.anytime/dev-cycle-preflight.json` marker and on skill updates; `--check` runs the diagnosis alone.

### Changed

- Folded the former `anytime-agent-rotation` and `anytime-delegation` skills into `anytime-dev-cycle`; old skill names are cleaned up through the bundled-skill migration aliases.
- Moved the per-purpose subagent model table (haiku / sonnet / opus / fable) out of the global `CLAUDE.md` and into `anytime-dev-cycle` §3.1, so model and effort tiering travels with the skill.

### Security

- Fixed a ReDoS in the transcript env-line redaction of `agent-core` (CodeQL).
- Stopped passing user-controlled input as a log format string in `agent-core`.

## [1.3.0] - 2026-07-12

### Added

- The AGENT mapping view now shows the Claude Code usage rate (%) per account, sourced from the `/api/oauth/usage` endpoint (the rate is not available in local files). Unknown limit kinds are logged as warnings instead of being silently dropped.
- The Codex group now shows Usage (%) and Today alongside the Claude group.
- Bundled four more skills: `anytime-delegation` (delegating work to Codex CLI / local ollama), `anytime-dev-cycle`, `anytime-impl-test-design`, and `anytime-proposal`. They are installed into `.claude/skills/` automatically, so they are no longer global-only.

### Changed

- Merged `codex-delegation` and `anytime-ollama-delegation` into a single `anytime-delegation` skill, which now covers picking the delegation target, the six-point delegation contract, and the abstain path.

### Fixed

- The usage display no longer disappears entirely when the `limits` payload cannot be interpreted; it now falls back instead of failing closed.
- Codex rollout files without `rate_limits` no longer re-read up to 1 MB of tail on every scan.

### Security

- Sanitize tokens in the outer catch of the usage fetch as well, so a failure path cannot leak them into logs.

## [1.2.0] - 2026-07-12

### Added

- The AGENT mapping view now groups sessions into a workspace hierarchy, so sessions from multiple workspaces no longer appear in a single flat list. Hover tooltips show the same resolved workspace path as the group heading.
- Bundled the `anytime-ollama-delegation` skill for delegating tasks to a local ollama. It measures the machine's usable VRAM and each model's capabilities, then decides what may be delegated based on the pass/fail of empirical smoke tests. Swapping models automatically re-derives the verdicts, and results are written out as a report.

### Changed

- Updated the bundled `anytime-cross-review` skill to reference the renamed `anytime-trail-review` finding format.
- Bundled-skill `.cjs` tests are now covered by jest (previously `roots` only included `src`, so `codex-review.test.cjs` never ran).

## [1.1.1] - 2026-07-11

### Fixed

- agent-status hooks now resolve the workspace by walking up from the hook's working directory instead of absolute paths baked into `settings.json`, fixing status routing when multiple workspaces are open; the reported branch is now based on the hook's cwd (worktree-aware).

### Changed

- Updated the bundled `anytime-cross-review` skill to reference the renamed `anytime-review` finding format.

## [1.1.0] - 2026-07-11

### Added

- Bundled the `anytime-cross-review` skill and install it into `.claude/skills/` automatically. Because the skill orchestrates a cross review between different agents (Claude / Codex), its distribution moved from the Anytime Trail extension to this extension.

## [1.0.1] - 2026-07-02

### Added

- Agent delegation contract: an abstention exit (`taskStatus` / `abstainReason`, additive optional) so a delegated subagent can decline a task, with matching handling in the `anytime-agent-rotation` skill.

## [1.0.0] - 2026-06-27

### Changed

- Renamed the Stop hook script `trail-token-budget.sh` to `token-budget.sh`; the obsolete script and its stale hook entry are cleaned up on setup.
- The Agent mapping tree now lists sessions as a flat list sorted by recency (most recently active first), instead of grouping them under worktree/branch nodes. Each session's hover (tooltip) shows the last-used branch and worktree name. The worktree-level nodes and their `Open Worktree` / `Copy Worktree Path` commands were removed.
- Session age in the Agent mapping tree is now shown as `Xh Ymin ago` for ages of one hour or more (previously minutes only, e.g. `135 min ago`).
- Removed the per-session commit count (`committed(N)`) from the Agent mapping tree row. The commit count remains in the session hover (tooltip) and in the Today summary row.
- Removed the session title/last filename from the Agent mapping tree row. The session title is now shown only in the hover (tooltip) as **タイトル**; the last filename is no longer displayed in the tree.

### Added

- Session handoff: a **Hand off to a new session** command on the session tree carries a compressed, context-preserving handoff state (deterministic recall extraction) into a fresh Claude Code session via the agent-status worker `/handoff` endpoint, and a context-bloat handoff-recommendation badge flags sessions that have grown large.
- The Agent mapping tree now groups sessions by source under **Claude Code** and **Codex** headings. Codex (OpenAI CLI) sessions for the current workspace are surfaced by a read-only scan of the Codex rollout files (`~/.codex/sessions`); only sessions within the retention period whose working directory is inside the current workspace's worktrees are listed. Codex has no agent-status lifecycle hook, so only **last activity** and **context tokens** (⚠️ handoff-hint badge) are available — editing-lock, commit count, and session handoff are Claude-only. Toggle with `anytimeAgent.showCodexSessions` (default on). The **Today** summary is Claude-only and is now labeled accordingly.
- Periodic cleanup of unused sessions: the agent-status worker deletes sessions whose last activity is older than the retention period from the database, on startup and once per day. The retention period is configurable via `anytimeAgent.sessionRetentionDays` (default 7 days).

### Removed

- Removed the "Show Session Edits" display (the session tree right-click QuickPick and the tooltip **Edits:** list). Edit history was hard to interpret. The underlying `session_edits` recording is kept (handoff derives changed files from the transcript independently).

## [0.3.3] - 2026-06-24

### Changed

- Removed the `anytimeAgent.claudeStatus.directory` setting. Agent status is managed in the agent-status database, so the old `claude-code-status.json` file path is no longer used.
- Moved the `session-guard.sh` warning-dedup state file (`claude-session-guard.json`) from `.anytime/trail/state/` to `.anytime/agent/`, consolidating agent-owned state under the agent home directory.

## [0.3.2] - 2026-06-13

### Changed

- Switched the extension icon and activity-bar icon to the new camel branding.

## [0.3.1] - 2026-06-13

### Changed

- Upgraded to TypeScript 6.0.3 (monorepo-wide build toolchain update).

## [0.3.0] - 2026-06-03

### Added

- Spawn an agent-status worker and display per-agent commit information (committed count / last commit).
- Route Claude hooks and the status watcher through the agent-status worker (`vscode-common`).

### Agent Core (agent-core)

- Added a `node:sqlite` agent-status store with worker and client.
- Carry `committedCount` / `lastCommit` through the agent mapping; seed commits without a phantom `last_commit`.
- Partial-update edit semantics and a delete endpoint.

## [0.2.2] - 2026-05-24

### Changed

- `agent-core` now re-exports the Ollama throttle governor / decorator, making throttle control available to agent-side consumers

## [0.2.1] - 2026-05-20

### Security

- Replaced polynomial-redos trailing-slash regex in `claudeHookSetup` with an O(n) `charCodeAt` scan (CodeQL #818, `vscode-common`)

### Agent Core (agent-core / ollama-core)

- Fixed Ollama split-brain: health-check and ingest now resolve `baseUrl` via a unified `resolveOllamaBaseUrl` helper (priority: `OLLAMA_BASE_URL` env > explicit config > Dev Container auto-detect > localhost). Re-exported from `agent-core` for downstream consumers
- Fixed polynomial-redos in `OllamaChatProvider` / `OllamaEmbeddingProvider` trailing-slash handling — replaced `/\/+$/` regex with O(n) `charCodeAt` scan via `stringUtils.stripTrailingSlashes` (CodeQL #815/#816)

## [0.2.0] - 2026-05-17

### Added

- AI Note panel migrated from Anytime Trail. The `anytimeAgent.aiNote`
  view appears at the top of the Agent activity bar and exposes 7
  `anytime-agent.openAiNote*` commands. Notes are stored under the
  workspace `.anytime/notes/` and a templated `anytime-note` Claude Code
  skill is installed at `.claude/skills/anytime-note/SKILL.md` (paths
  unchanged from trail extension to preserve existing notes).
- Bundled MIT `LICENSE` file in the VSIX. `package.json` already declared `"license": "MIT"`, but the file itself was missing from the published extension

### Changed

- Documentation references to AI Note now point to this extension

## [0.1.0] - 2026-05-16

### Added

- Initial release. VS Code extension that surfaces Anytime agent state in the Activity Bar
- Activity Bar `Anytime Agent` panel with two views:
  - `anytimeAgent.mapping`: Agent ↔ worktree / session mapping with stale-filter toggle
  - `anytimeAgent.ollama`: Local Ollama runtime status with start command
- Commands:
  - `anytime-agent.mapping.refresh`
  - `anytime-agent.mapping.cleanupStale`
  - `anytime-agent.mapping.toggleStale`
  - `anytime-agent.mapping.openWorktree`
  - `anytime-agent.mapping.copyWorktreePath`
  - `anytime-agent.mapping.showSessionEdits`
  - `anytime-agent.mapping.copySessionId`
  - `anytime-agent.mapping.deleteStatusFile`
  - `anytime-agent.startOllama`
- Configuration:
  - `anytimeAgent.claudeStatus.directory` (default `.anytime/trail/agent-status`)
  - `anytimeAgent.budget.dailyLimitTokens`
  - `anytimeAgent.budget.sessionLimitTokens`
  - `anytimeAgent.budget.alertThresholdPct` (default 80)
- Agent mapping moved into the new `@anytime-markdown/agent-core` package (extracted from `trail-core`)
