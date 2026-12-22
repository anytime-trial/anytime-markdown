# Phase 1: 章 3 機能詳細（コミュニティ単位 AI 生成）

更新日: 2026-12-22

`anytime-reverse-spec` の手順書。`{skillDir}`・`{workDir}`、モデルと effort、待ち合わせ、成果の受け渡しは `SKILL.md`「委譲の決まり」に従う。

各コミュニティに対して 1 ファイル `{outputDir}/03.feature-detail/feature-<slug>.ja.md` を生成。

## 1-1: 対象コミュニティの選別

`mode` に応じて対象を絞り込む。

| mode | 対象 |
| --- | --- |
| `additive` | `_community-map.json` に存在しない `community_id` のみ |
| `diff` | `_community-map.json` の `summary_hash` と現在の `sha256(summary)` が異なるもの + 新規 |
| `wash-away` | 全コミュニティ（事前にディレクトリを削除済み） |

`option.community` 指定時はそのコミュニティ 1 件のみに絞り込む。

## 1-2: スラグ生成

```bash
slugify() {
    local name="$1"
    local id="$2"
    local label="$3"
    local s
    s=$(echo "$name" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | sed 's/[^a-z0-9-]//g' | sed 's/--*/-/g' | sed 's/^-\|-$//g')
    # 日本語 name は ASCII 化で全部削れて空になるため、label-id でフォールバック
    if [ -z "$s" ]; then
        s="${label}-${id}"
    fi
    if [ ${#s} -gt 32 ]; then
        s="${s:0:32}-$(echo $id | cut -c1-8)"
    fi
    echo "feature-${s}"
}
```

> [!NOTE]
> name に英字が含まれない場合（CJK のみ）、現行 sed フィルタ後に空文字となるため必ず fallback が発火する。例: name="スクリプトトレース" + label="trail-activity" + id=5 → `feature-trail-activity-5`。

### スラグ衝突対策

英単語のみ含む CJK 混在 name は、フィルタ後の文字列が他コミュニティと衝突する場合がある（例: name="CMS サービス層" と "CMS中核" は両方 `cms` に潰れる）。生成後に全件の slug 集合を検査し、重複があれば該当 slug 全件に `-${id}` を付加する。

```bash
slugifyAll() {
    # 入力: TSV (id\tlabel\tname)、出力: TSV (id\tlabel\tname\tslug)
    awk -F'\t' '...' | dedupe-with-id-suffix
}
```

## 1-3: コミュニティ単位のサブエージェント生成

サブエージェント（`sonnet` / `medium`）にコミュニティごとに委譲する。1-4 のフロントマターの値は、メインが埋めてプロンプトに含める。

