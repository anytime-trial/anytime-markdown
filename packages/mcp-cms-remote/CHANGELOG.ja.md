# 変更履歴

`@anytime-markdown/mcp-cms-remote` に対するすべての重要な変更をこのファイルに記録します。

フォーマットは [Keep a Changelog](https://keepachangelog.com/) に基づいています。

## [Unreleased]

## [0.5.0] - 2026-12-26

### 削除

- **破壊的変更:** ツール `create_ticket` と `TICKETS_*` の設定を削除しました。デプロイのたびに、Worker に残った `TICKETS_*` の secret を撤去します。

## [0.4.6] - 2026-12-22

### 変更

- `create_ticket` の `workspace` に、任意のプロジェクト名を指定できるようにしました。

## [0.4.5] - 2026-11-30

### セキュリティ

- `hono` を 4.13.23 へ更新した（`mount()` 経由でミドルウェアの適用範囲を外れるパス、RegExpRouter がワイルドカードのミドルウェアを飛ばす経路、`csrf()` がハイパーリンク監査のリクエストを検査しない問題などのアドバイザリを解消）。

## [0.4.4] - 2026-10-25

### セキュリティ

- `hono` を 4.13.13 へ更新した（`serveStatic` がリクエストパスを二重にデコードし、静的パスでミドルウェアを迂回できた）。
- `zod` を 3.25.76 から 4.6.7 へ更新した（制約付きの巨大コレクション検証でのメモリ枯渇）。

## [0.4.3] - 2026-10-11

### 修正

- `raw-body` / `content-type` の alias が削除済みの `src/empty.ts` を指していたため `wrangler deploy` が失敗していた問題を修正しました。MCP SDK 1.32.1 は `content-type` を実行時に使うため、alias を外しました。

## [0.4.2] - 2026-10-11

### セキュリティ

- 同梱の `@modelcontextprotocol/sdk` を 1.32.1 へ更新し、MCP サーバーが指定した認可サーバーへ OAuth クライアントが資格情報を送り得る問題に対処しました。

## [0.4.1] - 2026-09-23

### セキュリティ

- hono を 4.12.26 から 4.13.8 へ更新した（リクエストをまたぐ情報漏洩ほか 10 件の修正を含む）。

## [0.4.0] - 2026-08-01

### 変更

- チケット設定の解決を `index.ts` から `ticketsConfig.ts` へ切り出し、専用テストを追加した。

## [0.3.0] - 2026-07-22

### 追加

- `read_google_doc` MCP ツールを追加。サービスアカウント認証（RS256 署名は Web Crypto `SubtleCrypto` で実装）で Google Doc をプレーンテキストとして読み取る。Doc ID または Google Docs/Drive の URL を受け付ける。Workers Secret `GOOGLE_SERVICE_ACCOUNT_KEY` 設定時のみ登録され、対象ドキュメントはサービスアカウントのメールアドレスへ閲覧者共有が必要。

## [0.2.0] - 2026-07-18

### 追加

- `create_ticket` ツール: チケット管理システム（GitHub チケットリポジトリの `.tickets/`）へチケットを登録する。`@anytime-markdown/tickets-core` を再利用（GitHub Contents API・`sha` 楽観ロック・ID 自動採番・フロントマター検証）。`TICKETS_GITHUB_TOKEN` / `TICKETS_REPO`（任意で `TICKETS_BRANCH`、既定 `main`）が設定された場合のみツールを登録する。
- デプロイワークフローが GitHub Secrets/Variables から `TICKETS_*` の Workers secret を登録し、未設定時は残留 secret を削除する（GitHub 側を単一ソース化）。

### 修正

- Cloudflare Workers 上で `create_ticket` が `Illegal invocation` で失敗する問題: `tickets-core` が素の `fetch` 参照を既定 `fetchFn` として保存しオブジェクト経由で呼んでいたため、workerd の `this` ブランドチェックに落ちていた。既定・注入のどちらの fetch も常にラッパで包むよう修正。

## [0.1.0] - 2026-06-27

### 追加

- ブラウザ側 Web ページ取り込み用の公開 `GET /fetch` プロキシエンドポイント。サーバー側で URL を取得し `{ html, finalUrl, contentType }` を CORS 付きで返す。SSRF 防御として private / loopback / link-local / metadata IP（IPv4-mapped IPv6 含む）を遮断し、リダイレクト各ホップを再検証、スキーム / content-type / サイズ / タイムアウトを制限。CORS 許可オリジンは `WEB_IMPORT_ALLOW_ORIGIN` で設定（未設定時は `*`）。

## [0.0.8] - 2026-06-20

### 追加

- S3 レポート本文を取得する `get_report` ツールを追加。

### セキュリティ

- `hono` を 4.12.20 → 4.12.26 に更新し、複数のセキュリティ脆弱性（CORS ワイルドカードバイパス、JWT スキーム混同、Cookie インジェクション、serve-static の path traversal ほか）を修正。

## [0.0.7] - 2026-05-27

### 変更

- SonarCloud S1874 非推奨 API の移行と機械的安全修正。

## [0.0.6] - 2026-05-20

### 変更

- `server.ts` ツールハンドラのユニットテストカバレッジを拡充

### セキュリティ

- `hono` および `ws` をバンプし moderate CVE を修正

## [0.0.5] - 2026-05-02

### 変更

- Jest カバレッジ設定を共通 `jest.config.base.js` に集約

## [0.0.4] - 2026-04-12

### 修正

- `trail-core/src/c4/coverage/` ソースファイルをバージョン管理から除外してしまう `.gitignore` パターンを修正

## [0.0.3] - 2026-04-12

### 変更

- E2E カバレッジ連携のため jest `coverageReporters` に `json-summary` を追加

## [0.0.2] - 2026-03-28

### 追加

- MCP CMS Remote サーバー（Cloudflare Workers）の初回リリース
