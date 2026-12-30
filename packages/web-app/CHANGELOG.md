# Changelog

All notable changes to `@anytime-markdown/web-app` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

## [0.62.4] - 2026-12-30

### Changed

- Updated `next` to 16.5.3 to pick up the Next.js December 2026 security release.

## [0.62.3] - 2026-12-28

### Removed

- Removed the "将来対応" (roadmap) section of Anytime Trail from the landing page.

### Fixed

- Saving to GitHub no longer overwrites a commit that someone else made after you opened the file. A conflict dialog is shown, and the file is overwritten only if you choose to.
- Text written while connected to GitHub without selecting a file is no longer lost on reload or when another tab is opened.
- Edits made while a save to GitHub or Google Drive is in progress are kept as unsaved changes.
- Reopening a file right after saving it to GitHub no longer returns the old content.
- Text such as `a<b` no longer causes the text after it to be dropped on load. Tags written as text, such as `&lt;b&gt;`, stay text.
- Saving no longer rewrites the content of code blocks. Blocks fenced with `~~~`, blocks that contain shorter fences, and unclosed blocks are handled as code. A block whose content includes a fence line is saved with a longer fence.
- Zero-width characters in the original text are no longer removed on save.
- A `\` followed by `n` in a comment, as in `C:\new`, no longer turns into a line break when the file is reopened.

## [0.62.2] - 2026-12-27

### Changed

- "Clear Screen" in the editor context menu now asks for confirmation before clearing.

### Fixed

- Typing `/markdownAll` in the slash command menu now finds the full feature template. The welcome document mentioned it, but it did not match.
- The Markdown section of the landing page showed a document loading error. It now displays the bundled template.
- Documents with CRLF line endings no longer show lines containing only `\` in place of blank lines and code block lines. Pasted text no longer keeps CR characters.
- Image annotations and GIF settings were not loaded when a document was opened in the editor.
- Math and PlantUML previews now work with screen readers: formulas have a name, and the button that allows loading PlantUML can be reached. In read-only views, previews that overflow their frame can be scrolled with the keyboard.

## [0.62.1] - 2026-12-26

### Fixed

- `/trail` returned 404 on the production site instead of redirecting to <https://trail.anytime-trial.com/>.

## [0.62.0] - 2026-12-26

### Added

- The Trail sections of the press page embed the Anytime Trail viewer again, now served from <https://trail.anytime-trial.com/>, with buttons for the viewer, the Marketplace and the GitHub repository. The footer links to the viewer too.
- `/trail` and `/en/trail` redirect to <https://trail.anytime-trial.com/>.

## [0.61.0] - 2026-12-26

### Removed

- Removed these screens. Their URLs now return 404:
  - Trail viewer (`/trail`)
  - Trace viewer (`/report/trace`)
  - Graph editor (`/graph`)
  - Co-occurrence network (`/cooccurrence`)
  - Genealogy diagram (`/diagram`). The genealogy fence preview in the Markdown editor is still available.
  - Database viewer (`/database`)
  - Spreadsheet editor (`/sheet`)
- Removed the APIs behind the Trail and trace viewers: `/api/trail`, `/api/trace`, `/api/c4`, `/api/code-graph`, `/api/docs-index`, `/api/defect-risk`, `/api/hotspot` and `/api/temporal-coupling`.
- Removed the embedded Trail viewer and the footer link to `/trail` from the press page. The Trail sections now link to the Marketplace.
- These environment variables are no longer used: `NEXT_PUBLIC_SHOW_GRAPH`, `NEXT_PUBLIC_SHOW_DIAGRAM`, `NEXT_PUBLIC_SHOW_SHEET`, `NEXT_PUBLIC_SHOW_UNLIMITED`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

### Changed

- The architecture page no longer lists the Trail, Agent, Database and trace packages, which were moved to other repositories or removed. The three extensions still appear by name.
- The privacy page no longer mentions the backend service used only by the Trail viewer.
- The Agent link on the press page now points to the `anytime-agent` repository.

### CI/CD

- The VS Code extensions are now published to the Marketplace with Trusted Publishing (OIDC) instead of a personal access token.

## [0.60.0] - 2026-12-26

### Changed

- Pictures on the press page are now laid out as newspaper figures: a thin-ruled frame with a running figure number and caption below. The Agent screenshot is shown as a halftone print.

### Removed

- Removed the task completion rate (`taskCompletionRate`) from the Trail viewer cards and the quality metrics API (`/api/trail/quality-metrics`).
- Removed the discontinued `tickets-core` and `.tickets/*.md` from the diagram on the architecture page.

### Security

- Screen mocks (`screenmock`) no longer let elements other than plain links (image maps and SVG links) navigate the frame to external pages.

## [0.59.0] - 2026-12-22

### Removed

- Removed the ticket board page `/tickets` and its APIs (`/api/tickets`, `/api/github/tickets`).
- Removed adding and editing elements, relationships and groups in the C4 diagram, together with the APIs (`/api/c4/manual-*`). The C4 diagram now shows only the results of code analysis.

## [0.58.3] - 2026-12-21

### Security

- The SSRF guard now checks the IP address at connection time, which prevents DNS rebinding.
- Images are served so that scripts in SVG files do not run, and image links in documents resolve correctly.
- Writes through the C4 manual-edit API now require server-side authentication.
- The GitHub Contents proxy can no longer be redirected to other GitHub APIs.
- Links in report bodies that start with C0 control characters before `javascript:` are now blocked.
- JSON-LD can no longer be closed early by `</script>` in its content.

### Fixed

- Basic authentication credentials are split at the first colon, so passwords containing `:` work.
- Document and report lists are no longer cut off at 1,000 items.
- When fetching through CloudFront fails, the content is read from S3 instead.
- Overwriting or uploading a folder no longer loses documents or their placement. Hidden files in an uploaded folder are no longer sent.
- If creating a playlist fails partway, including on a network error while adding items, the partial playlist is removed.
- Aborting or cancelling a compressed response is now passed on to the body and the socket.
- Braces in Mermaid explanations are escaped for ICU messages.

## [0.58.2] - 2026-12-19

### Changed

- Removed the Ollama entry from the architecture diagram at `/architecture`.

## [0.58.1] - 2026-12-19

### Changed

- Removed the retired `review-agent` from the architecture diagram.

## [0.58.0] - 2026-11-30

### Added

- `/docs/edit` can upload individual files into an existing folder or the root (multiple selection, allowed extensions only).

### Fixed

- Markdown uploaded to the root in `/docs/edit` did not appear in the file list and could not be placed into a category.

### Changed

- CI: tests of 13 packages that were not run in CI now run in `coverage-remaining`, and the gate that detects tests not run in CI no longer misses cases.
- CI: path-conversion tests also run on the Windows runner.
- CI: SonarCloud receives the version of the latest release commit as `projectVersion`, so the new-code baseline advances with each release.

### Security

- Updated `next` to 16.4.6 and `@serwist/next` / `serwist` to 9.5.15 to resolve published advisories.
- To clear `npm audit` (moderate), updated `hono` to 4.13.23, `@hono/node-server` to 2.1.11, `qs` to 6.17.1, `typescript-eslint` to 8.74.0 and `eslint-plugin-sonarjs` to 4.2.3. `glob` (14.0.6) and `minimatch` (11.0.9, with `brace-expansion` 5.1.2 beneath it) are forced through overrides.

## [0.57.1] - 2026-10-25

### Changed

- The development process diagram on the landing page now overlays the test execution policy: the automated test scope is defined up front, verification runs every defined test, and acceptance testing is split into two stages (reviewing what the automated tests check, then user testing). Failed acceptance or missing tests return to the design documents.
- Shortened the diagram's `aria-label`; the detailed description is linked from the `figcaption` via `aria-describedby`.

## [0.57.0] - 2026-10-25

### Added

- Test status page (`/test-status`), linked from the landing page colophon. It shows the unit test results of every package and the status of each test means defined by the test execution policy. The data is a static snapshot generated by `npm run data:test-status` (jest `--json` per package, with CI execution judged from `ci.yml`) and committed; the page makes no runtime network requests. The run date and target commit are displayed so a stale snapshot is noticeable. Packages that timed out, failed to start or have no jest config are counted as "could not run" instead of being reported as passing.

### Security

- Updated `next` to 16.4.3 (unauthenticated remote code execution in the Image Optimization API with SVG files), `dompurify` to 3.4.17, `zod` to 4.6.7 (also pinned via overrides, since `@serwist/build` requires a vulnerable 4.6.5), and the overridden transitive dependencies `undici` 7.30.1, `body-parser` 2.4.0, `fast-uri` 3.1.9, `ip-address` 10.7.5 and `serialize-javascript` 7.1.4.

## [0.56.4] - 2026-10-11

### Changed

- CI: the Daily Build Check runs the axe accessibility ratchet (`e2e/a11y.spec.ts`) on chromium only. The baseline `a11y-baseline.json` is pinned to chromium results, and firefox / webkit reported different violations (`select-name`, `aria-prohibited-attr`) that kept the daily build red since 2026-09-29. The build job timeout is raised from 30 to 45 minutes so the e2e step is no longer cancelled; both rules are guarded by regression tests.

## [0.56.3] - 2026-10-11

### Security

- Updated dependencies flagged by `npm audit`: `prosemirror-view` 1.42.6 (paste XSS), `handlebars` 4.7.10, `proxy-addr` 2.0.8, `source-map-js` 1.2.2, `sharp` 0.35.5, `dompurify` 3.4.16.

## [0.56.2] - 2026-10-03

### Changed

- Internal refactors for SonarCloud findings (no behaviour change): the accessibility ratchet is split into smaller functions, the NextAuth `jwt` callback returns from a single place, and fire-and-forget promises are marked with `void`. Picks up markdown-editor 1.26.1 and graph-core 1.3.3.

## [0.56.1] - 2026-09-29

### Fixed

- Headings in the editor's `professional` preset were rendered in monospace (picks up markdown-editor 1.25.2).

### Security

- Updated `markdown-it` to 14.3.2 (GHSA-253c-mchw-3w2r: quadratic paths with `linkify: true` could block the event loop on large input).

## [0.56.0] - 2026-09-29

### Changed

- The development process diagram on the press page names the skill behind each loop: `anytime-dev-cycle` under loop A, `anytime-dev-retro` under loop C, and `production-release` on the production release step. Loop C was renamed from "Health and incidents" to "Retrospective", and the approval step in loop A now reads "Approve the requirements and specs (human)". The figure label follows the new names.

### Fixed

- The Anytime Agent icon in the development process section of the landing page matches the extension's current icon. The page kept pointing at the previous image after the extension icon was replaced. The image is served at 48 px, the size needed for a 24 px display at DPR 2.

### Security

- The overrides for `ip-address` (10.4.0 → 10.7.2) and `undici` (7.30.0, added) resolve the moderate advisories that failed the CI audit gate (GHSA-rpw4-54j3-4h4q, GHSA-2vr4-cq9g-pvrc, GHSA-3wwx-pv8p-q78v). Both are transitive dependencies: `ip-address` through `express-rate-limit`, `undici` through `wrangler` / `miniflare`. The low advisory in esbuild stays outside the gate.

## [0.55.0] - 2026-09-28

### Added

- Accessibility gates in the development cycle. eslint-plugin-jsx-a11y runs on `**/*.tsx`, and an E2E test scans 13 main pages with @axe-core/playwright for WCAG 2.x A/AA and ratchets against `e2e/a11y-baseline.json` (only increases fail; `A11Y_UPDATE_BASELINE=1` shrinks the baseline and `A11Y_BASELINE_SEED=1` adds new pages).

### Changed

- The 92 pre-existing axe violations in the baseline are down to 0. The press vermilion and grey were adjusted to a contrast of at least 5.2:1 (hue preserved), the MarkdownGuide topic links use the MUI Link colours, and the editor body and the graph-viewer icon buttons have aria-labels.
- Loading state is synchronised through data-state / aria-busy (MarkdownViewer / EditBody / GitHubRepoBrowser / TicketsRepoDialog / editor loading).
- The graph canvas has role=img and an aria-label.

### Security

- Content written by others or fetched from outside (SSR HTML of S3 articles and the body of the interactive viewer) carries the trust-boundary attribute `data-untrusted-content`. The boundary covers the content node only, not first-party UI such as the toolbar.

## [0.54.1] - 2026-09-23

### Security

- mermaid updated from 11.15.0 to 11.17.2.
- The `npm audit` threshold in CI and the daily build was raised from critical to moderate; the critical threshold let moderate advisories in hono, mermaid and qs through. The six advisories it found (hono, mermaid, @humanfs/node, qs, postcss-selector-parser) are resolved. The remaining low advisory in esbuild (Windows dev server only; the fix is a breaking update) is outside the gate.

## [0.54.0] - 2026-09-22

### Added

- The `/timeline` filter buttons now include "Insights", and pressing one switches what the page shows rather than only filtering releases. Insights used to sit in a permanent section below the filter, so the same page carried content inside and outside the filter and a reader could not tell which part was the current result. "All" shows both tracks, "Claude Code" / "Models" narrow the releases, "Insights" shows the insight track alone. `KindFilter` / `KIND_FILTERS` were renamed to `TrackFilter` / `TRACK_FILTERS`, since "all" no longer means "every release kind".

### Changed

- Insights are ordered newest first within a theme, matching the release timeline on the same page. The generated `insights.json` stays ascending — it is a deterministic artifact the dataset tests compare against — so only `buildThemeTracks` decides the reading direction. The coverage range still reads oldest-to-newest, and the 20-item paging now starts from the most recent, making "go further back" the explicit action.

### Fixed

- Switching tracks no longer discards the other track's state. `{showRelease && ...}` unmounted the track, so the four insight states (category filter, theme open/closed, paging) and the open release cards reset on every switch, while the parent's "high impact only" toggle survived — a switch that remembered the toggle but forgot everything the reader had opened. Both tracks are now always rendered and hidden with `hidden`, which also removes them from the accessibility tree.
- Visibility is decided by an exhaustive `TRACK_VISIBILITY` map instead of `track !== 'insight'`. The negated form defaulted a newly added filter value to showing releases, which surfaced as "no releases match" with nothing failing type checks or tests.

## [0.53.0] - 2026-09-22

### Added

- `/timeline` gained a second track for insights. The release timeline only picked releases out of the research reports, so insights that are not tied to a release — operating practices, technology trends, new vocabulary, ecosystem shifts — had no chronology anywhere. 1,011 items were extracted from all 157 reports (132 daily, 25 weekly), normalised to 994 and grouped into 29 themes. It follows the same derived pipeline as the release timeline (raw JSON extracted by hand, normalised deterministically by a script, imported by the page), because reading report bodies at runtime is impossible: docsRoot is a separate repository the production runtime cannot reach. Theme ids are restricted to a fixed dictionary and normalisation throws on an unknown id, so a typo cannot quietly create a one-item theme.
- Backfilled the release timeline with 44 CLI versions (2.1.225 - 2.1.278) and 2 models covering 2026-08-08 to 2026-09-19. Daily research had stopped on 2026-08-07 and weekly on 2026-08-01, leaving the timeline cut off at v2.1.224; a gap in a timeline is indistinguishable from "that release never happened", so the entries were taken directly from primary sources (the official changelog and Anthropic announcements) rather than waiting for the reports to resume.

### Changed

- The release timeline list is ordered newest first. Reaching the latest release previously meant scrolling past 144 entries. The reordering happens in the view (`groupByMonthDescending`); the generated `releases.json` stays ascending because it is a deterministic artifact that `releaseTimelineDataset` tests compare against. The cadence bar chart stays ascending as well, since a horizontal bar chart reads left to right in time.

### Fixed

- Insight IDs no longer collide and merge unrelated insights. `insightId` was built with `title.replace(/[^a-z0-9]+/g, '-')`, which drops non-ASCII, so Japanese titles collapsed to their leading ASCII word: two different insights published on the same day both became `2026-04-26-claude-md` and `mergeEntries` folded them into one without a warning. Measured, 12 ids had swallowed 15 distinct titles, publishing entries whose title and summary described different facts. The merge key is now the full title — matching the condition `mergeEntries` and the README already declared ("same day, same title") — and the displayed id always carries a hash.

## [0.52.0] - 2026-09-21

### Added

- Added the genealogy diagram screens (`/[locale]/diagram`): a viewer and editor for `*.diagram.json` built on `diagram-core` / `diagram-viewer`, linked from the Colophon footer behind `NEXT_PUBLIC_SHOW_DIAGRAM=1`. The page declares `robots: index=false` because it is an internal tool, and the flag keeps "not indexed, yet reachable from the production footer" from becoming a contradiction with no way to hide it.

### Changed

- Report article bodies are now rendered on the server. The body came from a `next/dynamic` viewer with `ssr: false`, so the served HTML held only a spinner: measured in production, `/report/<slug>` returned 183 visible characters and 0 `h2`, and 199 of the 235 sitemap URLs (85%) were effectively empty pages. The Markdown is now converted to HTML server-side with `marked` (already a dependency — no package was added) and shown until the interactive viewer takes over. A local production build measured 183 → 10,571 characters, 0 → 12 `h2` and 0 → 17 links. Raw HTML is escaped rather than elementized and `href` / `src` are restricted to http, https, mailto and relative URLs, because DOMPurify cannot run without a server DOM.
- The body Markdown, which nothing rendered any more, was dropped from the RSC payload (tens of KB per article).

### Fixed

- The SSR path now resolves relative image URLs through the same `transformMarkdownImageUrls` the client fetch path uses. Only the server HTML's `<img src>` had been resolved against the article URL and 404'd, and hydration replaced it, so the fault was invisible from the browser.
- URL sanitizing no longer strips every whitespace character. Only the tab / LF / CR that browsers ignore anywhere are dropped and the rest is percent-encoded, so `/report/a b` no longer silently becomes `/report/ab`.
- The body-fetch `catch` no longer discards the error. With a static body on screen the failure degrades to a warning, so swallowing it made "body visible but the interactive viewer never started" permanent and traceless; the key, path and stack are now logged.

## [0.51.1] - 2026-09-13

### Fixed

- Character trims that backtracked super-linearly (Sonar S8786) were replaced by a shared `trimChars` helper: cooccurrence export filenames, docs image URLs, release timeline entry ids and the web import proxy base URL. The helper throws when given more than one character, so a mistaken call fails instead of silently doing nothing.
- The note graph frontmatter parser pins its value boundary with `\S` in the `to:` / `type:` lines.
- Modal dialogs move their key handler from the `role="dialog"` paper to the `role="presentation"` backdrop, so a non-interactive role no longer carries a JSX key handler (Sonar S6847) while the React propagation order that lets inner handlers claim ESC first is preserved.

### Bundled Packages (tickets-core / cms-core)

- `slugifyTitle` trims hyphens by scanning instead of `/^-+|-+$/g`, and the ticket frontmatter array parser pins its item boundary with `\S`.
- The Google Drive base64url encoder strips trailing `=` by scanning instead of `/=+$/`.

### Security

- `next` 16.2.12 → 16.3.5. This clears two unauthenticated RCE advisories (Windows-hosted servers, and the Image Optimization API when AVIF files are used; fixed in >= 16.3.3) and with them all 5 critical findings reported by `npm audit`.
- `sharp` 0.35.3 → 0.35.4 (libheif advisories), `@xmldom/xmldom` 0.9.10 → 0.9.12, and `browserslist` pinned to 4.28.9 through the root overrides — three high findings that a patch-level bump resolves.

## [0.51.0] - 2026-09-05

### Added

- Search metadata is now emitted per locale. The shared layout switched from a static `metadata` constant to `generateMetadata`, so title / description / OpenGraph and the JSON-LD `description` + `inLanguage` follow the requested locale instead of always being English. Unsupported locales are rounded to the default via `toLocale`.
- Press landing page: `meta.title` / `meta.description` moved into the press i18n resources, so the top page returns Japanese metadata for Japanese search queries.

### Removed

- `SITE_DESCRIPTION`: the backward-compatible alias became dead code once every reference moved to the ja/en `SITE_DESCRIPTIONS` map.

## [0.50.0] - 2026-09-01

### Added

- `/architecture`: added S3 and Google Drive to the external services layer and moved the entry point to the header.
- `/architecture`: nodes now carry brand / technology icons. The 14 brand marks are extracted from simple-icons (CC0-1.0) into a generated module (only what is used; the full package is never bundled) and drawn in `currentColor` as `aria-hidden` decoration, so dark marks such as GitHub and Ollama stay visible in dark mode. Nodes whose mark simple-icons removed (Amazon S3, VS Code) fall back to the design system's semantic MUI icons.
- Press landing page: a section introducing the road-map app (travel.anytime-trial.com) directly under GITHUB · TRENDING, with a live iframe preview (inert, sandboxed) and an "open the app" CTA. The preview domain is added to the CSP `frame-src` and covered by a middleware regression test.

### Changed

- `THIRD-PARTY-NOTICES.md` generation now scans `*.generated.ts` under each package's `src` for a `// vendored-from: <pkg>@<version> (<license>) <url>` marker, so code vendored into generated sources (simple-icons) appears in the shipped notices instead of being silently absent.

