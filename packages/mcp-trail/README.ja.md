# @anytime-markdown/mcp-trail

Anytime Trail（VS Code 拡張）の Trail DB (`activity.db`) を MCP 経由で操作するためのサーバー。\
C4 モデルの参照と、コード解析パイプラインの起動を MCP ツールとして公開します。

[English](./README.md) | 日本語


## 1. 前提

- 読み取り系・書き込み系ツールは `activity.db` (SQLite) に直接アクセスするため、Anytime Trail サイドバーが起動していなくても動作します。
- ただし `analyze_*` 系（コード解析パイプライン）は VS Code 拡張側のロジックを呼び出すため、`TrailDataServer` が起動していることが必要です。
    - 既定: `http://localhost:19841`（`anytimeTrail.viewer.port` で変更可）
- 書き込み系は `TrailDataServer` 起動時は HTTP 経由（in-memory 整合性維持）、未起動時は `better-sqlite3` でファイルを直接開いて WAL モードで書き込み、close 時に checkpoint します。
- Node 22 以上（`fetch` AbortSignal.timeout / WebSocket）。


## 2. MCP サーバー登録

`/anytime-markdown/.mcp.json` または各環境の MCP 設定に登録します。

```json
{
  "mcpServers": {
    "mcp-trail": {
      "command": "npx",
      "args": ["tsx", "packages/mcp-trail/src/stdio.ts"],
      "cwd": "/anytime-markdown"
    }
  }
}
```

環境変数で既定値を上書き可能:

| 変数 | 用途 |
| --- | --- |
| `TRAIL_SERVER_URL` | 稼働中のサーバーを特定できないときの `serverUrl`（例: `http://localhost:19842`） |
| `TRAIL_REPO_NAME` | `repoName` の既定値（例: `anytime-markdown`） |
| `TRAIL_HOME` | Trail 関連ファイル一式の格納ルート（既定: `<workspace>/.anytime/trail`） |
| `TRAIL_WORKSPACE_PATH` | ワークスペースの絶対パス。`TRAIL_HOME` 未設定時の解決基点（`workspacePath` 引数の次に優先）と `repoName` 既定値（basename）に使用 |
| `MCP_TRAIL_FORCE_DIRECT` | `1` で `TrailDataServer` 生存チェックを skip し、書き込みも常に SQLite 直書きにする（CI / バッチ向け） |

> [!NOTE]
> `activity.db` / `caravan-book.db` の格納先は `${TRAIL_HOME}/db/` に統一されており、個別の `*_DB_PATH` 環境変数は廃止されています。

DB パスの解決先:

- `${TRAIL_HOME}/db/activity.db`（既定: `<workspace>/.anytime/trail/db/activity.db`）
- `TRAIL_HOME` 未設定時のワークスペースルートは **`workspacePath` 引数 > `TRAIL_WORKSPACE_PATH` > `process.cwd()`** の順で解決する（`src/dbPath.ts` の `resolveWorkspacePath` が単一の入口）
- **cwd へ落ちたときは stderr に警告を出す**。cwd 基準の解決は別ワークスペースの DB を掴み得るため、暗黙のまま通さない。`.mcp.json` の `env` で `TRAIL_WORKSPACE_PATH` を明示するのが推奨構成
- `caravan-book.db` は不在なら throw する（**ディレクトリも DB も作らない**）。作ってしまうとスキーマ完備の空 DB になり、以降のクエリが一律 0 件を返して「該当なし」と区別が付かなくなるため


## 3. 共通パラメータ

ほぼ全てのツールで以下を受け取ります（省略可）。

| パラメータ | 型 | 既定値 | 説明 |
| --- | --- | --- | --- |
| `serverUrl` | string | 対象ワークスペースの `activity.db` を開いているサーバー → `TRAIL_SERVER_URL` → `http://localhost:19841` | TrailDataServer の URL。稼働中のサーバーは `activity.db` の隣の `trail-server.json` で特定する |
| `repoName` | string | カレントディレクトリの basename | 対象リポジトリ名（C4 モデル参照キー） |


## 4. ツール一覧

主要ツールをカテゴリ別に整理しています。

### 4.1 C4 モデル参照（読み取り）

