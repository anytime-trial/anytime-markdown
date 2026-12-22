# Phase 0: 入力ローダ

更新日: 2026-12-22

`anytime-reverse-spec` の手順書。`{skillDir}`・`{workDir}`、モデルと effort、待ち合わせ、成果の受け渡しは `SKILL.md`「委譲の決まり」に従う。

すべての Phase で共通の入力データを 1 度だけ取得し、後続 Phase で再利用する。

## 0-1: コミュニティメタ一覧

```text
ツール: mcp__mcp-trail__list_communities（includeMappings=true を指定すること）
返り値の利用カラム: communityId, label, name, summary, mappings_json
```

`name` が空の行はスキップ（ガード 3 で検出済みだが念のため）。`mappings_json` は文字列なので `JSON.parse` する（パース失敗は警告ログを出して該当コミュニティをスキップ）。`includeMappings=true` を省略すると `mappings_json` が返らず後続処理が壊れるため必ず指定する。

## 0-2: コードグラフ読み取り（sqlite3 CLI 読み取り専用）

全エッジを一括で返す MCP ツールが無く、fanIn（0-2-bis）を集計できないため、この節だけ Trail DB を直接読む。`-readonly` で開くので、TrailDataServer が起動中でも書き込みは起きない。

`which sqlite3` で見つからない場合は、ノードを `mcp__mcp-trail__list_community_nodes`（`{ communityId, nodes: [{ id, label, package }] }`）で取得し、fanIn は必要なノードだけ `mcp__mcp-trail__get_code_dependencies` の `incomingTotal` で補う。

Trail DB パスを `anytime-reverse-codegraph` Step 1 と同じロジックで解決する。

```bash
WS={repoRoot} node -e '
const fs = require("fs");
const path = require("path");
const os = require("os");
const ws = process.env.WS;
// database.storagePath は Anytime Trail の設定ファイル lep.json から解決する。
// 探索順は precedence 低→高（後から見つかったファイルが上書き）。
const home = os.homedir();
const lepCandidates = [
  path.join(home, ".anytime/trail/lep.json"),
  path.join(ws, ".anytime/trail/lep.json"),
  path.join(ws, ".anytime/trail/lep.local.json"),
];
let dbDir = ".anytime/trail/db"; // DEFAULT_LEP_CONFIG.database.storagePath
for (const f of lepCandidates) {
  if (!fs.existsSync(f)) continue;
  try {
    const lep = JSON.parse(fs.readFileSync(f, "utf8"));
    if (lep.database && typeof lep.database.storagePath === "string" && lep.database.storagePath) {
      dbDir = lep.database.storagePath;
    }
  } catch (e) { console.error("lep.json を読めません: " + f + ": " + e.message); }
}
let trailDbPath = path.isAbsolute(dbDir) ? path.join(dbDir, "activity.db") : path.join(ws, dbDir, "activity.db");
// Fallback: 拡張機能のデフォルト保存先（VS Code globalStorage 経由ではなく ~/.claude/trail/）
if (!fs.existsSync(trailDbPath)) {
  const fallbacks = [
    path.join(process.env.HOME || "", ".claude/trail/activity.db"),
    path.join(process.env.HOME || "", ".vscode-server/data/User/globalStorage/anytime-tools.anytime-trail/activity.db"),
  ];
  for (const fb of fallbacks) {
    if (fs.existsSync(fb)) { trailDbPath = fb; break; }
  }
}
// ws は解決済みの repoRoot。設定を読み直すと、repoRoot を明示したときに別のリポジトリ名になる。
const repoName = path.basename(ws);
console.log(JSON.stringify({ trailDbPath, repoName, exists: fs.existsSync(trailDbPath) }));
'
```

`exists: false` が返れば「`lep.json` の `database.storagePath` 設定または `~/.claude/trail/activity.db` を確認してください」と表示して中断する。

得られたパスを sqlite3 CLI で**読み取り専用**でクエリする。`graph_json` は数 MB になるため、画面へ出さず `{workDir}/graph.json` へ保存し、集計結果だけを読む。

