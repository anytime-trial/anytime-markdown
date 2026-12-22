# Phase 2〜4: 章 0〜2・4〜11

更新日: 2026-12-22

`anytime-reverse-spec` の手順書。`{skillDir}`・`{workDir}`、モデルと effort、待ち合わせ、成果の受け渡しは `SKILL.md`「委譲の決まり」に従う。

## Phase 2: 章 4 データモデル（抽出 + AI 補足）

出力: `{outputDir}/04-data-model.ja.md`

テンプレ: `{skillDir}/templates/04-data-model.ja.md` を skeleton として準拠する。

### 2-1: テーブル定義集約

Phase 0-4 で抽出した正規化テーブル定義（`columns[]` に NULL / DEFAULT / 制約 / 説明 を含む列レベル詳細）を `dbKind` ごとにグルーピングして Map にまとめる。`dbKind` ラベルは章立てに直接使うので一貫した表記（例: `Postgres` / `MySQL` / `SQLite` / `Prisma` / `Drizzle` / `TypeORM` / `Sequelize` / `SQLAlchemy` / `ActiveRecord` / `その他`）に整形する。同一テーブル名が複数 `dbKind` に存在する場合（例: Prisma 定義と Postgres マイグレーションの両方）は併記する。

### 2-2: ER 図 + テーブル要約生成（AI 1 回呼び出し）

サブエージェント（`sonnet` / `low`）に、テーブル定義の JSON のパスと出力先 `04-data-model.ja.md` の絶対パスを渡し、章全体を書かせる。2-3 の条件もプロンプトに含める。

```text
以下のテーブル定義群から、テーブル間の論理的関係を表す mermaid erDiagram と、各テーブルの 1 文説明、各カラムの 1 文説明を作り、テンプレに沿って {outputFile} へ章全体を書いてください。返答は出力パス・テーブル数・要確認の点だけにしてください。

## テンプレ準拠
{skillDir}/templates/04-data-model.ja.md を Read し、章番号体系と「§1 永続化階層 → §2 ER 図 → §3 テーブル別詳細 → §4 階層間マッピング → §5 主要インデックス → §6 整合性 → §7 セキュリティ → §8 既知の差分」の順序を厳守する。

## 入力
{dbKind ごとにグループ化した全テーブル定義（columns / FK / indexes / コメント含む）の JSON の絶対パス}

## 出力
1. §2 ER 図 (1〜N 個。テーブル数が多い場合は機能領域でサブセクション分割: セッション・メッセージ系 / 解析系 / マスタ系 等)
   - テーブル名は そのまま（dbKind 区別が必要なら `<dbKind>__<table>` プレフィックス）
   - 関係は FK 定義（または ORM の relation 宣言）から導出
   - `||--o{` `}o--||` 等の cardinality を適切に
2. §3 テーブル別詳細: 全テーブルを 1 件ずつ「§3.N {{table_name}}」見出しで展開
   - tableSummary（1 文の何を保存するか）
   - カラム表: カラム / 型 / NULL / DEFAULT / 制約 / 説明 の 6 列必須
   - 外部キー表（該当無しなら見出しごと削除）
   - インデックス表（該当無しなら見出しごと削除）
3. §6 データ整合性ルールの候補（FK ON DELETE / CHECK 制約 / GLOB / 時刻フォーマット / wash-away 同期等）
4. §8 既知の差分・要レビュー事項の候補（階層間マッピングで判明した差分・移植時の注意点）
```

### 2-3: 出力の条件

テンプレ `04-data-model.ja.md` の skeleton に従い、検出された dbKind と階層構造に応じて見出しを生成する。検出されない章（§7 RLS が無いプロジェクト等）は見出しごと削除してよい。frontmatter の `updated` は本日付。

> [!IMPORTANT]
> **列レベル詳細は必須**。テーブル名一覧のみで終わらせず、§3 テーブル別詳細で各テーブルのカラム表（カラム / 型 / NULL / DEFAULT / 制約 / 説明）を必ず展開する。章 3 機能設計書がアンカーリンク（`#<table_name>`）で参照するため、見出しは `### 3.N {{table_name}}` 形式で固定する。