## [0.49.0] - 2026-08-25

### Added

- New `/architecture` page: a system architecture diagram of the anytime-markdown workspace, drawn as layer bands with flow connectors from a declarative model (`architectureModel.ts`), localized in ja/en.

### Changed

- Press page colophon now links to `/architecture`.

## [0.48.1] - 2026-08-20

### Changed

- Replaced the Anytime Control image with the icon design shared with the Anytime Trail extension.

## [0.48.0] - 2026-08-17

### Added

- `/timeline`: a Claude Code release timeline page. Release cards and a cadence chart read a normalized `releases.json` dataset that `scripts/build-release-timeline.ts` builds from the raw monthly sources; the route is registered in the sitemap and robots rules.
- A test that fails when `releases.json` drifts from the raw sources it is generated from.

### Changed

- Renamed the timeline link in the press Dispatch section to "Claude Code リリース年表".

### Fixed

- Addressed pre-merge review findings (7 warnings) and accessibility gaps in the timeline components.

## [0.47.1] - 2026-08-11

### Fixed

- Addressed pre-merge review findings in the GitHub tickets route and `githubAuth`, and split a high-complexity function there. Behavior is unchanged.

## [0.47.0] - 2026-08-09

### Changed

- Followed the Trail database rename across the analysis APIs: C4 (model / DSM / releases / coverage / complexity / call-hierarchy / file-analysis), code-graph (query / explain), hotspot, defect-risk, temporal-coupling, docs-index and the Trail quality metrics routes now read the `activity_`-prefixed tables in `activity.db`.
- The Trail viewer page follows the same rename.