| ツール | 用途 |
| --- | --- |
| `get_c4_model` | 現在の C4 モデル全体（要素・関係）を取得する |
| `list_elements` | C4 要素の ID / type / name 一覧を簡略表示する |

> [!NOTE]
> C4 モデルの正は `analyze_current_code` の自動生成です。MCP からの手動編集ツール（要素・関係・グループの追加・変更・削除と `list_relationships`）は、利用が手動構築期（2026-04）に限られていたため 2026-08-19 に削除しました。手入力の C4 データそのもの（`list_groups` を含む）も 2026-12-21 に廃止しました。


### 4.2 解析パイプライン起動

VS Code 拡張のコマンド（`Anytime Trail: コード解析` 等）と同じ処理を HTTP 経由で起動します。VS Code 拡張が稼働中である必要があります。\
並行起動は `analysisInProgress` で排他制御され、進行中の場合は `409 Conflict` が返ります。

| ツール | 主要パラメータ | 用途 |
| --- | --- | --- |
| `analyze_current_code` | `workspacePath?` / `tsconfigPath?` / `includeProgress?`（既定 `true`） | C4 / コードグラフ解析を起動する。`Anytime Trail: コード解析` 相当。`includeProgress = true` のとき WebSocket 進捗ログを応答に同梱する |
| `analyze_release_code` | （共通のみ） | リリース別 C4 / コードグラフ解析。`activity_release_code_graphs` を全削除して再生成する。`Anytime Trail: リリース別コード解析` 相当 |
| `get_analyze_status` | （共通のみ） | 現在進行中の解析タスク種別と開始時刻を取得する |

> [!NOTE]
> セッションログの取り込み（旧 `analyze_all`）はデーモンのパイプラインが自走するため、MCP からの起動導線は 2026-08-19 に削除しました。

> [!IMPORTANT]
> `analyze_current_code` の `includeProgress` を有効化すると、Node 22 のグローバル `WebSocket` でサーバーに接続し `analysis-progress` イベントを購読します。\
> 結果オブジェクトに `progressLog: { phase, percent, ts }[]` が追加されます。WS 利用不可環境では空配列で返ります。


### 4.3 コミュニティ命名・mapping 書き込み

`anytime-reverse-engineer` スキルから AI 生成結果を Trail DB に保存する用途。\
拡張プロセスの `TrailDataServer` を経由するため、スキルと拡張で in-memory DB が分裂する事故（過去 sql.js 採用時に発生）を回避できる。

| ツール | 主要パラメータ | 用途 |
| --- | --- | --- |
| `list_communities` | `includeMappings?`（既定 false） | `activity_current_code_graph_communities` の `label` / `name` / `summary` / `stableKey` を取得する。大きい `mappings_json` は既定で除外し、`includeMappings=true` で同梱。スキルの cache 判定・命名済み判定に使用 |
| `list_community_nodes` | `communityId?` / `nodeLimit?` | コミュニティ別ノード（`{ id, label, package }`）を返す。全グラフは約 1,900 ノードあるため `communityId` で 1 コミュニティに絞る。`nodeLimit` 指定時はノードを切り詰め `nodeTotal` を付与 |
| `upsert_community_summaries` | `summaries: [{ communityId, name, summary }]` | 各コミュニティに AI 生成した name/summary を upsert する。`mappings_json` は保持される |
| `upsert_community_mappings` | `mappings: [{ communityId, mappings: [{ elementId, elementType, role }] }]` | 各コミュニティの `mappings_json`（C4 要素 role）を upsert する。`mappings_json` カラム未存在時は自動 ALTER で追加。`name` / `summary` は保持される |

> [!NOTE]
> 書き込み完了後、TrailDataServer は `model-updated` を WebSocket 通知するため、Trail Viewer 側のキャッシュも自動再取得される（Reload Window 不要）。


### 4.4 ドリフト検出（trail-caravan-book）

設計仕様とコード実装の乖離（ドリフト）を管理する。\
trail-caravan-book DB（`${TRAIL_HOME}/db/caravan-book.db`）を直接読み書きする。TrailDataServer は不要。

