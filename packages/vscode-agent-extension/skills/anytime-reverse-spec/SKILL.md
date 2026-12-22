---
name: anytime-reverse-spec
disable-model-invocation: true
argument-hint: "[chapter=N|all] [mode=additive|diff|wash-away] [community=ID] [dry-run] [evaluate=true] | <外部サイトの URL> [only=design|ux|report]"
description: "手動起動専用（`/anytime-reverse-spec`。モデルは自動起動しない）。Trail DB のコードグラフ・DB スキーマ・外部 I/F・画面定義から基本設計書一式を自動生成する（「基本設計書を生成」「basic-design」「リバース設計書」）。任意リポジトリ対応（outputDir / repoRoot / schemaGlobs / interfaceGlobs / screenGlobs）。引数に URL、または「外部サイトのデザインを抽出」「UI/UX をリバースエンジニアリング」「このサイトの DESIGN.md を作って」「ユーザビリティ評価」「アクセシビリティを診断」を渡すと外形リバースモード（references/ux-archeologist.ja.md）。手元の CSS/スクリーンショットからは design-md、暗黙知の明文化は anytime-dev-retro。"
---

# /anytime-reverse-spec

更新日: 2026-12-22

`anytime-reverse-codegraph` でコミュニティに `name` / `summary` / `mappings_json` が付与済みであることを前提に、`{outputDir}` 配下に基本設計書 11 章と `_meta.json` を生成する。任意のリポジトリに適用可能。本体は入口・実行順・委譲の決まりだけを持ち、各 Phase の手順は `references/` に置く。

> **会話が圧縮されたら、作業を続ける前に、実行中の Phase の手順書（下表）と本ファイルを Read し直す。** 圧縮後に残るのは本ファイルの先頭の約 5,000 トークンだけで、手順書の内容は残らない。生成済みの章はやり直さず、`{workDir}` と `{outputDir}` の実物を見て続きから再開する。

## 必ず守ること

- Trail DB は**読み取り専用**。コミュニティへの書き込みは `anytime-reverse-codegraph` の責務。
- `mode=wash-away` は章 3 のファイルを削除するため、削除の前に必ずユーザーへ確認する。
- 章 3 の既存ファイルは、本スキルが生成したものと確かめられない限り上書きしない（「手動編集保護の検証」）。
- コードから読み取れないことを書かない。
- 出力はテンプレ（`{skillDir}/templates/`）に従い、`<!-- ガイダンス -->` と `{{placeholder}}` を残さない。
- 生成物はまず `{stageDir}` に書き、確かめてから `{outputDir}` へ反映する（「成果の受け渡し」）。`dry-run` では、メインもサブエージェントも `{outputDir}` への書き込み・削除・整形をしない。
- 各 Phase は、手順書を Read してから始める。

`{skillDir}` は `${CLAUDE_SKILL_DIR}`。手順書の中の `{skillDir}` もこの値に読み替える（変数が置き換わらずに見えている環境では、本ファイルのあるディレクトリの絶対パスを使う）。

`{workDir}` は、実行開始時に `mktemp -d -t anytime-reverse-spec.XXXXXX` で作る中間ファイル置き場、`{stageDir}` は `{workDir}/out` である。作ったら `{workDir}/run.json` に `repoRoot`・`outputDir`・実行オプションを書き、パスを表示する。会話の圧縮後にパスが分からなくなったら、`ls -dt "${TMPDIR:-/tmp}"/anytime-reverse-spec.*` のうち `run.json` が今回の実行と一致するものを使う。

## モードの選択

| 引数 | モード | 読む手順書 |
| --- | --- | --- |
| `evaluate=true` | 評価 | `references/evaluation.ja.md` |
| URL、または外部サイトのデザイン抽出・UI/UX 評価の依頼 | 外形リバース | `references/ux-archeologist.ja.md` |
| それ以外 | 基本設計書の生成（本編） | 下の実行順 |