## [0.46.1] - 2026-08-08

### Changed

- The C4 file / function analysis APIs no longer query release-scoped analysis. A non-`current` tag returns empty before any Supabase round trip, so it no longer spends egress on a table that has been dropped.

## [0.46.0] - 2026-08-04

### Added

- Three roadmap items that were missing from the landing page: runtime call tracing, self-diagnosis of decision quality, and drift detection between design boundaries and implementation structure.
- Tests for previously uncovered Route Handlers and the rendering engine.

### Changed

- Reconciled the roadmap's implementation status against measurements taken on 2026-08-03.
- Aligned the SonarCloud coverage scope with reality, and added CI detection for tests that are never collected.

### Removed

- The two news sections on the landing page and their dedicated APIs (`/api/news`, `/api/news/wsj`).

## [0.45.0] - 2026-08-03

### Added

- Added long-tail landing pages for individual Markdown notations under `/markdown`.
- Added server-rendered explanation, usage, and FAQ sections to `/markdown`.

### Changed

- The locale is now decided by the URL, with English pages served under `/en`.
- Consolidated the site name and the title format into a single source.
- `robots.txt` and the sitemap now derive their public routes from one source.

### Fixed

- Fixed the SEO metadata so articles have an indexable path: hreflang no longer points every locale at `/`, the sitemap no longer advertises routes without a page, and the canonical URL is no longer fixed to the first page.
- Fixed soft 404s under `[locale]`, which returned HTTP 200 for missing routes.
- Restored public assets (`/icon.svg`, `/images/**`) that started returning 404 after the middleware matcher exclusion gap.
- Added an `h1` to the explanation section and stopped the background from scrolling while a modal is open.
- The `press` APIs now return 503 instead of hiding a fetch failure behind a 200.
- An unset `GUARDIAN_API_KEY` is no longer reported as an upstream outage.
- Fixed unknown keys in `extras` being dropped when a ticket passes through the API / RPC layer.

## [0.44.0] - 2026-08-01

### Changed

- Follows the renamed editor packages (`markdown-editor` / `markdown-rich-editor`) and their new subpath surface.
- graph-viewer's vanilla UI components were migrated to `@anytime-markdown/ui-core`.

