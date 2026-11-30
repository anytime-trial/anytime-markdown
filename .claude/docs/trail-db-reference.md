# Trail DB 参照ガイド

更新日: 2026-11-29

`CLAUDE.md`「Trail DB」節から移設した参照詳細（常時ロードしない。Trail DB を調査に使う時点で Read する）。

## 保存先

- `lep.json` の `database.storagePath`（既定 `.anytime/trail/db`）を `anytimeTrail.workspace.path` 起点で解決する。既定構成の実体は `<wsRoot>/.anytime/trail/db/activity.db`、同ディレクトリに `caravan-book.db`。`catalog.db` は `<wsRoot>/.anytime/markdown/` 配下。参照前に実在を確認する。

## 用途別テーブル

| 用途 | テーブル |
| --- | --- |
| セッション・メッセージ | `activity_messages`（`session_id` / `type` / `timestamp` / `skill` / `tool_calls`） |
| コミット調査 | `activity_session_commits` / `activity_commit_files` / `activity_message_commits` |
| コードグラフ構造探索 | `activity_current_code_graphs.graph_json`（丸読み禁止。影響範囲は `get_code_dependencies`） |

## 注意点

- インポートラグ（数十分〜VS Code リロード）のため直近データは未取込の場合がある。
- discovery 順序: (1) `get_important_files`（filter: central/dead/barrel/risky）→ (2) `get_code_dependencies`（影響範囲）/ `query_code_graph`（シンボル所在）/ `find_code_path`（接続経路）/ `get_cochange_partners`（共変更）→ Serena（本文）→ Read（編集箇所）。TrailDataServer 稼働が前提。
- ツールのロード: グラフ系 5 本は deferred で、未ロードでは呼べない。調査に入る時点で ToolSearch `select:mcp__mcp-trail__get_important_files,mcp__mcp-trail__get_code_dependencies,mcp__mcp-trail__query_code_graph,mcp__mcp-trail__find_code_path,mcp__mcp-trail__get_cochange_partners` を 1 回呼ぶ。過去の決定・不具合の照会に使う `search_caravan_book` は TrailDataServer 不要で、必要時に `select:mcp__mcp-trail__search_caravan_book` で別にロードする。
- フォールバック: グラフ系 5 本が「TrailDataServer not running」で失敗したら Serena（`find_symbol` / `find_referencing_symbols`）→ Bash の grep の順に切り替える。