外形リバースモード（旧 `anytime-ux-archeologist`）は、ソースコードにアクセスできない稼働中の Web アプリを対象に、`DESIGN.md`・`ux-concept.md`・`ux-report.md` を出力する。外形リバースモードでは、本編の前提ガードと Phase 0〜5 を実行しない。評価モードでは、ガード 1（`repoRoot` の解決）と `{outputDir}` の解決だけを行い、ほかのガードと Phase 0〜5 は実行しない。CSS/Tailwind 設定やスクリーンショットが手元にある場合はスキル `design-md`（あれば）、暗黙知の明文化は `anytime-dev-retro` の doctrine 抽出モードを使う。

## 本編の実行順

| 順 | 内容 | 読む手順書 | 始める条件 |
| --- | --- | --- | --- |
| 1 | 前提ガード | `references/preconditions.ja.md` | — |
| 2 | Phase 0 入力の収集 | `references/phase0-input.ja.md` | ガードを通過 |
| 3 | Phase 1 章 3 機能詳細 | `references/phase1-feature-detail.ja.md` | Phase 0 の委譲が全件完了 |
| 3b | `_community-map.json` の更新（5-2） | `references/phase5-finalize.ja.md` | 章 3 の反映が完了。ここで更新しないと、中断後の再実行で生成済みの章 3 を手動作成と誤る |
| 4 | Phase 2・3 章 4 データモデル、章 5 I/F | `references/phase2-4-chapters.ja.md` | Phase 0 の委譲が全件完了（Phase 1 と並行してよい） |
| 5 | Phase 4 章 1・2・6・8・10・11 | 同上 | Phase 1〜3 が全件完了 |
| 6 | Phase 4 章 7・9 | 同上 | 章 3・5・6・8 が完了（章 9 は章 8 の用語を使う） |
| 7 | Phase 5 前半 フロントマターの確認・`_meta.json` | `references/phase5-finalize.ja.md` | 章 1〜11 が完了 |
| 8 | Phase 4-9 章 0 INDEX | `references/phase2-4-chapters.ja.md` | 章 1〜11 が完了 |
| 9 | Phase 5 後半 Markdown 検証・完了報告 | `references/phase5-finalize.ja.md` | 全ファイルが出力済み |

`chapter=N` のときは、Phase 0 のうちその章に要るものだけを集め、その章だけを生成する。始める条件は、今回の実行で起動した委譲だけに当てはめる。ほかの章の内容が要る場合は、`{outputDir}` の既存ファイルを読む。後処理は `_meta.json` と Markdown 検証（生成したファイルのみ）、章 3 のときは `_community-map.json` の更新も行う。

## 委譲の決まり

**待ち合わせ**: Claude Code のサブエージェントは既定でバックグラウンドで動き、起動した呼び出しはすぐ戻る。次の順へ進む前に、始める条件にある委譲の**完了通知を全件受け取る**。通知の前に結果を推測して書かない。待つ間のポーリングもしない。完了通知を受けたら、「成果の受け渡し」の確認をする。

**モデルと effort**: `Agent` の `model` と `effort` を必ず両方渡す。`effort` 引数は明示的に求められたときだけ使う仕様のため、下表をその明示的な指示とする。ユーザーの指定があれば優先する。`model` を省くと親のモデルを継承する。

| 作業 | model | effort |
| --- | --- | --- |
| Phase 0 の抽出、README の探索、画面の 1 文要約（章 6） | `haiku` | `low` |
| 章 4・5・8・10・11（抽出結果の整理と説明文） | `sonnet` | `low` |
| 章 3・9（コードと業務の読み取り）、評価モードの採点 | `sonnet` | `medium` |

章 0・1・2・6・7 は、集計と転記が中心のためメインが組み立てる。

出力が条件を満たさないときは、同じ条件で再実行せず、effort を 1 段上げて 1 回だけ再委任する。

**並行数**: 空きメモリが 10GB 以上で 3、6〜10GB で 2、6GB 未満は逐次。プロジェクトに並行数の規約があればそちらに従う。