### Removed

- The `/mindmap` page, along with the `mindmap-viewer` package and its wiring.

### Fixed

- The cooccurrence page's mount no longer freezes on stale theme and locale values.
- The co-occurrence filter slider no longer collapses its step to 0 when the range is narrow.
- On high-DPI displays the OZ canvas no longer overflows and covers the right panel.

## [0.43.0] - 2026-07-30

### Changed

- The tickets screen moved to `TicketsGateway` injection, with the data path extracted behind that abstraction and `useTickets` taking a gateway.

### Fixed

- The process section of the press landing page no longer stays in two columns at phone widths. The variant's base declaration was written after the media query, so at the same specificity it won and cancelled the narrow-width collapse.

### Tests

- Added a real-browser regression test for the cooccurrence viewer's panel height distribution, and stopped the responsive layout check from failing open on non-width `@media` queries.

## [0.42.0] - 2026-07-22

### Added

- New `/cooccurrence` page for viewing co-occurrence networks, with live theme and locale reflection (the existing `/graph` page is unchanged).
- Landing page (press) Dispatch section now links to `/cooccurrence`, gated behind the existing `NEXT_PUBLIC_SHOW_GRAPH` flag shared with `/graph` and `/mindmap`.
- Landing page Development Process section now includes a caravan-themed relationship diagram connecting the agent, the three VS Code extensions, the design docs, and the product.
- GitHub `.md`/`.markdown` blob links inside ticket details and comments now open in the Markdown editor's review mode (`/markdown?gh=...&mode=review`) instead of navigating away; unauthenticated users are redirected to sign-in and automatically resume afterward.

### Changed

- press: traffic-light window-frame constants shared via `constants.ts` instead of being duplicated across components.

### Fixed

- `fetchFileContent` no longer silently returns an empty string on non-2xx GitHub API responses; errors now propagate to the caller and surface as a snackbar.
- Co-occurrence network editing: full-cluster selection no longer hides unaffiliated words; Web Workers are terminated on all completion/failure paths instead of accumulating; aborted layout promises are rejected instead of left pending; layout failures are now distinguished from user-initiated aborts; new-file creation now checks for existing files and confirms before overwriting.

### Security

- Updated `dompurify` (3.4.11 → 3.4.12) and applied `npm audit fix` updates (`js-yaml`, `linkify-it`, `brace-expansion`, `fast-uri`, `body-parser`).

## [0.41.0] - 2026-07-19

### Added

- Tickets: a `TicketProvider` abstraction with two implementations (GitHub Contents and GitHub Issues). Callers now go through the abstraction via the new `/api/tickets` route, with a version contract and a `TICKETS_PROVIDER` switch.
- CI/CD: autonomous-acceptance foundation — S1 acceptance farm (E2E, visual regression, flaky quarantine, ledger recording), S2 machine pre-processing for manual-only checks (IME composition, print PDF pixel comparison, VLM pre-processing), S3 risk-routing engine (deterministic scoring, route assignment, acceptance-ticket creation, Level Gate), S4 local canary (sandbox tick + VSIX Extension Host smoke).
- CI/CD: ticket return notification via a post-commit hook and a one-way LINE webhook.

### Fixed

- Supabase egress reduction, phase 1: TTL caching, narrowed row fetches and all-period clamping, addressing the quota restriction.
- Tickets: guard against issues outside the managed set, duplicate-id rollback, provider keying, and dead-code removal.
- tickets-viewer: dark-mode surface elevation was inverted, and the mobile layout scrolled horizontally.

## [0.40.0] - 2026-07-17

### Changed

- Ticket creation API now accepts a `workspace` field and dropped `labels`; `assignee` is validated strictly as an enum (aligned with `tickets-core`).
- Landing page (press) navigation: replaced the "Today's News" anchor with a link to the `/tickets` page.

## [0.39.0] - 2026-07-17

### Added

- `/tickets` page: ticket management UI backed by a Git ticket repository via the GitHub Contents API — list and create tickets (assignee selectable between agent and user) and delete them with a two-step confirmation and sha-based optimistic locking.
- The quality-metrics API now supplies MTTR and TCR (ticket-based) inputs.

### Changed

- Added `section-lock-core` to `transpilePackages` (Section Lock support in the embedded editor).

### Fixed

- `emptyMetrics` of the quality-metrics route now includes MTTR / TCR (regression after adding the metrics).

## [0.38.0] - 2026-07-16

### Added

- Landing page section that shows the development process as a simplified flow diagram (arrows between steps are decorative and hidden from assistive technology).
- The landing roadmap section now shows the implementation status of each item.
- Runtime validation of authentication environment variables and a dedicated auth error page, so a misconfigured deployment fails with a readable message instead of a generic "Server error".

### Changed

- Privacy policy and terms of service pages rewritten to match the editor's current features: external services (Google Drive, GitHub, sign-in, link previews, web page import, PlantUML) and actual browser storage usage are now enumerated per feature.
- Updated the Agent mapping screenshot on the landing page.

### Fixed

- The "partial" roadmap status label is now distinguishable in dark mode too.

## [0.37.1] - 2026-07-13

### Security

- The SSRF guard is now applied to every redirect hop, not just the initial URL (CodeQL critical). A redirect chain can no longer be used to reach a blocked host from `/api/ogp`, `/api/rss`, or `/api/trace/file`.

### Changed

- Added missing assertions to tests that previously ran without verifying anything.

## [0.37.0] - 2026-07-11

### Added

- Show the note graph (read-only) only when a document is opened from GitHub.

### Fixed

- Surfaced note graph fetch failures and handled slash-containing branch names when resolving the git tree (pre-merge review fixes).

## [0.36.0] - 2026-07-11

### Added

- Launch the editor from a Google Drive `?state=` deep link and added a discard-confirmation dialog.
- Added saving a new document to Google Drive.
- Widened the OAuth scope to `repo` so private repositories can be selected.
- Added the `drive.install` scope to the Google scopes.
- Added an "Open from GitHub" entry to the "Open" menu.

### Changed

- Removed the Explorer panel and consolidated the GitHub entry points into a dialog.
- Removed NEXT_PUBLIC_ENABLE_GITHUB and made GitHub integration always enabled.
- Extracted Drive body loading into loadDriveFileIntoEditor.

### Fixed

- Prevented a late-arriving GitHubRepoBrowser response from overwriting a newer tree.
- Fixed "Connected to GitHub" appearing every time the editor is shown.
- Fixed GitHub login detection picking up a Google sign-in.
- Detect residual tokens from an old scope and prompt re-sign-in.
- Fixed three defects in the Drive open path.

## [0.35.0] - 2026-07-09

### Added

- Open and edit Markdown files stored on Google Drive through the Google Picker, with conflict detection on save.
- `/api/drive/content` read/write proxy and a Google Picker loader.
- Commit-message input when saving to GitHub, and GitHub commits from any document source.
- `drive.file` scope on the Google provider, plus refresh-token renewal, with pure helpers for token-expiry checks and refresh-response parsing.

### Changed

- Narrowed the GitHub commit response with type guards instead of `as` assertions.

### CI/CD

- `verification.db` verification ledger: the `run-verified` wrapper records verification commands, and `generate-test-report` renders a submittable test report from it.
- Skill-reference existence lint (`check-skill-refs.mjs`) wired into the `check-skills` job.
- `SHORTCUT:` marker gate (`check-shortcut-markers.mjs`) for structured simplification markers.

## [0.34.1] - 2026-07-02

### Changed

- `/docs` view now renders through the same read-only view element (`<anytime-markdown-view>`) used by report pages, for consistent display.

### Fixed

- Server-side SSRF guard (`assertSafeUrl`) and OGP parser (`parseOgpHtml`), used by the `/api/ogp` and `/api/rss` routes, now live inside web-app instead of being deep-imported from markdown-editor internals (which had removed them as dead code), restoring the production build.

## [0.34.0] - 2026-06-30

### Changed

- Report body now renders with a wide measure and a large container for more comfortable reading.
- MarkdownViewer adjustments accompanying the wide report layout.

## [0.33.1] - 2026-06-27

### Fixed

- Web page import was blocked by Content Security Policy: the proxy origin (`NEXT_PUBLIC_WEB_IMPORT_PROXY_URL`) is now added to the `connect-src` directive, so the browser can reach the mcp-cms-remote `/fetch` proxy.

### Changed