```bash
sqlite3 -readonly "<trailDbPath>" "SELECT g.graph_json FROM activity_current_code_graphs g JOIN activity_repos r ON r.repo_id = g.repo_id WHERE r.repo_name = '<repoName>';" > "{workDir}/graph.json"
```

ファイルが空（0 行）なら、解析したリポジトリ名と `repoName` が一致していない。`SELECT repo_name FROM activity_repos` の一覧を示して中断する。

`JSON.parse(graph_json).nodes` をコミュニティ ID で集約する。

> [!IMPORTANT]
> ノードは **TS モジュール（ファイル）粒度**で、関数シグネチャは含まれない。「主要関数」セクションは後段のサブエージェントが各ファイルから抽出する。

```javascript
const byCommunity = new Map();
for (const n of nodes) {
    if (n.community == null) continue;
    if (!byCommunity.has(n.community)) byCommunity.set(n.community, []);
    byCommunity.get(n.community).push({ id: n.id, label: n.label, package: n.package });
}
```

## 0-2-bis: fanIn 算出

ノードに `fanIn` フィールドは無いため、`edges` から target ごとに件数を集計する。

```javascript
const fanInByNode = new Map();
for (const e of edges) {
    fanInByNode.set(e.target, (fanInByNode.get(e.target) ?? 0) + 1);
}
// 後段で byCommunity の各メンバーに fanInByNode.get(id) を付与する
```

各コミュニティ内の fanIn 上位 10 ノードを「主要モジュール」として抽出し、サブエージェントに渡す。

## 0-3: C4 モデル取得

```text
ツール: mcp__mcp-trail__get_c4_model
返り値: { model: { elements: [...], relationships: [...] } }
```

`elements` を `id` でインデックス化し、`children` 階層から System / Container / Component の階層を構築する。

## 0-4: スキーマ・I/F 抽出

以下をサブエージェント（`haiku` / `low`）に並列委譲する。結果は `{workDir}/<タスク名>.json` に書かせる。