**成果の受け渡し**: 結果の本文を返させると、章の全文が親の文脈にたまる。サブエージェントには**担当の出力ファイル 1 件だけ**への書き込みを許し、返答は「出力パス・件数・問題点」の数行に限る。ファイルを書けない `Explore` は使わない。

- 抽出結果の JSON は `{workDir}/<タスク名>.json` に書かせ、後続の委譲にはパスを渡す。
- 章の Markdown は、`{outputDir}` と同じ相対パスで `{stageDir}` に書かせる。メインが組み立てる章と JSON も同じ場所に書く。手順書の「出力: `{outputDir}/…`」は、反映後の場所を表す。
- 完了通知のあと、`{stageDir}` のファイルが在り、空でなく、ガイダンスが残っていないことを確かめてから `{outputDir}` へコピーする。確かめられないものはコピーせず失敗として扱う（`{outputDir}` に前回のファイルが在っても、成功とみなさない）。
- 後続の章が読む入力は `{stageDir}` を優先し、無ければ `{outputDir}` の既存ファイルを使う。
- `dry-run` のときはコピーせず、`{outputDir}` との差分だけを表示する。`mode=wash-away` の削除も行わず、削除の対象を一覧で示す。

**委譲プロンプトに毎回書くこと**（本スキルの本文も会話も引き継がれないため）:

1. 書いてよいファイルの絶対パス 1 件と、それ以外は変更禁止であること
2. 該当テンプレの絶対パス（`{skillDir}` は展開して渡す）と「Read してから生成する」こと
3. `<!-- ガイダンス -->` を残さないこと、根拠の無いことを書かないこと
4. 入力の JSON・章ファイルの絶対パス
5. フロントマターの値（章 3 は `phase1-feature-detail.ja.md` 1-4、ほかは `phase5-finalize.ja.md` 5-1 の表）
6. 返答は出力パス・件数・問題点だけにすること

## オプション

スキル呼び出し時の引数として以下を解釈する。指定がなければ既定値を使う。