## Phase 3: 章 5 I/F（抽出 + AI 補足）

出力: `{outputDir}/05-interface.ja.md`

テンプレ: `{skillDir}/templates/05-interface.ja.md` を skeleton として準拠する。

### 3-1: I/F 統合

Phase 0-4 で抽出した I/F エントリを `ifKind` ごとにグルーピングする。`ifKind` ラベルは章立てに使うので一貫した表記（例: `REST API` / `GraphQL` / `gRPC` / `tRPC` / `MCP ツール` / `CLI コマンド` / `Webhook` / `RPC` / `その他`）に整形する。

### 3-2: 「何のため」AI 補足（1 回呼び出し）

サブエージェント（`sonnet` / `low`）に I/F の JSON のパスを渡し、各 I/F の 1 行説明を加えて `05-interface.ja.md` を書かせる。3-3 の条件もプロンプトに含める。判定根拠（`evidence`）は JSON に入っているので、誤判定の可能性がある I/F は説明文末尾に `(要確認)` を付与させる。委譲プロンプトにはテンプレファイル絶対パスと「テンプレを Read してから生成」「`<!-- ガイダンス: -->` コメントを残さない」を明示する。

### 3-3: 出力の条件

テンプレの §1〜§8 の順序に従い、検出された ifKind のみ章として残す（検出されない章は見出しごと削除）。`ifKind` ごとに見出しを立て、各セクションのテーブル列は I/F 種別ごとに最適化する。frontmatter の `updated` は本日付。

```markdown
# 外部 I/F 一覧

## REST API
| メソッド | パス | リクエスト | レスポンス | 認証 | 用途 |
| --- | --- | --- | --- | --- | --- |
...

## GraphQL
| 種別 | フィールド名 | 引数 | 戻り値 | 用途 |
| --- | --- | --- | --- | --- |
...

## MCP ツール
| サーバ | ツール名 | 入力スキーマ | 出力 | 副作用 | 用途 |
| --- | --- | --- | --- | --- | --- |
...

## CLI コマンド
| コマンド | サブコマンド | 引数 / オプション | 用途 |
| --- | --- | --- | --- |
...

## Webhook
| 提供元 | イベント | ペイロード型 | 副作用 | 用途 |
| --- | --- | --- | --- | --- |
...
```

各 I/F 行にはアンカー（`<a id="<name>">`）を付け、章 3 から `#<name>` でリンクできるようにする。

## Phase 4: 章 0・1・2・6〜11（ロールアップ）

各章は対応するテンプレ（`{skillDir}/templates/<chapter>.ja.md`）を skeleton として準拠する。frontmatter の `updated` は常に本日付。

### 4-1: 章 1 システム概要

出力: `{outputDir}/01-system-overview.ja.md`\
テンプレ: `{skillDir}/templates/01-system-overview.ja.md`

C4 モデル（Phase 0-3）と Phase 0-6-2 で取得した `containerSummaryByPkg` を組み合わせ、テンプレの §1〜§6 を埋める。

- §1.1 目的: README / システム全体仕様書（Phase 0-6-1 の specIndex に `category=設計書` 等のシステム概要があればその excerpt を活用）から 2〜4 段落
- §1.2 想定読者: 検出された I/F 種別と画面有無から導出
- §2 Container 一覧: 役割グループ × Container × 責務（1 文）
- §3 Container 構成図: mermaid `flowchart` で Container 階層まで描画（Mermaid の描画互換のため C4Context 構文ではなく `flowchart` + `subgraph` を用いる）
- §4 主要依存関係: pkg→pkg 依存の多重度上位 10 件
- §5 観測される構造的特徴: C4 モデルから機械的に観測された事実のみ
- §6 技術スタック概観: `package.json` / `pyproject.toml` 等から検出した主要技術

Container 責務の導出優先順:

