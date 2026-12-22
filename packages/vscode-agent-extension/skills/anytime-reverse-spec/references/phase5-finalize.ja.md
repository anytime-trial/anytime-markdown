# Phase 5: 後処理

更新日: 2026-12-22

`anytime-reverse-spec` の手順書。`{skillDir}`・`{workDir}`、モデルと effort、待ち合わせ、成果の受け渡しは `SKILL.md`「委譲の決まり」に従う。

## 5-1: フロントマターの値と確認

下表の値を委譲プロンプトに含め、章を書く側がフロントマター（`anytime-doc-authoring` §1.5 準拠）も書く。この節では、各ファイルの先頭だけを読んで確認する。`updated` は本日付（全章共通）。`c4Scope` のパッケージは `phase1-feature-detail.ja.md` 1-4 の決まりで丸める。

| ファイル | category | c4Scope | excerpt |
| --- | --- | --- | --- |
| `00-index.ja.md` | `basic-design` | `["{systemId}"]` | 「基本設計書のナビゲーション」 |
| `01-system-overview.ja.md` | `basic-design/overview` | `["{systemId}"]` | 「システム全体の構成と責務」 |
| `02-feature-list.ja.md` | `basic-design/features` | `["{systemId}"]` | 「機能（コミュニティ）一覧」 |
| `03.feature-detail/feature-<slug>.ja.md` | `basic-design/feature` | コミュニティの primary role のパッケージ（`pkg_…`） | summary を 1 行に圧縮 |
| `04-data-model.ja.md` | `basic-design/data` | `["{systemId}", "pkg_{データを持つ主なパッケージ}"]` | 「データ永続化（検出された DB 種別）のテーブル定義と関係」 |
| `05-interface.ja.md` | `basic-design/interface` | `["{systemId}", "pkg_{I/F を持つ主なパッケージ}"]` | 「外部 I/F（検出されたプロトコル横断）一覧」 |
| `06-screen.ja.md` | `basic-design/screen` | `["{systemId}", "pkg_{画面を持つ主なパッケージ}"]` | 「画面一覧と主操作の画面遷移図」 |
| `07-data-flow.ja.md` | `basic-design/flow` | `["{systemId}"]` | 「画面 → I/F → 機能 → DB の縦断フロー」 |
| `08-glossary.ja.md` | `basic-design/glossary` | `["{systemId}"]` | 「用語と機能の定義集」 |
| `09-business-overview.ja.md` | `basic-design/business` | `["{systemId}"]` | 「業務目的・業務トランザクション・業務辞書・業務コンテキスト」 |
| `10-code-structure.ja.md` | `basic-design/code-structure` | `["{systemId}"]` | 「ビルドシステム・モジュール階層・デザインパターン・主要ファイル・外部依存」 |
| `11-code-quality.ja.md` | `basic-design/quality` | `["{systemId}"]` | 「テスト・Lint / CI/CD・技術的負債・パターン / アンチパターン」 |

## 5-1.5: `_meta.json` 出力（aidlc 互換メタデータ）

`{outputDir}/_meta.json` を以下のスキーマで出力する。AWS Labs [aidlc-workflows](https://github.com/awslabs/aidlc-workflows) の `reverse-engineering-timestamp.md` 相当のトレーサビリティを提供する。

```json
{
    "version": 1,
    "generated_at": "{ISO 8601 UTC}",
    "analyzer": "anytime-reverse-spec",
    "analyzer_version": "Claude Code v{cli_version}",
    "workspace": "{repoRoot}",
    "repo_name": "{repoName}",
    "files_analyzed": {Phase 0-2 で取得した graph_json.nodes 件数},
    "packages_analyzed": {Phase 0-2 で取得したパッケージ数},
    "communities_named": {Phase 0-1 で `name` 非空のコミュニティ件数},
    "communities_total": {Phase 0-1 の全件数},
    "chapters_generated": [
        "00-index", "01-system-overview", "02-feature-list",
        "03.feature-detail", "04-data-model", "05-interface",
        "06-screen", "07-data-flow", "08-glossary",
        "09-business-overview", "10-code-structure", "11-code-quality"
    ],
    "aidlc_compatibility": {
        "business-overview": "09-business-overview.ja.md",
        "architecture": "01-system-overview.ja.md + 07-data-flow.ja.md",
        "code-structure": "10-code-structure.ja.md",
        "api-documentation": "05-interface.ja.md",
        "component-inventory": "01-system-overview.ja.md §2",
        "technology-stack": "01-system-overview.ja.md §6 + 10-code-structure.ja.md §1",
        "dependencies": "01-system-overview.ja.md §4 + 10-code-structure.ja.md §5",
        "code-quality-assessment": "11-code-quality.ja.md"
    }
}
```

`mode=additive` でも `_meta.json` は **常に上書き**（最新の実行メタデータを反映するため）。

## 5-2: `_community-map.json` 更新

```json
{
    "version": 1,
    "generated_at": "{ISO 8601 UTC}",
    "entries": [
        {
            "community_id": 5,
            "filename": "feature-coverage.ja.md",
            "name_at_generation": "カバレッジ計算",
            "summary_hash": "sha256:..."
        }
    ]
}
```

章 3 を `{outputDir}` へ反映した直後に更新する（`SKILL.md` の実行順 3b）。`additive` モードでは既存エントリを保持して新規分のみ追加し、`diff` モードでは再生成した分も更新する。生成に失敗したコミュニティのエントリは追加も変更もしない（`summary_hash` を更新すると、次回の `diff` で対象から外れるため）。

## 5-3: Markdown 検証

`mcp__mcp-markdown__format_markdown` は Anytime Markdown 拡張が提供する。使えない環境では、出力先によらず下の「ルート外の場合」に従う。

`{outputDir}` が mcp-markdown のルート（`ANYTIME_MARKDOWN_ROOT`。未設定ならサーバーの `cwd`）の**配下にあるか外にあるか**で手段が分かれる。`{outputDir}` の既定は `lep.json` の `workspace.docsPath` で、docs リポジトリ等の別領域を指していることが多い（＝ルート外が既定と考える）。

**ルート配下の場合**: 対象ファイルを列挙し、1 件ずつ `mcp__mcp-markdown__format_markdown(path, mode="fix")` を実行して返り値の `warnings` を集計する。

```bash
# bash 既定（globstar 無効）の ** は 1 階層しか展開されないため find で全階層を列挙する
find {outputDir} -name '*.ja.md' -not -path '*/_eval/*' -print
```

**ルート外の場合**: `format_markdown` は `Access denied: path outside root directory` を返すため使えない。プロジェクトに Markdown の整形コマンドがあれば実行し、警告の行を直す。無ければ目視で直す。続けて `anytime-doc-authoring` §1.5 の点検項目を確認する。

いずれの経路でも、`warnings` または手動確認で NG が出たファイルは 1 度だけ自動修正リトライ（フロントマター・空行・テーブル整形）。再度 NG なら該当ファイル名を提示して中断。

## 5-4: 完了報告

ユーザーへ表示:

```text
[完了] anytime-reverse-spec
- mode: additive
- 対象コミュニティ: 全 50 件中 3 件を新規生成
- 章 0/1/2/4/5/6/7/8/9/10/11: 再生成（各テンプレ準拠）
- `_meta.json`: 出力（aidlc 互換マッピング込み）
- AI 呼び出し: <実数> 回 (Sonnet <n> / Haiku <n>)
- 出力先: {outputDir}
- git status:
  ?? {outputDir}/03.feature-detail/feature-foo.ja.md
  ?? ...
- 次の操作: 内容確認後、git add / commit してください。
```