| オプション | 値 | 既定 | 効果 |
| --- | --- | --- | --- |
| `mode` | `additive` / `diff` / `wash-away` | `additive` | 既存ファイル保護 / 差分更新 / 全削除全生成 |
| `chapter` | `1`〜`11` または `all` | `all` | 特定章のみ生成（1: システム概要 / 2: 機能一覧 / 3: 機能詳細 / 4: データモデル / 5: 外部 I/F / 6: 画面仕様 / 7: データフロー / 8: 用語集 / 9: ビジネス概要 / 10: コード構造 / 11: コード品質評価） |
| `community` | コミュニティ ID（数値） | 未指定 | 章 3 で特定コミュニティのみ再生成 |
| `dry-run` | `true` / `false` | `false` | 出力先には書かず diff のみ表示 |
| `outputDir` | 絶対パス | `lep.json` の `workspace.docsPath` フィールドの値。未設定時は `{repoRoot}/basic-design` | 設計書の出力先ディレクトリ。Anytime Trail の設定ファイル lep.json（`<workspace>/.anytime/trail/lep.json` 等）の `workspace.docsPath` を設定しておけば docs リポジトリ等別領域へ自動的に書き出される。未設定時のみ自ワークスペース（`{repoRoot}/basic-design`）にフォールバックする。明示指定すれば設定値より優先 |
| `repoRoot` | 絶対パス | VS Code 設定 `anytimeTrail.workspace.path` の値（未設定時は、現在の Git リポジトリのコードグラフが Trail DB に在る場合だけそれを使い、無ければガード 1 で中断） | 解析対象リポジトリのルート（スキーマ・API ファイルの検索起点）。**Anytime Trail でコード解析を実行した対象パス**と一致する必要がある。`pwd` を**確認なしには使わない**（解析対象と乖離して誤った設計書を生成する事故を防ぐため） |
| `systemId` | 文字列 | `sys_{repoName}` | c4Scope に使う C4 システム ID |
| `schemaGlobs` | glob 配列（`repoRoot` 起点） | `["**/migrations/**/*.sql", "prisma/schema.prisma", "**/schema.prisma", "**/schema/**/*.{ts,js,sql}", "**/entities/**/*.{ts,js}", "**/models/**/*.{ts,js,py,rb}", "db/structure.sql"]` | データ永続化定義の検索範囲。SQL DDL（PostgreSQL / MySQL / Supabase 等）、SQLite テーブル定義、Prisma / Drizzle / TypeORM / Sequelize / SQLAlchemy / ActiveRecord などの ORM スキーマを横断的に拾う。サブエージェントが内容から DB 種別を判定する。該当ファイル 0 件なら章 4 を「データ永続化未検出」プレースホルダで縮退生成 |
| `interfaceGlobs` | glob 配列（`repoRoot` 起点） | `["packages/*/src/**/*.{ts,js}", "src/**/*.{ts,js,py,go,rb}", "app/**/route.{ts,js}", "pages/api/**/*.{ts,js}", "**/handlers/**/*.{ts,js,py,go}"]` | プログラム外部 I/F 定義の検索範囲。REST（Express / Hono / Fastify / Koa / Next.js Route Handlers）、GraphQL リゾルバ、gRPC サービス、tRPC、MCP ツール、CLI コマンド、Webhook ハンドラなどを統合的に拾う。サブエージェントが種別（HTTP / GraphQL / MCP / CLI 等)を判定して章 5 のセクション分けに反映する |
| `screenGlobs` | glob 配列（`repoRoot` 起点） | `["app/**/page.{tsx,jsx,vue,svelte}", "pages/**/*.{tsx,jsx,vue,svelte}", "src/pages/**/*.{tsx,jsx,vue,svelte}", "src/views/**/*.{tsx,jsx,vue,svelte}", "src/screens/**/*.{tsx,jsx}", "**/router*.{ts,js,tsx}", "**/routes.{ts,js,tsx}", "packages/*-extension*/src/**/*Webview*.{ts,tsx}"]` | 画面（ユーザー視点の View / Page）と画面遷移定義の検索範囲。Next.js App/Pages Router、React Router、Vue Router、Svelte routes、VS Code 拡張の WebView を横断的に拾う。サブエージェントがファイルから「画面 ID（パス or コンポーネント名）」「画面名」「主操作と遷移先」を抽出し、章 6 の画面一覧と遷移図に使う。0 件なら章 6 を「画面未検出（バックエンド/ライブラリ）」プレースホルダで縮退生成 |
| `evaluate` | `true` / `false` | `false` | `true` の場合、章生成 (Phase 0〜5) はスキップし、評価モード (Phase E1〜E4) のみ実行する。`outputDir` 直下の markdown を git HEAD と比較して 3 軸 (Intent / Design / Completeness) で採点 |
| `candidateDir` | 絶対パス | 未指定時は `outputDir` を使用 | 評価モードで採点対象とするディレクトリ。通常は `outputDir` と同一でよいが、テスト時など別ディレクトリと比較したい場合に明示 |

> [!IMPORTANT]
> `mode=wash-away` 指定時のみユーザー確認を必須とする（章 3 ファイル削除を伴う）。`_eval/` 配下 (評価レポート出力先) は wash-away の削除対象外。

## モード別動作

```mermaid
flowchart TD
    Start["スキル起動"] --> ReadMap["_community-map.json 読み込み<br/>(無ければ空 entries)"]
    ReadMap --> ListDB["mcp-trail list_communities"]
    ListDB --> ModeBranch{"mode 判定"}
    ModeBranch -- "additive" --> AddFilter["既存 community_id を除外"]
    ModeBranch -- "diff" --> DiffFilter["summary_hash 変化分 + 新規"]
    ModeBranch -- "wash-away" --> Confirm["ユーザー確認<br/>(03.feature-detail 全削除予告)"]
    Confirm -- "承認" --> Wipe["03.feature-detail 削除"]
    Confirm -- "拒否" --> End["中断"]
    AddFilter --> Generate["対象コミュニティ生成"]
    DiffFilter --> Generate
    Wipe --> Generate
    Generate --> UpdateMap["_community-map.json 更新"]
    UpdateMap --> RollUp["章 1/2/4/5/6/7/8/9/10/11 ロールアップ<br/>(各テンプレ準拠)"]
    RollUp --> Meta["_meta.json 出力<br/>(aidlc 互換マッピング)"]
    Meta --> Index["章 0 INDEX 生成<br/>(章番号・件数を実値同期)"]
    Index --> Validate["Markdown 検証<br/>(format_markdown / 手動)"]
    Validate --> Done["完了報告"]
```