1. C4 要素の `description` フィールド（存在すれば最優先）
2. Phase 0-6-2 の `containerSummaryByPkg` から `packages/<name>/README.md` 抽出値
3. Phase 0-6-2 の `containerSummaryByPkg` から `packages/<name>/{CLAUDE.md,AGENTS.md,GEMINI.md}` 抽出値
4. Phase 0-6-2 の `containerSummaryByPkg` から `package.json` description（または言語別の同等メタ）
5. パッケージ名規則によるフォールバック（`*-core` → コアロジック / `*-viewer` → 描画 UI / `*-extension` → 拡張 / `mcp-*` → MCP サーバ / `*-app` → エンドユーザアプリ など、検出された命名パターンから機械的に推定）

> [!NOTE]
> 現状の C4 モデル `elements` には `description` フィールドが付与されないため、実態は 2〜5 のフォールバックで処理する。`description` 付与は将来的な anytime-trail 拡張への要望事項。

### 4-2: 章 2 機能一覧

出力: `{outputDir}/02-feature-list.ja.md`\
テンプレ: `{skillDir}/templates/02-feature-list.ja.md`

テンプレ §1〜§5 に従い、全コミュニティを「命名済み」「未命名」の構造で出力する。冒頭にカバレッジ（命名済み件数 / 全件数）を `> [!NOTE]` で明示し、未命名分を `/anytime-reverse-codegraph` で埋める導線を残す。

```markdown
> [!NOTE]
> 命名済みカバレッジ: {命名済み} / {全件} ({百分率}%)。\
> 未命名コミュニティを充足するには `/anytime-reverse-codegraph` を実行する。

## 命名済み機能

| ID | 名称 | 概要 | 主要 C4 要素 | 詳細 |
| --- | --- | --- | --- | --- |
| 5 | カバレッジ計算 | カバレッジ集計と差分... | pkg_trail-activity/coverage | [→](03.feature-detail/feature-coverage.ja.md) |

## 未命名コミュニティ

| ID | label | 暫定主要パッケージ |
| --- | --- | --- |
| 26 | extension-audio | pkg_extension-audio |
```

- **命名済み**: `name` が非空のコミュニティ。章 3 で詳細ファイルが生成されているため `[→](...)` リンクを張る
- **未命名**: `name` が空のコミュニティ。`label` と `mcp-trail` の `activity_current_code_graphs.graph_json` から逆引きした主要パッケージのみ列挙。章 3 のリンクは張らない
- 同一 `label` の重複コミュニティ（例: `extension-audio` が ID 26/117/118）は別行として全件列挙する。集約はしない（後続の `/anytime-reverse-codegraph` で個別に命名する必要があるため）

### 4-3: 章 6 画面仕様

出力: `{outputDir}/06-screen.ja.md`\
テンプレ: `{skillDir}/templates/06-screen.ja.md`

Phase 0-4 の「画面 / 遷移抽出」結果をテンプレ §1〜§6 に流し込む。詳細レイアウト・コンポーネント階層は対象外（最小スコープ）。

- §1 概要: 検出されたルーティング種別（Next.js App Router / Pages Router / React Router / Vue Router / Svelte / VS Code WebView）を 1〜2 文で要約
- §2 画面一覧:
  - `ID` は `screenId` をスラッグ化（`/users/[id]` → `screen.users.detail` 等、ドット階層）
  - `概要` は AI（`haiku` / `low`）に「画面ファイル本文の冒頭・主要 JSX タグ・コメントから 1 文要約」を 1 回呼び出しで生成させる（画面数 ≤ 50 なら 1 バッチ、超過時は分割）
  - 画面数 0 件なら本章全体を縮退（テンプレ §1 の縮退プレースホルダのみ出力し §2 以降は省略）