- CI/CD: e2e visual-regression tests are restricted to Chromium (Firefox/WebKit ignore the Linux+Chromium baseline images).

## [0.33.0] - 2026-06-27

### Added

- Web page import in the browser editor: fetch via the mcp-cms-remote `/fetch` proxy and convert to Markdown; new documents are downloaded as `.md`. Enabled when `NEXT_PUBLIC_WEB_IMPORT_PROXY_URL` is set.

### Changed

- CI/CD: the mcp-cms-remote deploy workflow now passes `WEB_IMPORT_ALLOW_ORIGIN` (from a repository variable) to the Cloudflare Workers deploy to drive the `/fetch` CORS allowlist.

## [0.32.0] - 2026-06-27

### Added

- Landing page: added an Anytime Agent extension section.
- Added a Chrome extension install link to the Markdown description.

### Changed

- Landing page: replaced the Agent section visuals with real screenshots.

### Removed

- Landing page: removed the Anytime Trail skill description section, and removed the Ollama integration item from the Agent section.

## [0.31.3] - 2026-06-24

### Fixed

- Resolved an MV3 remote-hosted-code violation by delegating `widgets.js` injection to the consumer.

## [0.31.2] - 2026-06-23

### Fixed

- Pick up the markdown editor fix that renders the table wrapper so wide tables scroll horizontally on narrow viewports.

## [0.31.1] - 2026-06-22

### Fixed

- Inject the `ui-core` `--am-color-*` theme variables from the host (`applyTrailThemeVars`) so the vanilla trail viewer picks up light/dark theming; add `@anytime-markdown/ui-core` to `transpilePackages`.

## [0.31.0] - 2026-06-20

### Added

- Added `chart-core` to Next.js `transpilePackages`, enabling `anytime-chart` fence rendering (line, bar, area, pie, scatter, composite, dual-axis) in the web app.

### Changed

- Picked up latest changes from markdown-editor, markdown-rich-editor, and graph-core: `anytime-chart` spreadsheet tab, body-width toggle UI (focused / standard / wide), and typed note relations.

## [0.30.0] - 2026-06-17

### Added

- Split the privacy policy into an editor-scoped `/privacy` and a new `/privacy/services` (covering GitHub integration, Supabase, press/report external services, analytics). Added cross-links between them, a landing-footer link, and a sitemap entry.

### Changed

- Centralized next-intl message construction into a single source (`i18n/messages.ts`) referenced by both the server config and the client provider, preventing namespace drift.
- Kept the global navigation always shown as icons (no hamburger collapse) at narrow widths.

### Fixed

- Fixed a regression where the `PrivacyServices` namespace was missing from client-side i18n messages, causing a runtime `MISSING_MESSAGE` on `/privacy` and `/privacy/services`.

## [0.29.0] - 2026-06-13

### Added

- Added a read-only minimal Web Component path for `/report` document rendering (`anytime-markdown-view`).

### Changed

- Switched the markdown rendering to the `anytime-markdown-view` Web Component.
- Switched the landing / VS Code page logo to the new camel branding.

## [0.28.1] - 2026-06-13

### Changed

- Upgrade TypeScript to 6.0.3.
- Resolve SonarCloud findings: S2004, S6478, S4325.
- Sync vendored tsconfig `paths` from `alias.cjs` to stabilise `next build`.
- CI (Sonar): exclude `.sql` files from analysis to avoid false PL/SQL detections on SQLite DDL.
- Docker: install npm globals under the user directory to allow CLI self-updates.

### Fixed

- C4 model route: safely stringify unknown-typed DB values (SonarCloud S6551).
- CI: fix daily-build markdown-core test reference — update to `viewer`/`rich` after package rename regression.

## [0.28.0] - 2026-06-12

### Changed

- Picked up the React-free editor core (markdown-editor / markdown-rich-editor) and the vanilla spreadsheet viewer.
- Synced `next-env.d.ts` to the Next-generated types path.
- Added `jq` to the local Docker image.

### Fixed

- Language switching in the editor settings now takes effect (the editor remounts with a locale-coupled key).
- Updated the footnote e2e to the current vanilla selectors.
- Extended the perf-baseline TrailViewer tab wait to 30s.

## [0.27.4] - 2026-06-08

### Changed

- Adopt the editor core's MUI-free theming seam (`ThemeModeContext` / `ui/GlobalStyle`).
- Bump `@playwright/test` 1.58.2 → 1.60.0 and refresh the visual-regression baselines.

### Fixed

- Pass `themeMode` through to `DatabaseEditor` on the database page.

## [0.27.3] - 2026-06-03

### Changed

- Wired the framework-agnostic `@anytime-markdown/markdown-engine` package through the Turbopack and webpack aliases.
- Adopted the shared `applyEditorThemeCssVars` injector in `Providers`, removing the inline theme CSS-variable logic.

## [0.27.2] - 2026-05-31

### Changed

- Adopted the vendored Tiptap v3.20.0 editor core (`@anytime-markdown/markdown-editor` / `markdown-rich-editor`); the web editor no longer depends on `@tiptap/*` npm packages.
- Added `RichMarkdownEditorPage` wiring for the split rich code-block cluster.
- SonarCloud S1874 deprecated-API migration and S3358 nested-ternary fix. No functional changes.

## [0.27.1] - 2026-05-27

### Changed

- SonarCloud S1874 deprecated API migration and S3358 nested ternary fix. No functional changes.

## [0.27.0] - 2026-05-24

### Added

- Wired per-repo code graph selection to the viewer (repository normalization Phase G)
- Added mindmap viewer link to the landing footer
- Added graph-embed debug page (Web Component) with minimap / collapsible subtree / node-move toggles

### Changed

- trail API routes now resolve `repo_id` / `release_id`
- Renamed `graph-embed` package to `mindmap-viewer`; changed npm scope to `@anytime-trial`

### Fixed

- Resolved embed ambiguity in `trail_repos` (`!repo_id`; shared regression fix with `vscode-trail-extension`)

## [0.26.5] - 2026-05-21

### Changed

- Resolved SonarCloud findings across `web-app` (S6478 component definition, S3358 nested ternary, S4624, S7776, and others)
- `trace-core`: resolved SonarCloud findings (S7772/S7786/S7755) in `parse/callTree` and `parse/loader`

## [0.26.4] - 2026-05-20

### Changed

- Refactored `/api/c4/hotspot` route: extracted commit/tool-call aggregation helpers to reduce cognitive complexity (S3776)
- Refactored `/api/c4/call-hierarchy` route: extracted `validateParams`/`findTargetNode` helpers (S3776)
- Expanded unit-test coverage across API routes (`trail`, `weather`, `spotify`, `c4`, `news/wsj`, `github-trending`, `press-*`, `oembed`, `ogp`) and lib utilities (`reportUtils`, `supabase-env`, `api-helpers`, `reportClient`)

### Fixed

- `NEXT_LOCALE` cookie now sets the `Secure` attribute when served over HTTPS

### Security

- Supabase RLS permission separation: `anon` role restricted to `SELECT`; all writes now routed through `service_role`
- Bumped `hono`, `mermaid`, `next-intl`, and `ws` to patch 4 moderate CVEs

## [0.26.3] - 2026-05-17

### Changed

- Version bump only (no functional changes since 0.26.2)

## [0.26.2] - 2026-05-16

### Changed

- Moved `@anytime-markdown/graph-core` to `devDependencies` (only used at build time)
- Dropped unused `@anytime-markdown/spreadsheet-core` dependency

## [0.26.1] - 2026-05-08

### Fixed

- Auth.js `trustHost: true` added to resolve "server configuration" error on Netlify (non-Vercel/non-CF environments lack automatic trust detection)
- `/api/c4/complexity` switched to `get_complexity_tool_summary` Supabase RPC to avoid OOM-induced 502 errors (tool_calls JSON contained large `old_string`/`content` fields that exhausted Netlify function memory)
- Added `get_complexity_tool_summary` Postgres function to schema (extracts only tool names and file paths server-side)

## [0.26.0] - 2026-05-08

### Added

- `/database` route: SQLite file viewer using `SqlJsAdapter` in the browser

### Fixed

- Defect-risk and hotspot overlays now work correctly in the web app
- Masthead hydration error caused by SSR/CSR timestamp mismatch
- `/api/c4/complexity` Supabase query paginated to avoid response size limits
- Materialized view refresh function uses `SECURITY DEFINER` and non-concurrent initial refresh