| 項目 | additive | diff | wash-away |
| --- | --- | --- | --- |
| 章 3 既存ファイル（変更なし） | 保護 | 保護 | 削除 |
| 章 3 既存ファイル（summary 変化） | 保護 | 再生成 | 削除→再生成 |
| 章 3 新規コミュニティ | 生成 | 生成 | 生成 |
| 章 3 削除済みコミュニティのファイル | 保護（残存） | 保護（残存）+ 警告 | 削除 |
| 章 0/1/2/4/5/6/7/8/9/10/11 | 常に再生成 | 常に再生成 | 常に再生成 |
| `_meta.json` | 常に上書き | 常に上書き | 常に上書き |
| ユーザー確認 | 不要 | 不要 | 必須 |

### 手動編集保護の検証

`additive` / `diff` モードで章 3 既存ファイルを保護する際、ファイルが本スキル生成由来かを以下で判定する。

1. フロントマターに `communityId` フィールドが存在
2. `_community-map.json` に該当 `community_id` がある
3. 両方が一致

不一致（手動作成・名称衝突）の場合、警告を出してユーザーに対応指示。スキルは中断する（自動マージ・自動上書きは禁止）。

## 出力先

`{outputDir}` の解決順序:

1. オプション `outputDir` で絶対パスが明示されていればそれを使う
2. `lep.json`（探索順は precedence 低→高で `~/.anytime/trail/lep.json` < `{repoRoot}/.anytime/trail/lep.json` < `{repoRoot}/.anytime/trail/lep.local.json`）の `workspace.docsPath` フィールドに値があればそれを使う。docs リポジトリ等、解析対象とは別領域に設計書を集約したい場合はこちらに設定する
3. いずれも未指定なら自ワークスペース（`{repoRoot}/basic-design`）に出力する

`pwd` ではなく `repoRoot` を起点にするため、devcontainer ホストから別パスの実体リポジトリ（例: `/host-mount/<repo>`）を解析する場合でも、出力先が解析対象と乖離しない。

`references/phase0-input.ja.md` 0-2 の `lep.json` 探索と同じロジック（precedence 低→高でマージ）で `workspace.docsPath` を抽出し、ディレクトリの実在を確認した上で `{outputDir}` に採用する。実在しない場合は `mkdir -p` で作成する（権限エラーは中断）。

| 保存先 | 内容 | 対応テンプレ |
| --- | --- | --- |
| `{outputDir}/00-index.ja.md` | ナビゲーション（章 0） | `templates/00-index.ja.md` |
| `{outputDir}/01-system-overview.ja.md` | システム概要（章 1） | `templates/01-system-overview.ja.md` |
| `{outputDir}/02-feature-list.ja.md` | 機能一覧（章 2） | `templates/02-feature-list.ja.md` |
| `{outputDir}/03.feature-detail/feature-<slug>.ja.md` | 機能詳細（章 3、コミュニティ別） | `templates/03-feature-detail.ja.md` |
| `{outputDir}/03.feature-detail/_community-map.json` | コミュニティ ID → ファイル名 索引 | — |
| `{outputDir}/04-data-model.ja.md` | データモデル（章 4、テーブル別カラム詳細含む） | `templates/04-data-model.ja.md` |
| `{outputDir}/05-interface.ja.md` | 外部 I/F（章 5） | `templates/05-interface.ja.md` |
| `{outputDir}/06-screen.ja.md` | 画面仕様（章 6、画面一覧 + 主操作の画面遷移図） | `templates/06-screen.ja.md` |
| `{outputDir}/07-data-flow.ja.md` | データフロー（章 7） | `templates/07-data-flow.ja.md` |
| `{outputDir}/08-glossary.ja.md` | 用語集（章 8） | `templates/08-glossary.ja.md` |
| `{outputDir}/09-business-overview.ja.md` | ビジネス概要（章 9） | `templates/09-business-overview.ja.md` |
| `{outputDir}/10-code-structure.ja.md` | コード構造（章 10） | `templates/10-code-structure.ja.md` |
| `{outputDir}/11-code-quality.ja.md` | コード品質評価（章 11） | `templates/11-code-quality.ja.md` |
| `{outputDir}/_meta.json` | リバースエンジニアリングメタデータ（aidlc 互換マッピング含む） | — |