```text
以下のコミュニティについて、機能設計書 Markdown を生成してください。

## テンプレ準拠（必須）
1. まず {skillDir}/templates/03-feature-detail.ja.md を Read する
2. テンプレの章番号体系（## 1. 〜 ## 8.）と縦軸順序を厳守する
3. テンプレ内の `<!-- ガイダンス: ... -->` コメントは内容を埋める指示。最終出力に残さない
4. frontmatter の `{{...}}` プレースホルダは実値で置換する（updated は本日付）
5. テンプレが空セクション省略を許可しているサブセクションは、根拠データが無ければ見出しごと削除可

## 入力
- outputFile: {stageDir}/03.feature-detail/{1-2 のスラグ}.ja.md の絶対パス
- frontmatter: {1-4 の値}
- communityId: {community_id}
- name: {community_name}
- summary: {community_summary}
- mappings: {primary/secondary/dependency 別の C4 要素 ID 一覧}
- topMembers: {fanIn 上位 10 個のノード（ファイル）情報: id, label, package, fanIn}
- allMembers: {全メンバーのノード（ファイル）ID 配列}
- specCandidates: {Phase 0-6-1 で抽出した既存仕様書のうち、本コミュニティの mappings パッケージと c4Scope が重なるもの。0 件なら §6.3 を見出しごと削除}
- containerSummaryByPkg: {Phase 0-6-2 で抽出したパッケージ責務記述。§1.1 目的の構造的視点で利用}

## 制約
- 書いてよいのは {outputFile} の 1 件だけ。ソースコードと他の章は変更しない
- ノードは TS モジュール（ファイル）粒度。関数情報は含まれない
- 各 topMembers ファイルから「公開 export かつ被参照のある関数」を抽出すること（Serena が接続されていれば次の 2 手順。無ければ `export` の行を検索し、該当箇所だけを Read する）
  - まず `get_symbols_overview` で当該ファイルの関数一覧を取得
  - 関数本体が必要な場合のみ `find_symbol include_body=true` で読む（Read 全件は禁止）
- 抽出する関数は各ファイル最大 3 個まで（合計でおおむね 30 個以内）
- mermaid 内のラベルでは <br/> 以外の HTML タグを使わないこと（strict モード制約）
- 関数シグネチャの `<` / `>` はテーブルセル内で `&lt;` / `&gt;` にエスケープ

## 内容深度（テンプレ §1〜§8 の埋め方）

### §1 目的とスコープ
- §1.1 目的: summary をそのまま貼らず、背景・アプローチ・受益者・構造的視点を 2〜4 段落で展開する（containerSummaryByPkg を活用）
- §1.2 想定読者: パッケージ構成・関連 I/F から自然に導出可能な役割を 2〜4 項目（バックエンド開発者 / API クライアント / レビュアー 等）
- §1.3 スコープ: allMembers と mappings の境界を根拠に「含む / 含まない」を表で明示

### §2 ユースケース / シナリオ
- 主要関数 + 関連 I/F + 関連 DB から推定可能なシナリオを 2〜4 件
- 各シナリオは 3〜6 行の説明 + sequenceDiagram 1 枚
- コードから推定できないシナリオは書かない（捏造禁止）

### §3 設計概要
- §3.1 構成パッケージ / モジュール: allMembers をパッケージ × モジュールで集約、メンバー数併記
- §3.2 主要関数: 抽出結果を表に
- §3.3 内部フロー: fanIn 上位ファイル間の依存を flowchart で（15 ノード以内）

### §4 入出力 I/F
- §4.1 入力: 引数型 + 外部 I/F リンク `[I/F: <name>](../05-interface.ja.md#<name>)`
- §4.2 出力: 戻り値型 + 副作用（DB 書き込みは ``[`table`](../04-data-model.ja.md#table)`` 形式）

### §5 依存関係
- mappings_json の role='primary' / 'secondary' / 'dependency' を §5.1 / §5.2 / §5.3 に割り当て

### §6 関連リソース
- §6.1 関連 DB テーブル: 関数ボディの SQL から検出した対象テーブル（読込/書込/双方向の操作種別を必ず記載）
- §6.2 関連 API / MCP: 章 5 へのアンカーリンク
- §6.3 関連設計書: specCandidates をリンク。0 件なら見出しごと削除

### §7 設計判断・トレードオフ
- コード構造から推測可能な判断のみ書く（パッケージ分割の根拠 / インターフェース抽象 / 同期戦略など）
- 推測不能な場合は表行を「設計判断 1」のようなプレースホルダで埋めず **セクションごと削除** する

### §8 制約 / 既知の課題
- マッピングと実態の乖離（下記の整合性チェック）
- 関数ボディの TODO / FIXME / HACK
- 性能制約・WSL 制約・非推奨 API
- 該当 0 件ならセクションごと削除

## 整合性チェック（出力前必須）
- mappings に指定された C4 要素 ID の package と、allMembers の package が乖離している場合は §8 制約セクションに格上げして注記する（例: 「DB のメタは trace-* だが実メンバーは trail-activity/* に存在する。要メタ再生成」）
- 乖離検出条件: mappings 全要素のパッケージ集合と、allMembers のパッケージ集合の和集合に対するジャッカード係数が 0.3 未満

## 返答
本文は返さない。出力パス・§8 に書いた乖離の有無・埋められなかったセクションだけを数行で返す。
```

## 1-4: フロントマター付与

各ファイルの先頭に以下を付ける（`anytime-doc-authoring` §1.5 準拠）。`updated` は本日付（再生成時に更新）。

```yaml
---
title: "機能設計書: {community_name}"
date: "{today}"
updated: "{today}"
type: "spec"
lang: "ja"
author: "Claude Code v{cli_version}"
category: "basic-design/feature"
excerpt: "{summary を 1 行に圧縮}"
c4Scope:
    - "pkg_{primary role のパッケージ 1 つ目}"
    - "pkg_{primary role のパッケージ 2 つ目}"
communityId: {community_id}
communityName: "{community_name}"
summaryHash: "sha256:{hex}"
---
```

`{cli_version}` は `claude --version` の出力から数字部分のみ抽出。

`c4Scope` に書けるのは `{systemId}` と `pkg_<packages 直下のディレクトリ名>` だけ（`anytime-doc-authoring` §1.5）。C4 要素 ID は次のとおり直してから書く。

- コンポーネントの ID（`pkg_trail-activity/coverage` 等）は、`/` より前の `pkg_trail-activity` に丸める。
- 丸めて重複したものは 1 つにする。
- `pkg_` で始まらない要素（DB・外部システム等）は書かない。残るパッケージが無ければ `{systemId}` だけを書く。

本文の表に書く C4 要素 ID は丸めない。

## 1-5: 失敗ハンドリング

サブエージェントが失敗した、または完了後の確認（`SKILL.md`「成果の受け渡し」）を通らないコミュニティはスキップしてログに記録。他コミュニティは続行する。