| ツール | 主要パラメータ | 用途 |
| --- | --- | --- |
| `detect_drift` | `unresolved_only?` / `severity?`（`info`/`warn`/`error`）/ `drift_type?` / `subject_id?` / `since?` / `limit?` | 保存済みドリフトイベントをフィルタ付きで照会する。既定は未解決のみ返す。DB の失敗はエラーになる（空配列にしない） |
| `explain_drift` | `event_id` | 特定ドリフトイベントの 5 ソース（会話・仕様・コード・バグ履歴・レビュー）エビデンスを返す。`null` はイベントが無いときだけ。読めなかったソースは `incomplete`（`section_failed`）で申告する |
| `resolve_drift` | `event_id` / `resolution_note` / `kind`（`fixed` / `accepted_deviation`）/ `resolved_at?` | ドリフトイベントを解決済みとしてマークし、解決メモと区分を記録する。`{ resolved, event_id }` を返す。`resolved: false` は未解消のイベントが無いときだけで、DB の失敗はエラーになる |


### 4.5 レビュー対象の優先順位付け（trail-caravan-book）

| ツール | 主要パラメータ | 用途 |
| --- | --- | --- |
| `list_review_target_hints` | `limit?` | ドリフトイベント・バグ修正・未レビューファイルに基づく優先レビュー対象候補を返す。読めなかった経路は `meta.incomplete`（`section_failed`）で申告する |

> [!NOTE]
> レビューの実行そのものはエージェント側（`code-reviewer` subagent 経由）が担います。MCP からの実行登録（旧 `run_review_agent` / `get_review_run_status` / `list_review_runs`）は 2026-08-19 に削除しました。


### 4.6 バグ履歴（trail-caravan-book）

コミット単位のバグ修正履歴と繰り返しバグのパターン分析。

| ツール | 主要パラメータ | 用途 |
| --- | --- | --- |
| `get_bug_history` | `package?` / `file_path?` / `category?` / `limit?` | バグ修正履歴（影響ファイルパス・根本原因エンティティ参照付き）を取得する |
| `list_recurring_bugs` | `package` / `file_path` / `caused_by_entity_id` のどれか 1 つ（必須）/ `windowDays?` / `minCount?` / `limit?`（既定 20） | 一定期間内に繰り返し発生しているバググループを一覧する。`bugs` は `limit` 件で切り、`bug_count` は切る前の件数。切ったら `meta.incomplete` で申告する |


### 4.7 レビュー所見（trail-caravan-book）

レビュー結果の追跡と対応済みコミットのリンク管理。

| ツール | 主要パラメータ | 用途 |
| --- | --- | --- |
| `list_unaddressed_review_findings` | `severity?` / `daysSinceMin?` / `target_file_path?` / `category?` / `limit?` | 未対応のレビュー所見を severity・経過日数・カテゴリでフィルタして一覧する |
| `get_review_history` | `target_file_path?` / `package?` / `category?` / `include_precedes_bugs?` / `limit?` | レビュー履歴（所見付き）を取得する。`package` はパッケージのディレクトリ名で、`target_file_path` が `packages/<package>/` で始まる所見に絞る。`include_precedes_bugs` を有効にすると `precedes` エッジ経由のバグエンティティ ID も含む |
| `link_review_to_commit` | `finding_id` / `commit_sha` / `addressed_at?` / `override_auto?` | レビュー所見を特定コミットで対応済みとしてマークし、`addresses` エッジを挿入する（1 トランザクション）。成功は `{ linked: true, finding_id, edge_id }`、失敗は `reason`（`not_found` / `already_linked`）付きの `linked: false`。DB の失敗はエラーになる |


### 4.8 メモリグラフ検索（trail-caravan-book）

trail-caravan-book に蓄積されたエンティティ・関係・エピソードをキーワード（BM25）で検索する。\
言い換えには一致しないため、本文に出てくる語や識別子で照会する。

| ツール | 主要パラメータ | 用途 |
| --- | --- | --- |
| `search_caravan_book` | `query` / `entity_types?` / `source_type?` / `since?` / `limit?` / `hops?` | メモリグラフでクエリに関連するエンティティ・関係・会話エピソードを検索する。`hops=1` でグラフ隣接ノードまで展開 |


### 4.9 コード構造 discovery（読み取り）

コードグラフの事前計算結果を低トークンで返し、`Read` / `Grep` での構造把握を畳む。`TrailDataServer` 起動が前提（未起動時はエラー）。グラフ未解析時は先に `analyze_current_code` を実行する。