### Security

- Added RLS policies for `file_analysis`, `function_analysis`, and related Supabase tables

## [0.25.0] - 2026-05-06

### Added

- Document link popup on the C4 Model viewer
- File / function analysis Supabase sync and REST routes

### Fixed

- Unified markdown popup background color with other popups

### Security

- Fixed remote-property-injection and log-injection issues flagged by CodeQL

### Performance

- Loading skeleton for `/trail` `next/dynamic` import (CLS mitigation)
- `analyze` script switched to Turbopack `experimental-analyze`
- Trail viewer performance baseline tools added

### Changed

- Added Playwright spec for prefetch effectiveness measurement

## [0.24.0] - 2026-05-04

### Added

- `/api/c4/sequence` route for C4 cross-element sequence display
- Release filter support for `/api/c4/coverage`, `/api/code-graph`
- `featureMatrix` returned from `/api/c4/model`
- `repo` parameter support for `/api/docs-index`

### Fixed

- `/api/c4/coverage` now accepts `repo` query parameter
- Removed unnecessary type assertions (Sonar S4325)
- Replaced array-index keys with stable composite keys (Sonar S6479)
- Replaced literal `replace` with `replaceAll` (Sonar S7781)

### Changed

- Extracted helpers from trail/search, temporal-coupling, and docs-index API handlers (Sonar S3776)
- Preferred `globalThis.localStorage` over `window.localStorage` (Sonar S7764)

## [0.23.0] - 2026-05-03

### Added

- Trace Viewer page and API route (`/report/trace/[file]`)
- Added `trace-core` and `trace-viewer` package dependencies

## [0.22.0] - 2026-05-02

### Changed

- Updated press page スキル section with detailed anytime-note feature descriptions
- Renamed press page section headings (行動 → メッセージ, メッセージ → モデル)
- Updated Activity, Messages, and Model tab descriptions to align with actual feature set
- Added 将来対応 roadmap section to the press page with future-vision concepts

## [0.21.0] - 2026-04-28

### Added

- Added/expanded press-page visual features (parallax caravan, oasis timing, seasonal vignette refinements)

### Changed

- Refactored shared press utilities to reduce duplication and improve maintainability

### Fixed

- Fixed press-page responsive and visual regressions (layout breakpoints, icon sizing, dark-mode camel rendering)
- Updated WSJ RSS parsing string handling to satisfy Sonar escape recommendations
- Applied docs-index frontmatter parsing hardening to avoid regex backtracking hotspots

## [0.20.1] - 2026-04-26

### Fixed

- Limit WSJ news articles to 3 on press page
- Stack latest reports section vertically at ≤880px viewport
- Place Anytime Trail title full-width at top, embed and list side by side below
- Always place briefing verdict below description regardless of viewport width
- Extend briefing mobile layout breakpoint from 600px to 880px
- Add top padding to 2nd/3rd trending columns on mobile
- Stack news section header vertically on mobile (≤880px)
- Shrink mobile briefing number column from 56px to 24px
- Reduce mobile briefing column gap from 18px to 10px
- Tighten mobile briefing list spacing to match newspaper style
- Move shipped badge below description on mobile (≤600px)
- Remove №/DISPATCH label and filed timestamp from press dispatch section
- Add top margin between stacked doc category columns at ≤560px
- Replace SVG sun circles and camel paths with fixed-size CSS elements to prevent squishing on narrow viewports
- Fix camel SVGs squished to 0px by over-broad `.caravan svg` selector

## [0.20.0] - 2026-04-26

### Added

- Seasonal vignette (水墨画風 ink wash style) to masthead, updated daily via deterministic day seed
- 二十四節気 (24 solar terms) display in masthead edition line
- 和風月名 (traditional Japanese month names) in masthead edition date (JA locale)
- 漢数字 (kanji numerals) for day and year in masthead edition date (JA locale)
- 大字 (formal kanji: 壱弐参肆伍陸漆捌玖拾) for kanji numeral conversion
- 十二支の刻 (zodiac hour) in masthead replacing 朝刊 (JA locale)
- GitHub Trending section (daily/weekly/monthly top 5) on press page
- Latest daily/weekly reports section on press page
- Docs section on press page using CMS layout data
- `#news` anchor link to Masthead nav
- Dynamic edition date in masthead (always shows today)

### Changed

- News source reverted to The Guardian API
- `PressDocsSection` redesigned to colophon-style flat list
- Press page sections reordered
- Restored `/docs/edit` and updated middleware redirect target to `/docs/view`

### Fixed

- `docs/view` breadcrumb now links to home
- Press-reports category filter uses `includes` match
- `pressDocs` link font changed to `font-body` for consistency
- `pressDocs` item font size increased to `fs-body` (16px)
- News section heading renamed to "本日のニュース" / "Today's News"
- Added `scroll-margin-top` to newsfront section anchor

## [0.19.0] - 2026-04-26

### Added

- Theme toggle button in `LandingHeader`

### Changed

- Replaced locale `ToggleButtonGroup` with a compact toggle button in `LandingHeader`
- Removed `SiteFooter` from `/docs`, `/docs/view`, `/docs/edit`, `/report`, `/report/[slug]`, and `/privacy`

## [0.18.0] - 2026-04-25

### Added

- New landing page (Press) promoted to top route (`/`); redirect `/press` → `/`
- Press page sections: Masthead, Headline, Dispatch, Briefing (Trail Viewer + Markdown Viewer embeds), PullQuote, Ticker, CtaStrip, Colophon
- JA Headline title with ruby annotations via `next/font` Yuji Boku brush font
- Locale toggle (EN / JA) in Masthead
- Progress rule scroll-bound indicator
- Dynamic web-app version display in Headline aside meta
- Robots and sitemap entries for the press page
- Font integration: Bodoni Moda, Shippori Mincho, Yuji Boku, JetBrains Mono

### Changed

- Promote `/press` as top page; top page now serves the full press layout
- Refresh Anytime Trail LP benefits copy with visualization framing

## [0.17.0] - 2026-04-24

### Added

- `/api/ogp` route with SSRF guard and `rawHtml` response for RSS discovery
- `/api/oembed` route for Twitter embeds
- `/api/rss` route with `fetchRss` provider implementation
- Inject embed providers via `EmbedProvidersBoundary` for web clients
- Add embed provider domains (YouTube / Figma / Spotify / Twitter / Drawio) to CSP `frame-src`
- Change browser tab favicon to brand logo

### Changed

- Allow all HTTPS images in CSP `img-src` for embed / OGP thumbnails
- Update Next.js 16.2.3 → 16.2.4 for security fixes

### Fixed

- ESLint import-sort warnings and remove non-null assertion

## [0.16.0] - 2026-04-23

### Added

- `LandingHeader` on `/graph` page
- `/sheet` page for spreadsheet editor (behind `NEXT_PUBLIC_SHOW_SHEET` feature flag)
- Theme-aware scrollbar styles (amber dark / ink light)

### Changed

- Replace landing header logo with Anytime Trail wordmark
- Expand MUI theme palette: `data-theme` attribute, sumi-e heading borders
- Switch `/sheet` page to `InMemoryWorkbookAdapter`
- Resolve 73 pre-existing TypeScript errors in test files

## [0.15.2] - 2026-04-19

### Added

- Trail Viewer CTA link button below embedded Trail Viewer on landing page
- Markdown Editor CTA link button below Markdown Preview on landing page
- `LandingHeader` on `/markdown` editor page

### Changed

- Align Trail and Markdown section container width to `md` (matches "Why Camel" section)
- Match Markdown Preview height to Trail Viewer embed (`clamp(320px, 40vh, 550px)`)
- Reduce top padding above Markdown Preview section
- Remove home icon from Markdown editor toolbar (replaced by LandingHeader)

### Fixed

- Add `region1.google-analytics.com` to CSP `connect-src` for GA4 data collection
- Improve SEO metadata: add `/trail` and `/report` to sitemap, unify description to English, add `openGraph.url`
- Add `ハーネスエンジニアリング` keyword to SEO description

## [0.15.1] - 2026-04-19

### Changed

- Convert Hero background image from PNG to WebP and use `next/image` for improved performance

## [0.15.0] - 2026-04-19

### Added