| サブエージェントタスク | 対象 | 抽出項目 |
| --- | --- | --- |
| データ永続化スキーマ抽出 | `schemaGlobs` のマッチ全件 | ファイル種別を内容から判定し、それぞれ正規化テーブル定義 `{dbKind, source, tableName, tableSummary, columns: [{name, type, nullable, default, constraints, description}], primaryKey, foreignKeys: [{column, refTable, refColumn, onDelete}], indexes: [{name, columns, unique, purpose}]}` に変換。`dbKind` は `postgres` / `mysql` / `sqlite` / `prisma` / `drizzle` / `typeorm` / `sequelize` / `sqlalchemy` / `activerecord` / `other` のいずれか。判定ロジック例: `CREATE TABLE` を含む `.sql` → SQL DDL（`PRAGMA` や `AUTOINCREMENT` があれば SQLite、`SERIAL`/`UUID DEFAULT gen_random_uuid()` があれば Postgres、`AUTO_INCREMENT` なら MySQL）/ `model ... {}` を含む `.prisma` → Prisma / `pgTable` / `sqliteTable` / `mysqlTable` 呼び出し → Drizzle / `@Entity()` デコレータ → TypeORM / `sequelize.define` → Sequelize / `class Foo(Base)` + `__tablename__` → SQLAlchemy / `class Foo < ApplicationRecord` → ActiveRecord。**列レベル詳細は必須**: `columns[]` 内に物理カラム名 / 型 / NULL 可否 / DEFAULT 値 / 制約（PK / UNIQUE / CHECK / GLOB）/ 1 文要約をすべて埋める。`description` 列はカラム名・型・コメントから推測可能なら 30〜80 文字で生成、推測不能なら空文字。テーブル単位の `tableSummary` も同様に「1 行が何を表すか」を 1 文で要約 |
| 外部 I/F 抽出 | `interfaceGlobs` のマッチ全件 | プロトコルを内容から判定し正規化エントリ `{ifKind, source, name, method, path, requestType, responseType, authRequired, hasSideEffect, description}` に変換。`ifKind` は `rest` / `graphql` / `grpc` / `trpc` / `mcp` / `cli` / `webhook` / `rpc` / `other`。判定ロジック例: `app.(get\|post\|put\|delete\|patch)` / `router.(get\|...)` / `@Get()` `@Post()` デコレータ / `export const GET/POST` (Next.js Route Handlers) / `def get_*` + Flask `@app.route` → REST / `Query`/`Mutation`/`Subscription` 型 + `resolvers` → GraphQL / `.proto` 定義参照 / `grpc.ServerCredentials` → gRPC / `t.procedure.(query\|mutation)` → tRPC / `server.tool(name, desc, schema, handler)` / `registerTool(...)` → MCP / `commander.command(...)` / `yargs.command(...)` / `argparse` → CLI / `webhooks.on(...)` / Stripe `constructEvent` → Webhook |
| 画面 / 遷移抽出 | `screenGlobs` のマッチ全件 | 画面エントリ `{screenId, name, path, source, description}` と遷移エントリ `{from: screenId, to: screenId, trigger}` に分けて出力。判定ロジック例: Next.js App Router の `app/**/page.tsx` → `screenId` はディレクトリパス（例: `/users/[id]`）/ React Router の `<Route path="..." element={<X/>} />` → `path` と `element` のペア / Vue Router の `routes` 配列 / VS Code 拡張の `registerWebviewViewProvider` / `createWebviewPanel` → WebView ID をそのまま `screenId`。遷移は `router.push("...")` / `navigate("...")` / `<Link to\|href="...">` / `redirect("...")` / `command: "<command>"` を Grep し、呼び出し元ファイルから `from` を逆引き。`trigger` はその呼び出しを含む関数名・ボタン名から推測（例: `onSubmit` / `handleSave`） |
| ビルドシステム検出（章 10 用） | ルートおよび `packages/*/` 配下の `package.json` / `pyproject.toml` / `Cargo.toml` / `pom.xml` / `build.gradle*` / `Makefile` / `Justfile` | `{buildSystem, version, rootConfigPath, workspaces, scriptNames: string[], perPackage: [{pkgName, buildTool, outputDir}]}`。判定ロジック: ルート `package.json` `workspaces` フィールド → npm workspaces（`packageManager` フィールドから yarn / pnpm を識別）/ `pyproject.toml` `[tool.poetry]` → Poetry / `[build-system]` `setuptools` → setuptools / `Cargo.toml` `[workspace]` → cargo workspaces / `pom.xml` → Maven / `build.gradle` → Gradle |
| テスト / Lint / CI 検出（章 11 用） | `jest.config.*` / `vitest.config.*` / `playwright.config.*` / `cypress.config.*` / `pytest.ini` / `.eslintrc*` / `eslint.config.*` / `biome.json` / `.prettierrc*` / `.github/workflows/*` / `.gitlab-ci.yml` / `.circleci/config.yml` / `Jenkinsfile` | `{testFrameworks: [{name, configPath, scope}], linters: [{name, configPath}], formatters: [{name, configPath}], typeCheckers: [{name, configPath}], ciPlatforms: [{platform, workflowPath, triggers: string[], jobs: string[]}]}`。判定ロジックは設定ファイル存在＋内容から `name` フィールドを特定（`vitest` を含む `vite.config.ts` も Vitest として扱う） |
| 技術的負債検出（章 11 用） | 全ソースに対する Grep | `{counts: {TODO, FIXME, HACK, XXX}, perFile: [{path, TODO, FIXME, HACK, XXX}]}` を上位 20 ファイルに絞って出力。コマンド: `grep -rn -E '(TODO\|FIXME\|HACK\|XXX)[: ]' --include='*.ts' --include='*.tsx' --include='*.js' --include='*.jsx' --include='*.py' --include='*.rs' --include='*.go' --include='*.java' --include='*.rb' .` |
| 静的指標集計（章 11 用） | TypeScript / Python / Rust ソース | `{anyTypeCount, consoleCallCount, nonNullAssertionCount, silentCatchCount, hardcodedColorCount}` を全体集計。コマンド例: `grep -rn ': any' --include='*.ts' --include='*.tsx' . \| wc -l` 等。言語別の同等指標（Python の `Any` 型、Rust の `unwrap()` 等）が検出ロジックに無い場合は空欄 |
| ビジネストランザクション抽出（章 9 用） | Phase 0-4 で抽出済みの I/F エントリ全件 + Phase 1 完了後の章 3 ユースケース | I/F の `description` / `path` / `hasSideEffect` から「業務上完結する取引」を特定し、`{transactionName, actor, triggerIf, sideEffect, relatedCommunities}` に正規化。health check / metrics / 認証エンドポイント等の純技術系は除外。最大 10 件まで集約（多すぎる場合は粒度を上げる） |

