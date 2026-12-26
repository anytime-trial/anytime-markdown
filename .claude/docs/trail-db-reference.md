# Trail DB 参照ガイド

更新日: 2026-12-26

`CLAUDE.md`「Trail DB」節から移設した参照詳細（常時ロードしない。Trail DB を調査に使う時点で Read する）。

## 保存先

- `lep.json` の `database.storagePath`（既定 `.anytime/trail/db`）を `anytimeTrail.workspace.path` 起点で解決する。既定構成の実体は `<wsRoot>/.anytime/trail/db/activity.db`、同ディレクトリに `caravan-book.db`。参照前に実在を確認する。

## 用途別テーブル

| 用途 | テーブル |
| --- | --- |
| セッション・メッセージ | `activity_messages`（`session_id` / `type` / `timestamp` / `skill` / `tool_calls`） |
| コミット調査 | `activity_session_commits` / `activity_commit_files` / `activity_message_commits` |
| コードグラフ構造探索 | `activity_current_code_graphs.graph_json`（丸読み禁止。必要なノードだけを SQL の JSON 関数で引く） |

## 注意点

- 本リポジトリは mcp-trail を登録していない（trail 系を anytime-trail リポジトリへ移したため。2026-12-26）。`get_code_dependencies` や `search_caravan_book` などの MCP ツールは呼べない。
- DB は Trail 拡張が書き続ける。読むときは SQL で直接引く。`caravan-book.db` は FTS を使うため、sqlite3 CLI では読めない表がある。
- インポートラグ（数十分〜VS Code リロード）のため直近データは未取込の場合がある。
- コードの所在・影響範囲の調査は、Serena（`find_symbol` / `find_referencing_symbols`）→ `git grep` → Read（編集箇所）の順に行う。