- Camel-themed Hero background images for light and dark mode on landing page
- "Why Camel?" section to landing page
- Spotify and YouTube playlist pages (`/spotify`, `/playlist`)
- Spotify and YouTube API routes (`/api/spotify/*`, `/api/youtube/*`)
- Quality metrics API route (`/api/trail/quality-metrics`) for DORA metrics visualization
- Spotify library (`src/lib/spotify.ts`) and YouTube library (`src/lib/youtube.ts`)

### Changed

- Strengthen light-mode Hero overlay for better text readability
- Update VS Code page (`VsCodeBody`) layout and content

## [0.14.1] - 2026-04-18

### Added

- Embed interactive TrailViewer (600px) below trail3 section on landing page
- Embed interactive TrailViewer with browser-frame style below trail4 section on landing page
- Wrap MarkdownViewer in macOS-style window frame on landing page

### Changed

- Replace dynamic `viewerHeight` calculation with fixed 500px for MarkdownViewer embed

## [0.14.0] - 2026-04-18

### Added

- AI agent monitoring framing to Trail section on landing page
- Extension icons in section titles on landing page
- Instant 3-mode switching to Markdown features

### Changed

- Reorder landing page sections — Trail first, Markdown second
- Reorder navigation items — Analytics / Report / Docs / Graph
- Move online editor link to header (removed from hero/CTA)
- Trail feature descriptions polished: Code Mapping, Real-time Visualization, Traceability, Visual AI Briefing
- Reorder Markdown benefits — preview → auto-lock → 3-mode
- Hero description refactored to single cohesive flow with AI framing

## [0.13.0] - 2026-04-13

### Added

- Multi-repository C4 model support via shared `IC4ModelStore`
- `/api/c4/dsm` endpoint serving release DSM from SQLite

### Changed

- Unify `TrailViewer` with `useTrailDataSource` HTTP path
- Unify `C4Viewer` with `useC4DataSource`
- Remove unused `/c4model` page and legacy `/api/c4model` route
- Remove `c4Matrix` from DSM pipeline

### Fixed

- Force dynamic rendering for `/api/c4/*` routes
- Fall back to `NEXT_PUBLIC_` Supabase env vars in API routes
- Show C4 tab once releases are loaded (not dependent on `c4Model`)
- Always pass `c4` prop to `TrailViewerCore` (match extension behavior)
- Trigger DSM build after analyze and pass query to `/api/c4/dsm`
- Reset C4/DSM/Coverage state on fetch failure or 204 response
- Fall back to SQLite `current_graphs` for `/api/c4/dsm?release=current`

## [0.12.4] - 2026-04-12

### Fixed

- Fix `.gitignore` pattern that inadvertently excluded `trail-core/src/c4/coverage/` source files from version control, causing CI build failure

## [0.12.3] - 2026-04-12

### Added

- C4 tab in trail viewer page using `/api/c4model` endpoint
- Japanese translations for header nav items
- Releases data passed to `TrailViewerCore`

### Changed

- Removed C4 Model nav link; renamed Trail to Analytics in header navigation

## [0.12.2] - 2026-04-11

### Changed

- Reduce cognitive complexity in useCanvasInteraction, GraphEditor, GraphCanvas, useDataMapping (SonarCloud S3776)
- Fix SonarCloud issues: use Number.parseInt (S7773), use replaceAll (S7781), localeCompare for sort (S2871), optional chaining (S6582), consolidate duplicate drag cursor branches (S1871), remove unnecessary assignment (S1854)

## [0.12.1] - 2026-04-09

### Added

- Trail navigation link in landing page header

## [0.12.0] - 2026-04-08

### Added

- Trail API routes (`/api/trail/*`) for session data
- `/trail` page for Claude Code conversation trace viewing

### Fixed

- Turbopack build errors for trail-viewer integration

## [0.11.0] - 2026-04-07

### Added

- E2E coverage collection with V8 → Istanbul reporter
- `/api/c4model` endpoint to fetch c4-model.json from GitHub docs repository
- `/api/docs/github-content` endpoint for GitHub-sourced document viewing
- Document links in C4 Viewer now open in `/docs/view` instead of GitHub

### Changed

- Renamed `/modeling` route to `/c4model`
- Consolidated `DOCS_GITHUB_REPO` / `NEXT_PUBLIC_DOCS_GITHUB_REPO` into single server-side env var

### Fixed

- SonarCloud issues (S1854, S6557, S4624, S6481, S3358, S6582)
- HTML sanitization for pasted content (security)
- Rate limiting for C4DataServer HTTP endpoints

## [0.10.1] - 2026-04-05

### Added

- Restructure landing page as twin-product (md / md2) layout
- Add skill-based instruction description to md2 benefit
- Add home logo link to editor toolbar

### Fixed

- Handle 204 No Content in initial data fetch

### Changed

- Extract shared C4 viewer components to graph-core package
- Remove web app remote data source, use standalone viewer only

### Accessibility

- Add keyboard navigation and ARIA to DSM/Graph canvas
- Fix contrast ratios to meet WCAG AA 4.5:1
- Add keyboard resize and ARIA to split bar
- Add aria-pressed to buttons, aria-live to connection status

## [0.10.0] - 2026-04-04

### Added

- Modeling page with C4 architecture diagram viewer and graph visualization
- C4Viewer component for rendering C4 models via graph-core
- Cytoscape.js integration: demo, editor, viewer pages and hub navigation
- .graph file import to graph editor toolbar
- LandingHeader component for /modeling page
- Default C4 diagram on /modeling initial render

### Changed

- Rename /trail route to /modeling

### Fixed

- Logo image path updated from /help/ to /images/
- Fallback to non-localized .md when locale-specific file is missing
- Resolve ESLint warnings across web-app
- Stabilize C4 wheel zoom with refs for viewport/dispatch

## [0.9.3] - 2026-04-01

### Fixed

- Fix landing page crash (Something went wrong) caused by Turbopack dynamic import failure in i18n request config
- Fix React 19 hydration mismatch in LocaleProvider where server/client locale diverged

## [0.9.2] - 2026-04-01

### Changed

- Upgrade Next.js 15.5.14 → 16.1.7 with Turbopack as default bundler
- Add Turbopack config for .md file loader
- Remove deprecated eslint config from next.config.ts
- Integrate path highlight, node filter, and filter panel into GraphEditor
- Add useDataMapping hook and DetailPanel component

### Security

- Upgrade next to 16.1.7 for CVE-2026-27980
- Add @auth/core 0.41.1 override for SNYK-JS-AUTHCORE-13744119
- Add path traversal prevention for image download

## [0.9.1] - 2026-03-30

### Changed
- Adjusted layout padding and removed unused navigation

## [0.9.0] - 2026-03-29

### Added
- Cloudflare Pages build support with ESLint skip during builds

### Changed
- CI: job timeout increased from 30 to 45 minutes
- CI: daily-build.yml actions/setup-node v5 → v6
- CI: develop push tsc/ESLint restored after temporary removal

## [0.8.5] - 2026-03-28

### Changed
- Updated help files with renamed template assets
- CI: upgraded Node.js 22 to 24 LTS, actions/setup-node v5 to v6
- CI: added Netlify deploy check job and `netlify.toml`

### Fixed
- npm audit fix: resolved brace-expansion and path-to-regexp vulnerabilities

## [0.8.4] - 2026-03-28

### Added
- Report blog page: S3 Markdown fetch/display with list and detail pages
- `MarkdownViewer` component with frontmatter parsing and breadcrumbs
- Report link always shown in navigation; Graph/Report nav links toggle via env vars
- Refactored S3 client initialization to use `cms-core`

### Fixed
- SSR hydration mismatch in theme provider
- SonarCloud issues in multiple components (GraphCanvas, PropertyPanel, ToolBar, graphStorage, etc.)

### Security
- handlebars updated to 4.7.9 (CVE-2026-33916)

## [0.8.3] - 2026-03-27

### Fixed
- MCP: Wrapped top-level await in async main for tsx compatibility

## [0.8.2] - 2026-03-25

### Fixed
- Next.js version mismatch prevention

## [0.8.1] - 2026-03-25

### Changed
- Updated Next.js to 15.5.14 (security fix)
- Updated @modelcontextprotocol/sdk to 1.27.1 (security fix)

### Fixed
- Fixed test type errors for Next.js 15.5.14 compatibility

## [0.8.0] - 2026-03-25

### Added
- MCP Server: `mcp-markdown` package with 7 tools (read/write, outline, section, sanitize, diff)

### Changed
- Renamed `editor-core` package to `markdown-core`