各タスクのプロンプトには「書いてよいのは担当の JSON ファイル 1 件だけ」「出力形式: JSON」「種別判定の根拠（マッチした構文断片）を `evidence` フィールドに含める」を明記する。`source` には `repoRoot` 起点の相対パスと行番号を入れる。

> [!NOTE]
> ビジネストランザクション抽出は章 9 専用で Phase 1（章 3 機能詳細）完了後に実行する必要があるため、本サブエージェント群とは別タイミングで Phase 4-7 内で呼ぶ。他の追加タスク（ビルドシステム検出 / テスト / Lint / CI 検出 / 技術的負債検出 / 静的指標集計）は Phase 0-4 で並列実行可能。

## 0-5: 既存 `_community-map.json` 読み込み

```bash
MAP={outputDir}/03.feature-detail/_community-map.json
test -f "$MAP" && cat "$MAP" || echo '{"version":1,"entries":[]}'
```

`entries` を `community_id` でインデックス化（後続のモード判定で使用）。

## 0-6: 既存仕様書資産・README の取り込み

設計書の深さを実情報に寄せるため、`outputDir` の上位ディレクトリにある既存仕様書資産と、各パッケージの README をインデックス化する。

### 0-6-1: 既存仕様書資産

```bash
SPEC_ROOT=$(dirname {outputDir})   # 例: {outputDir}=.../spec/02.basic-design → SPEC_ROOT=.../spec
ls -d "$SPEC_ROOT"/{01.*,10.*,2*,3*,4*,5*,6*,7*,8*,9*} 2>/dev/null
```

各 `*.ja.md` のフロントマター（`c4Scope` / `title` / `excerpt`）と本文冒頭 200 字を抽出し、以下の形に正規化する。

```javascript
const specIndex = [
    { path, title, excerpt, c4Scope, firstParagraph, packages: derivedFromC4Scope },
    ...
];
```

`c4Scope` から `pkg_<name>` を抽出し、パッケージ名 × spec doc のマップを構築する。章 3 の各機能設計書サブエージェントには「§6.3 関連設計書」を埋めるためにこの spec doc 候補（c4Scope のパッケージが mappings_json と重なるもの）を渡す。

### 0-6-2: パッケージ README / メタ

各 Container の責務記述を実情報に寄せるため、以下を `repoRoot` 起点で並列探索する（`haiku` / `low` のサブエージェント。結果は `{workDir}/container-summary.json`）。

| 探索対象 | 抽出内容 |
| --- | --- |
| `packages/<name>/README.md` | 最初の本文行（最初の `#` 見出しの次行〜最初の段落） |
| `packages/<name>/{CLAUDE,AGENTS,GEMINI}.md` | 最初の本文行 |
| `packages/<name>/package.json` | `description` フィールド |
| `pyproject.toml` / `Cargo.toml` / `go.mod` | 言語別の同等メタ |

得られた責務記述を `containerSummaryByPkg = Map<pkgName, description>` に格納し、章 1（Container 一覧）と章 3（mappings_json と異なる側面で構造を語る用）で使う。優先順位は `phase2-4-chapters.ja.md` の 4-1 と同じ。
