#!/bin/bash
# Issue 解決の結果を、タスクの log.md へ追記するブロックとして生成する
# Usage: bash format-report.sh <resolved.json> <unresolved.json> <skipped.json> <session-id> [pr-url]
# Output: log.md のブロック（Markdown）を stdout へ出す。呼び出し側が log.md の末尾へ追記する

set -euo pipefail

RESOLVED="${1:?Usage: format-report.sh <resolved.json> <unresolved.json> <skipped.json> <session-id> [pr-url]}"
UNRESOLVED="${2:?}"
SKIPPED="${3:?}"
# セッション ID の行が無いブロックは log.md の取り込みで読まれないため、省略を許さない。
SESSION_ID="${4:?session-id is required}"
if [[ ! "$SESSION_ID" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; then
  echo "format-report.sh: session-id must be a UUID (got: $SESSION_ID)" >&2
  exit 1
fi
PR_URL="${5:-}"
STAMP=$(date -u "+%Y-%m-%d %H:%M")

resolved_count=$(jq 'length' "$RESOLVED")
unresolved_count=$(jq 'length' "$UNRESOLVED")
skipped_count=$(jq 'length' "$SKIPPED")
total=$((resolved_count + unresolved_count + skipped_count))

# 内訳はデータに現れた source から導出する。ラベルを固定列挙にすると、
# 収集側が source を増やしたときに「内訳 0」として黙って消える（実際、
# code-scanning 337 件と sonarcloud-hotspot が数えられておらず、存在しない
# `snyk` の枠だけが残っていた）。導出にすれば内訳の和は必ず対象件数と一致する。
breakdown=$(jq -r -s '
  add
  | group_by(.source)
  | map("\(.[0].source // "unknown"): \(length)")
  | join(", ")
' "$RESOLVED" "$UNRESOLVED" "$SKIPPED")

# ブロックの見出しは「## 日時（UTC） 判断ログ」に固定し、本文の見出しは ### 以下にする。
# ## を本文に使うと、log.md の取り込みが別のブロックの始まりとして読む。
cat <<HEADER
## $STAMP 判断ログ

セッション ID: $SESSION_ID

- 事実: 課題 ${total} 件を処理した（解決 ${resolved_count}、未解決 ${unresolved_count}、スキップ ${skipped_count}）

### サマリー

- 対象: ${total} 件（${breakdown:-内訳なし}）
- 解決: ${resolved_count} 件
- 未解決: ${unresolved_count} 件
- スキップ: ${skipped_count} 件

### 解決済み

| ソース | ID / ルール | 重要度 | ファイル | 対応内容 | コミット |
| --- | --- | --- | --- | --- | --- |
HEADER

jq -r '.[] | "| \(.source) | \(.rule) | \(.severity) | \(.file) | \(.title) | \(.commit // "-") |"' "$RESOLVED"

cat <<MIDDLE

### 未解決

| ソース | ID / ルール | 重要度 | ファイル | 未解決理由 |
| --- | --- | --- | --- | --- |
MIDDLE

jq -r '.[] | "| \(.source) | \(.rule) | \(.severity) | \(.file) | \(.reason // "-") |"' "$UNRESOLVED"

cat <<SKIP

### スキップ

| ソース | ID / ルール | 理由 |
| --- | --- | --- |
SKIP

jq -r '.[] | "| \(.source) | \(.rule) | \(.reason // "-") |"' "$SKIPPED"

if [[ -n "$PR_URL" ]]; then
  cat <<PR

### PR

- URL: $PR_URL
PR
fi

cat <<HANDOVER

### 次回への引き継ぎ

#### 未解決 issue（継続対応）

| ソース | ID / ルール | ファイル | 状況 | 備考 |
| --- | --- | --- | --- | --- |
HANDOVER

jq -r '.[] | "| \(.source) | \(.rule) | \(.file) | \(.reason // "-") | |"' "$UNRESOLVED"

cat <<TAIL

#### 保留事項

#### 新たに発見した課題
TAIL
