---
name: anytime-session-exit
description: "セッションの作業を締めて完了報告を書く時、完了・部分完了・未達を報告する時、「デブリーフ」「debrief」「振り返りブロック」の指示で使用。最終応答に構造化デブリーフ（達成度・未解決事項・次回の懸念点）を出力し、Trail の運航後レビュー（caravan_flight_reviews）へ取り込ませる。"
---

# anytime-session-exit — セッション終了時の構造化自己評価

更新日: 2026-09-26

## Overview

Anytime Trail は Stop フック経由でセッションの transcript を集計し、`caravan_flight_reviews` テーブルへ運航後レビューを記録する（Phase 6）。機械集計だけでは成否（outcome）を断定できないため、機体（このセッション）が最終応答に **debrief ブロック**を出力すると、それが自己評価（`outcome_source='self'`）としてデフォルト値になる。人間は後から Viewer で訂正できる（訂正が常に優先される）。

## 出力形式

セッションの**最後の応答**（完了報告・締めのメッセージ）の末尾に、言語タグ `debrief` のフェンスドコードブロックで JSON を 1 つ出力する:

```debrief
{"outcome":"partial","unresolvedItems":["実機受け入れが未実施"],"nextConcerns":["フック発火率の観察"]}
```

| フィールド | 型 | 内容 |
| --- | --- | --- |
| `outcome` | `"achieved"` / `"partial"` / `"unachieved"` | このセッションの主タスクの達成度。達成 = 依頼された成果が検証込みで完了。部分達成 = 一部完了・残タスクあり。未達成 = 主タスクが完了していない |
| `unresolvedItems` | 文字列配列（省略可） | 未解決事項・残タスク（各 500 文字以内） |
| `nextConcerns` | 文字列配列（省略可） | 次回セッションへの懸念点・注意事項（各 500 文字以内） |

## 指示の完了（Flight Record）

デブリーフを出す前に、このセッションが属する指示（タスク）が完了していれば、タスクの log.md（`<docsRoot>/records/tasks/<タスク ID>/log.md`）に `- 完了: <完了した内容>` を追記する。Trail はこの行を取り込んで指示を閉じる。タスク ID が不明なら mcp-trail `list_open_instructions` で探す。終了を促す機構は無いので、書き忘れると指示は開いたまま残る。継続予定の指示には書かない。

追記は `## YYYY-MM-DD HH:MM 判断ログ`（UTC）の見出しと `セッション ID: <uuid>` の行の下に置く。書式の正本は `<docsRoot>/guideline/agent-dev-process/document-definition/judgment-log.ja.md` §4。

## ルール

- ブロックはセッション中 1 回、最終応答にのみ出力する（複数出力した場合は最後のものだけが採用される）
- JSON は 1 行・ダブルクォート・末尾カンマなし（破損 JSON は無視され機械集計のみになる）
- 自己評価は誇張しない。検証していない成果を `achieved` にしない（検証済みの実測に基づいて判定する）
- 出力できなかった場合も問題はない（outcome は `unknown` のまま記録される。Fail-open）
- ユーザーへの見え方を考慮し、ブロックの前に通常の完了報告文を書く（ブロックだけの応答にしない）