- §3 主操作の画面遷移図:
  - mermaid `stateDiagram-v2` で主要画面間の遷移を 1 図にまとめる
  - ノード = 画面（画面一覧の `ID`）。初期画面は `[*] --> screen.X`
  - エッジラベル = `trigger`（操作名・ボタン名）
  - 「主操作」の選定基準: Phase 0-4 で抽出した遷移エントリのうち、`trigger` が空でないもの。同一エッジが複数 trigger を持つ場合は `/` 区切りで併記
  - ノード数 20 超なら、エッジ件数で上位 20 ノードのみ採用し、`> [!NOTE]` で「省略あり」を明記
  - 遷移エントリ 0 件なら `> [!NOTE] 自動検出された主要遷移はありません` を出して図は省略
- §4 画面とパッケージの対応: 画面ファイル所属パッケージと C4 要素のマッピング表
- §5 画面と機能のマッピング: 画面 → 章 3 機能（コミュニティ）の対応表
- §6 既知の制約: 検出ロジック上の限界（動的ルーティング / WebView screenId 命名 等）

### 4-4: 章 7 データフロー

出力: `{outputDir}/07-data-flow.ja.md`\
テンプレ: `{skillDir}/templates/07-data-flow.ja.md`

テンプレ §1〜§7 に従い、章 5（I/F）→ 章 3（コミュニティ）→ 章 4（DB テーブル）の連結を mermaid `flowchart` で集約。画面（章 6）が I/F を呼ぶ関係も検出されていれば §5 に追加する（画面 → I/F → コミュニティ → DB の縦断）。

エッジ抽出ロジック:

- 画面 → I/F: 画面ファイル内の `fetch("...")` / `axios.*("...")` / tRPC `client.*.useQuery` 等を Grep し、章 5 の I/F `path` / `name` と突合
- I/F → コミュニティ: 章 3 ファイルの §6.2 関連 API / MCP セクションを逆引き
- コミュニティ → DB: 章 3 ファイルの §6.1 関連 DB テーブルセクションを逆引き

ノード数 30 超なら §2 俯瞰図を C4 Container 単位に集約する（個別コミュニティは省略）。§6 主要なエンドツーエンドシナリオは検出された I/F + 機能 + DB の組み合わせから 2〜4 件、sequenceDiagram で記述する。

### 4-5: 章 8 用語集（AI 1 回呼び出し）

出力: `{outputDir}/08-glossary.ja.md`\
テンプレ: `{skillDir}/templates/08-glossary.ja.md`

テンプレ §1〜§4（機能名 / 技術用語 / プロジェクト固有用語 / 関連リソース）の構造に従い、全コミュニティ name + 各章 3 ファイルの主要関数名 + ドメイン用語 + プロジェクト固有用語（README / CLAUDE.md / docs/ から Grep 収集）をリスト化し、サブエージェント（`sonnet` / `low`）に `08-glossary.ja.md` を書かせる。用語の一覧は `{workDir}/terms.json` に置いてパスを渡す。

```text
以下の用語について、それぞれ 1 行（30〜80 文字）の日本語説明を付け、テンプレに沿って {outputFile} へ書いてください。返答は出力パスと用語数だけにしてください。

## 入力
[
    {"term": "カバレッジ計算", "context": "カバレッジ集計と差分計算を担うユーティリティ群"},
    {"term": "fanIn", "context": "他関数からの呼び出し回数"},
    ...
]

## 出力
| 用語 | 説明 |
| --- | --- |
| カバレッジ計算 | ... |
```

### 4-6: 章 9 ビジネス概要

出力: `{outputDir}/09-business-overview.ja.md`\
テンプレ: `{skillDir}/templates/09-business-overview.ja.md`

最初に、業務トランザクションの抽出をサブエージェント（`haiku` / `low`）へ委譲する。入力は 0-4 の I/F の JSON と章 3 の各ファイル、出力は `{workDir}/transactions.json`。

- 抽出の内容: I/F の `description` / `path` / `hasSideEffect` から「業務上完結する取引」を特定し、`{transactionName, actor, triggerIf, sideEffect, relatedCommunities}` に正規化。health check / metrics / 認証エンドポイント等の純技術系は除外。最大 10 件まで集約（多すぎる場合は粒度を上げる）

完了通知を受けてから、その結果と章 5 I/F・章 3 ユースケースを使い、テンプレ §1〜§5 を埋める。サブエージェント（`sonnet` / `medium`）へ委譲し、以下を明示する。

