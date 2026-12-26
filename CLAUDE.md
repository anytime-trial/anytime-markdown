# CLAUDE.md（anytime-markdown プロジェクト固有）

更新日: 2026-12-26

> 汎用の作業スタイル・Git・サブエージェント・応答ルールは `~/.claude/CLAUDE.md`（global）、ツール中立規約（リポジトリ構成・出力先・モノレポ・Git 基本）は `AGENTS.md`（重複時はそちらが優先）。本ファイルは Claude 固有の補足のみ。根拠・経緯・実測値は `.claude/docs/claude-md-rationale.md`（常時ロードしない）に置き、本文へ戻さない。

@AGENTS.md

## ドキュメント保存先（docsRoot）

- docsRoot: /Shared/anytime-markdown-docs
- spec / proposal / plan / review / report は docsRoot 配下へ出力する（コード repo 内に置かない）。例外はマニュアル（type: manual）で、本リポジトリの `docs/manual/` が正本。
- スキル・ドキュメント内の `<docsRoot>` は本節の値に読み替える。スキル本文へ絶対パスを直接書かない。`anytime-dev-cycle` の preflight.cjs は本節の `- docsRoot:` 行を自動解決する。

## Claude 固有のドキュメント参照

- UI / 画面コンポーネントの実装・修正時は `<docsRoot>/spec/10.web-app/design-system.ja.md`（意図と規約）とリポジトリ直下の `DESIGN.md`（トークン値）を Read してから着手する（`screen-design` スキル）。
- design-system.ja.md が対象としない UI（VS Code 拡張の webview 等）を新規に起こす場合のみ global スキル `shadcn-ui-fallback` を使う。design-system.ja.md / `DESIGN.md` のトークンを流用する画面では常にそちらが優先し、2 系統を混在させない。
- worktree とブランチ切替の詳細判断: `<docsRoot>/guideline/agent-dev-process-280-branch-operation.ja.md` 第4章。

## Trail DB

- 本リポジトリは mcp-trail を登録していない（trail 系を anytime-trail リポジトリへ移したため。2026-12-26）。Trail の MCP ツール（`search_caravan_book`・グラフ系・`evaluate_doctrine_gate` など）は呼べない。
- 影響範囲・呼び出し元・所在の調査は、Serena（接続時）、`git grep`、`git log` で行う。
- Trail 拡張が書く DB（`activity.db` / `caravan-book.db`）を直接読む場合だけ、`.claude/docs/trail-db-reference.md` を Read する。同ファイルの MCP ツールの記述は、本リポジトリでは使えない。

## ドクトリン接地判断と What 承認の代行（D2）

- What 承認は、必ず AskUserQuestion で人に聞く。代行の可否を評価する mcp-trail `evaluate_doctrine_gate` が使えないためである。フックやスキルが評価を求めても、評価を省いて人に聞く。
- 結果はタスクの log.md に `承認` として追記する。書式は `<docsRoot>/guideline/document-definition/judgment-log.ja.md` §4 にある。
- 代行は、mcp-trail を登録し直したときに再開する。手順は `.claude/docs/doctrine-judgment-procedure.md`、正本は `<docsRoot>/spec/31.trail/16.doctrine-judgment/doctrine-judgment.ja.md`。

## 修正方針の既定: ベストプラクティス案

- 修正方針は提示せず、根本構造を整える方向で実装まで進める。リファクタリング・再設計・抽象化を伴ってよい。
- パッケージ追加・更新、破壊的操作、リモート push・本番リリース、永続データ書込は従来どおり人へ聞く。
- 採った方針、却下した安定性優先案と理由、想定される失敗シナリオを応答またはコミット本文に 1 行以上残す。
- 明らかに割に合わない場合（変更範囲が要求に不釣り合い・受入合格済み機能の作り直し等）は自動選択せず、理由を添えて人へ聞く。

## 並行セッション検知（airspace）

- 台帳は `<git-common-dir>/anytime/claims/*.json`（既定 `/anytime-markdown/.git/anytime/claims/`）。全 worktree で共有。1 セッション 1 ファイルで `sessionId` / `pid` / `starttime` / `worktree` / `branch` / `updatedAt` を持つ。
- 生存判定は `updatedAt` でなくプロセス実在（`/proc/<pid>` 実在・`comm` が claude・非ゾンビ・`starttime` 一致の 4 条件）。`updatedAt` が古くてもプロセスが生きていれば衝突相手。
- 判定単位は worktree。worktree 作成・長時間タスク前に `claims/` を確認し、自分以外の生存クレームが同一 worktree を保持していれば相手の終了を待つか `git worktree add` で分離する。
- Bash ゲートは破壊的 git を分類し、他者の生存クレームがある対象への作業ツリー破棄系は deny、それ以外は warn。`git worktree remove` は保持者がいれば deny。脱出口はコマンド行の `ANYTIME_AIRSPACE=off`（ユーザー確認済みの場合のみ）。
- `/clear` は `sessionId` だけを変え pid は生きるため、単独作業でも自分の旧クレームと衝突して永久 deny になり得る。その場合は旧クレームファイルの削除を検討する。

## プロジェクト固有スキル

90 日発火ゼロのスキル（`deploy-cms-remote` / `supabase-schema-sync` / `prosemirror-conventions` / `weekly-research` / `daily-research`）は `.claude/skills-archive/` に退避してあり自動発火しない。該当作業ではパス指定で Read する（起動時文脈の圧縮。2026-09-26）。

<!-- anytime-agent:dev-cycle-guidance v3 -->
## 開発基本スキル（anytime-agent 拡張が管理・手動編集しない）

- 開発指示（実装・修正・リファクタ・一気通貫、Codex への委譲、サブエージェント回転）は `anytime-dev-cycle` スキル（`.claude/skills/anytime-dev-cycle/`）を基本として実行する。入口 3 モード・工程ルート・ゲートは同スキルを参照する。
- 本編の前に、毎回プリフライト（`node .claude/skills/anytime-dev-cycle/preflight.cjs --if-needed`）を実行する。環境の検査は初回とスキル更新後だけ行い、並行セッションは毎回調べる。
<!-- /anytime-agent:dev-cycle-guidance -->