## [0.7.7] - 2026-03-23

### Changed
- CI: reuse VSIX artifact from CI job in publish (eliminates duplicate build)
- CI: auto-create GitHub Release with VSIX attachment on publish
- CI: use `.node-version` file for consistent Node.js version across local and CI
- CI: add `.gitattributes` for consistent line endings (`eol=lf`)
- CI: change daily build schedule to JST 5:00

## [0.7.6] - 2026-03-22

### Added
- Breadcrumb navigation with document title on /docs/view page
- next-auth v5 (Auth.js) migration with type-safe session handling

### Fixed
- Website accessibility: contrast ratios, aria-hidden on icons, keyboard support for InlineEditField
- Removed dead code (LandingPage/LandingBody), debug console.warn, globalThis usage
- CTA buttons extracted to shared VsCodeCtaButtons component
- Hero heading structure simplified (single h1 with span children)

## [0.7.5] - 2026-03-22

### Changed
- Landing page hero text changed to "Collaborate with AI"
- VS Code landing page Benefits section: added maxWidth constraint for wide screens

### Fixed
- VS Code landing page double scrollbar issue

## [0.7.4] - 2026-03-22

### Fixed
- middleware.ts config.matcher with String.raw causing Next.js build failure
- VS Code link disappeared from SiteFooter
- e2e test landing page wait locator fix

## [0.7.3] - 2026-03-22

### Added
- VS Code extension landing page (/vscode) with features, benefits, and Marketplace link
- Top page and VS Code page cross-navigation links
- Privacy policy updated to focus on editor features
- NEXT_PUBLIC_ENABLE_DOCS_EDIT flag to hide /docs/edit in production

### Changed
- Removed "open editor" button from landing page hero section
- docs/view block elements aligned to left
- Footer VS Code link changed from Marketplace to /vscode page
- SonarQube remaining CODE_SMELL fixes (S2681, S6479, S3358, S6478, S4624, etc.)

### Fixed
- File list language badge English detection fixed to .en.md suffix
- commentHelpers String.raw backtick conflict fix
- Firefox CI e2e test: GPU disabled and xvfb-run added

## [0.7.2] - 2026-03-22

### Changed
- TypeScript target upgraded to ES2023 for findLast and other modern APIs (S7750)
- SonarQube remaining CODE_SMELL fixes

### Fixed
- docs upload API basename extraction not working correctly
- Firefox CI e2e test crash resolved

## [0.7.1] - 2026-03-22

### Added
- /docs/view: locale-aware language switch (.ja.md/.en.md auto-detection, folder key support)
- /docs/edit: folder D&D improvement (show folder name instead of expanding all files)
- /docs/edit: overwrite confirmation dialog for folder upload
- /docs/edit: language badges (JA/EN) in folder list

## [0.7.0] - 2026-03-21

### Added
- /screenshot slash command (Web only)
- Landing page: Markdown document display, font size toggle icon
- CMS JA/EN badge display for md file pairs in file list

### Changed
- Landing page: feature cards section replaced with Markdown display

## [0.6.4] - 2026-03-20

### Added
- CI bundle size report added (daily-build + PR)

### Changed
- ExplorerPanel split into smaller components and hooks

### Fixed
- E2E tests updated to follow UI changes (settings panel, Edit button selector)
- Local E2E test retry added (Firefox flaky test fix)

## [0.6.3] - 2026-03-20

### Security
- sonarcloud job permissions added (least privilege principle, CodeQL CWE-275)

### Changed
- SonarCloud scan and coverage integration added to publish workflow
- e2e tests changed to expect-based waiting (CI flaky test fix)

## [0.6.2] - 2026-03-20

### Changed
- SonarCloud CRITICAL 23 resolved: Cognitive Complexity functions split into helpers and subcomponents
- lint warning 36 resolved (unused imports, non-null assertions, console.log → warn)
- Site URL changed to `www.anytime-trial.com`
- GitHub username changed to `anytime-trial`

### Fixed
- SonarCloud BUG: `error.tsx` function name `Error` → `ErrorPage` (reserved word conflict)
- flatted Prototype Pollution vulnerability fix (npm audit fix)

### Security
- GitHub Actions permissions moved from workflow level to job level (least privilege principle)

## [0.6.1] - 2026-03-20

### Changed
- GitHub username changed from `kiyotaka-ueda` to `anytime-trial`

## [0.6.0] - 2026-03-19

### Changed
- GitHub API utilities consolidated, ExplorerPanel split

### Fixed
- GitHub explorer file selection infinite loop fix
- Service Worker navigationPreload warning fix

### Security
- overwriteImage/saveClipboardImage path traversal fix (directory boundary check)

## [0.5.0] - 2026-03-15

### Added
- English version of defaultContent with language-based selection
- Landing page: table editing, math, GitHub integration feature cards added
- HTML block sample added to defaultContent

### Changed
- README.md translated to English

## [0.4.1] - 2026-03-12

### Added
- File handle persistence (IndexedDB) for save-in-place and filename display after reload
- FileSystemFileHandle acquisition on drag-and-drop for direct overwrite save
- Editor area background color change on file drag for visual feedback

## [0.4.0] - 2026-03-11

### Added
- WCAG2.2 AA audit report and full code review report
- CHANGELOG (markdown-core, web-app)

### Changed
- package.json dependency versions pinned to exact
- aria-label English-only replaced with i18n support
- global-error.tsx dark mode support

### Fixed
- External communication AbortController timeout added
- useLayoutEditor useEffect cancellation added
- 21 unused variables/imports removed

### Security
- tar package Symlink Path Traversal vulnerability fix

## [0.3.0] - 2026-03-10

### Added
- SEO improvements: OG image dynamic generation, Twitter Card, JSON-LD structured data, per-page meta

## [0.2.8] - 2026-03-09

### Fixed
- Netlify CDN cache causing API responses to return stale data

## [0.2.7] - 2026-03-08

### Fixed
- /api/docs/content production cache fix (force-dynamic added)
- Dockerfile cleanup (Playwright browser install under node user)

## [0.2.6] - 2026-03-08

### Fixed
- /docs/view page production cache fix (force-dynamic added)

## [0.2.5] - 2026-03-08

### Added
- GitHub MCP server auto-configuration in devcontainer

### Fixed
- /docs/view showing wrong document (Next.js Data Cache disabled, Vary header added)
- /docs page server cache disabled (revalidate → force-dynamic)
- _layout.json fetched directly from S3 instead of CDN cache
- /privacy page language switch not reflecting (separated into client component)

## [0.2.1] - 2026-03-08

### Added
- Daily build check and weekly cache cleanup CI workflows

### Fixed
- Document list not updating after deletion
- Document list API Next.js server-side cache disabled
- Document API cache control improved (Cache-Control header added)

### Security
- HSTS header added to security headers

## [0.2.0] - 2026-03-08

### Added
- /docs page redesigned to GitHub Docs-style category layout
- Category item label editing, tooltip display, and drag reordering
- URL link item category addition (external URL and relative path support)
- LandingHeader added to /privacy page
- Readonly mode (environment variable controlled)

### Changed
- Layout data structure changed from LayoutCard to LayoutCategory
- AWS environment variables prefixed with ANYTIME_
- Header logo click navigates to top page

### Fixed
- docs/view showing wrong document content (localStorage cache conflict)
- HMR loading flash prevention
- blockquote empty line and list/table hard break round-trip fix

## [0.0.8] - 2026-03-01

### Added
- Landing page at `/` (Hero, Features, editor preview, Footer)
- Editor moved to `/markdown` route
- Landing page EN/JA language switch
- VS Code Marketplace link added to footer

### Changed
- PWA start_url changed to `/markdown`

## [0.0.7] - 2026-03-01

### Added
- Nonce-based CSP implemented in middleware (unsafe-inline removed from script-src)
- Playwright E2E tests
- OpenGraph metadata

### Security
- HTML sanitization changed to allowlist approach
- CSP script-src migrated from unsafe-inline to nonce-based

## [0.0.5] - 2026-02-28

### Added
- Landing page mobile support
- Browser/OS language setting auto-detection for initial language

## [0.0.4] - 2026-02-28

### Added
- web-app test suite

## [0.0.3] - 2026-02-27

### Changed
- GitHub Actions publish trigger changed from tag push to master merge

## [0.0.2] - 2026-02-26

### Added
- GitHub Actions Marketplace auto-publish workflow