- §1 業務目的: `containerSummaryByPkg`（Phase 0-6-2）と README から 2〜4 段落
- §2 業務トランザクション: 抽出結果を表に。アクター・トリガー I/F リンク・副作用・関連機能リンクを必ず埋める
- §3 業務辞書: 章 8 用語集生成後の結果からドメイン用語のみを抽出（章 8 が未生成なら本章は §3 を空テーブルで残す）
- §4 業務コンテキスト図: アクター → 業務行為 → 本システム → 副作用先 を flowchart で。アクターは円形・本システムは subgraph・外部システムは点線
- §5 業務スコープと除外範囲: 機能 / I/F 検出有無を根拠に「含む / 含まない」を表で明示

委譲プロンプトに「コードから読み取れないビジネス価値（経営目的・KPI 等）の推測は禁止」を明記する。

### 4-7: 章 10 コード構造

出力: `{outputDir}/10-code-structure.ja.md`\
テンプレ: `{skillDir}/templates/10-code-structure.ja.md`

Phase 0-4 「ビルドシステム検出」結果と、Phase 0-2 / 0-2-bis のコードグラフ・fanIn 結果、package.json の dependencies を入力にサブエージェント（`sonnet` / `low`）へ委譲する。

- §1 ビルドシステム: 検出値を表に。パッケージ別ビルド設定も §1.1 で展開
- §2 主要モジュール階層: fanIn 上位ファイルを subgraph（パッケージ別）でグルーピングした flowchart
- §3 デザインパターン: Grep 検出結果（`interface .*Repository` / `class .*Factory` / `EventEmitter` 等）を表に。検出 0 件なら見出しごと残しつつ表は空欄
- §4 主要ファイル一覧: fanIn 上位 30 ファイルをパッケージ別に表化
- §5 主要依存（外部 npm / PyPI / crates）: 全 `package.json` の `dependencies` を集約、バージョン・ライセンス（取得可能なら）・用途を表に。上位 30 件
- §6 ディレクトリ規約: 検出された命名規則を箇条書きで列挙

委譲プロンプトに「fanIn 値・依存バージョン等は集計結果を変えずそのまま記載」「設計の良し悪し評価は禁止」を明記する。

### 4-8: 章 11 コード品質評価

出力: `{outputDir}/11-code-quality.ja.md`\
テンプレ: `{skillDir}/templates/11-code-quality.ja.md`

Phase 0-4 「テスト / Lint / CI 検出」「技術的負債検出」「静的指標集計」結果を入力にサブエージェント（`sonnet` / `low`）へ委譲する。

- §1 テスト構成: 検出されたフレームワークと設定ファイルを表に
- §1.1 テストファイル件数: パッケージ別の `*.test.*` / `*.spec.*` / `__tests__/` カウントを表に（実行は `find ... \| wc -l`）
- §2 テストカバレッジ: `coverage/coverage-summary.json` / `lcov.info` / `.coverage` 等を検出。不能なら全行「未計測」と明記
- §3 Lint / Format 構成: 検出値を表に
- §4 CI/CD 構成: 検出されたワークフローを表に。§4.1 主要パスを flowchart で
- §5 技術的負債: 集計サマリ + ファイル別 top 20
- §6 観測されたパターン / アンチパターン: 静的指標集計結果を表に。集計コマンドも併記
- §7 既知の制約: テンプレのガイダンスに従い列挙

委譲プロンプトに「`Pass` / `Fail` 等の評価判定は禁止、観測値のみを淡々と記述」を明記する。

### 4-9: 章 0 INDEX

出力: `{outputDir}/00-index.ja.md`\
テンプレ: `{skillDir}/templates/00-index.ja.md`

テンプレ §1〜§5 に従い、章構成表・想定読者・生成プロセス図・自動生成と手動更新の運用・既知の制約を出力する。章 1〜11 全ての生成完了後に最終ステップとして実行する（章番号・件数表記が他章の実値に同期するため）。