| ツール | 主要パラメータ | 用途 |
| --- | --- | --- |
| `get_important_files` | `limit?`（既定 10）/ `filter?`（`central` / `dead` / `barrel` / `risky`、既定は総合重要度）/ `detail?`（`summary` / `full`、既定 `full`） | 重要度スコア上位のファイルを `{ rank, filePath, importanceScore, centralityScore, signals, reason }` で返す。`summary` は `rank` / `filePath` / `importanceScore` のみに圧縮。discovery の起点（どこから読むか）を低トークンで決める |
| `get_code_dependencies` | `nodeId`（ファイルパス可。`get_important_files` の filePath か `<repo>:<拡張子なし>` のノード ID。`repoName` を渡すと filePath を解決）/ `limit?`（edge 上限・既定 50） | 指定ノードの依存元（incoming）・依存先（outgoing）を返す（depth 1・各 `limit` 件まで＋ `incomingTotal` / `outgoingTotal` / `truncated` 付与）。god-node の巨大戻りを抑制。変更前の影響範囲（blast radius）確認に使い import の grep を畳む |
| `query_code_graph` | `q`（キーワード）/ `detail?`（`summary`/`full`・既定 `summary`）/ `depth?`（隣接展開・既定 0・0〜3）/ `limit?`（ノード上限・既定 30） | id/label が一致するノードを importance 順で返す**検索専用**ツール（`summary`=ノードのみ／`full`=返却ノード内に閉じた induced edge も付与＝`{ nodes, edges, nodeTotal, edgeTotal, truncated }`）。シンボル/ファイルの所在当てに使う。依存の展開は `get_code_dependencies` / `find_code_path` を使う |
| `find_code_path` | `from` / `to`（filePath 可・`repoName` で解決） | 2 ノード間の依存経路 `{ found, path, hops }` を返す |
| `get_cochange_partners` | `file`（repo 相対パス）/ `top_n?`（既定 10）/ `windowDays?`（既定 90） | git 履歴で一緒に変更されるファイルを `{ partner, jaccard }`（jaccard 降順）で返す。import グラフが捉えない関連を補完 |


## 5. 使用例

### 5.1 C4 モデルの取得

```
ツール: mcp__mcp-trail__get_c4_model
引数: { repoName: "anytime-markdown" }
```

### 5.2 C4 要素一覧の確認

```
ツール: mcp__mcp-trail__list_elements
引数: { repoName: "anytime-markdown" }
```

### 5.3 解析の起動と進捗確認

1. `analyze_current_code` を起動

   ```
   引数: { workspacePath: "/anytime-markdown", includeProgress: true }
   ```

2. 並行起動が拒否された場合、`get_analyze_status` で進行中タスクを確認

   ```
   応答例: { "inProgress": { "kind": "current", "startedAt": 1714808400000 } }
   ```

3. 完了応答に `progressLog` が含まれる

   ```json
   {
     "repoName": "anytime-markdown",
     "fileCount": 1234,
     "nodeCount": 5678,
     "edgeCount": 9012,
     "commitId": "abc123...",
     "durationMs": 45678,
     "warnings": [],
     "progressLog": [
       { "phase": "Loading project...", "percent": 0, "ts": 1714808400123 },
       { "phase": "Extracting symbols...", "percent": 25, "ts": 1714808410234 },
       { "phase": "Extracting dependencies...", "percent": 50, "ts": 1714808420345 },
       { "phase": "Filtering results...", "percent": 75, "ts": 1714808430456 },
       { "phase": "", "percent": 100, "ts": 1714808445789 }
     ]
   }
   ```


## 6. 関連スキル

| スキル | 連携内容 |
| --- | --- |
| `/anytime-reverse-engineer` | Step 0 で `analyze_current_code` を起動し、Trail DB にコードグラフを保存。Step 2 以降で AI コミュニティ要約を生成する |


## 7. 関連ドキュメント

- VS Code 拡張: [`packages/vscode-trail-extension/README.ja.md`](../vscode-trail-extension/README.ja.md)
- 変更履歴: [`CHANGELOG.ja.md`](./CHANGELOG.ja.md)
- 実装プラン（mcp-trail 解析ツール追加）: `/Shared/anytime-markdown-docs/plan/2026-05-04-mcp-trail-analyze-tools.ja.md`


## 8. ライセンス

[MIT](../../LICENSE)