テンプレの章番号体系（`## 1.` / `### 1.1`）と縦軸順序（目的とスコープ → ユースケース → 設計概要 → I/F → 依存 → 関連リソース → 設計判断 → 制約）は変えない。内容が無いセクションの扱い（`-` で埋めるか見出しごと削るか）は、テンプレ内のガイダンスに従う。

## エラー処理

| 失敗ポイント | 動作 |
| --- | --- |
| Trail DB に命名済みコミュニティ 0 件 | 中断。「先に anytime-reverse-codegraph を実行」 |
| Trail DB の命名済みカバレッジ 30% 未満 | **警告のみ表示して続行**。中断しない |
| `mcp-trail` サーバ無応答 | 中断。「VS Code 拡張 (Anytime Trail) を起動」 |
| サブエージェント失敗（章 3 個別） | 該当ファイル生成スキップ + ログ。他コミュニティ続行。最後に失敗一覧を提示 |
| Markdown 検証（5-3）で NG | 自動修正 1 回リトライ。再度 NG なら該当ファイル名提示して中断 |
| 外部 I/F 抽出 0 件（`interfaceGlobs` マッチなし、または該当ファイルから I/F を 1 件も検出できず） | 章 5 を空テーブルで生成 + 警告 |
| データ永続化定義 0 件（`schemaGlobs` マッチなし） | 章 4 を「データ永続化未検出」プレースホルダで生成 + 警告（章 4 自体は生成） |
| ビルドシステム検出 0 件（章 10 用） | §1 を「ビルドシステム未検出」プレースホルダで生成 + 警告。§4 fanIn ファイル一覧は Trail DB から続行 |
| テストフレームワーク検出 0 件（章 11 用） | §1〜§2 を「テスト構成未検出」プレースホルダで生成 + 警告。§3〜§6 は続行 |
| カバレッジレポート未検出 | §2 全行「未計測」で生成（警告なし、検出失敗は正常系として扱う） |
| 業務トランザクション抽出 0 件（章 9 用） | §2 を空テーブルで生成 + 警告。他節は続行 |
| 出力先書き込み権限なし | 中断。`{outputDir}` の git 状態・ディレクトリ存在確認を促す |
| メモリ不足（実行中） | 章 3 の並行数を 1 に縮退。それでも不足なら中断 |
| 手動編集された章 3 ファイルを検出 | 中断。`communityId` の整合性違反を警告 |

## ロギング

- 各 Phase 開始・完了を ISO 8601 UTC タイムスタンプ付きで標準出力（例: `[2026-05-04T05:32:11.123Z] [INFO] Phase 1 開始 (対象 N 件)`）
- AI 呼び出し回数とトークン概算を最後にサマリ
- silent catch（`catch { /* skip */ }`）禁止: 必ずコミュニティ ID（または対象識別子）とエラー内容を併記
- ERROR ログには `Error.stack` を含める

> [!NOTE]
> 親エージェントのプロジェクト規約（`CLAUDE.md` / `AGENTS.md` / `GEMINI.md` 等）にロギング規約が定義されている場合は、そちら（時刻フォーマット・出力先・冗長度）を上書き優先する。本セクションは規約が無い環境でのデフォルト挙動。

## スキル本体を改修したとき

`references/verification.ja.md` の検証ステージで動作を確かめる。
