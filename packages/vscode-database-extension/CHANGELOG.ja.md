# 変更履歴

"Anytime Database" 拡張機能の主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/) に基づいています。

## [Unreleased]

## [0.3.14] - 2026-11-30

### 修正

- 「バックアップから復元」を、SQLite のオンラインバックアップ API での書き戻しに替えた。Trail のデーモンや他のウィンドウが DB を開いたままでも、復元で DB が壊れない。開いたままの接続にも、復元した内容がその場で見える。

### Database Core (database-core / database-viewer)

- SQLite 経由のコピー `copySqliteDbOnline` と、`FileBackupManager` の `snapshot` / `onlineCopy` 経路を追加した。`restoreFromBackup` は Promise を返す。

## [0.3.13] - 2026-10-03

### Database Core (database-core / database-viewer)

- メニューのバックドロップを `aria-hidden` で隠すようにし、軽微なリファクタリングを行った（挙動の変更なし）。

## [0.3.12] - 2026-09-13

### Database Core (database-core / database-viewer)

- リストの選択行が `aria-current` で状態を伝えるようにし、メニューのバックドロップへ `role="presentation"` を付けた（Sonar S6811）。

## [0.3.11] - 2026-08-20

### 修正

- `webpack --mode production` が `copy-webpack-plugin` の emit した vendored CJS（`better-sqlite3` / `bindings` / `file-uri-to-path`）を minify し、`bindings` が native バイナリの位置を求めるスタックトレースの仕掛けを壊していた。本拡張は常に `nativeBinding` を明示しているため実害は出ていなかったが、壊れたファイルが `dist` に載っていた。copy pattern に `info: { minimized: true }` を付けた。

### Database Core (database-core / database-viewer)

- バージョン更新のみ。機能変更はない。

## [0.3.10] - 2026-08-11

### 変更

- 挙動不変の複雑度リファクタが入った `trail-activity` / `trail-db` / `graph-core` を取り込んで再ビルドした。拡張自体の変更はない。

### Database Core (database-core / database-viewer)

- バージョン更新のみ。機能変更はない。

## [0.3.9] - 2026-08-09

### 変更

- 拡張のエントリ・データベースプロバイダ・ビルド設定を `trail-core` → `trail-activity` のパッケージ改名へ追随させた。バンドル内容は変わるが、動作の差はない。

## [0.3.8] - 2026-08-08

### 変更

- Trail のデータベース改名に追従し、設定説明とローカライズ文字列の参照を `activity.db` へ更新した。

## [0.3.7] - 2026-08-03

### 変更

- 拡張マニフェストに `homepage` を追加し、Marketplace のページからプロジェクトサイトへ辿れるようにした。
- README にプロジェクトサイトと他の Anytime 拡張へのリンクを追加した。

### Database Core (database-core / database-viewer)

- 変更なし（バージョン同期のみ）

## [0.3.6] - 2026-08-01

### 変更

- 更新後のビューアバンドルで再ビルドした。

### Database Core (database-core / database-viewer)

- database-viewer のスタイル注入を ui-core の `ensureStyle` へ集約

## [0.3.5] - 2026-07-30

### 修正

- `ts-loader` の `configFile` を絶対パスで固定し、親方向探索がルートの `tsconfig` を掴んで空のプログラムになる間欠的なビルド失敗を解消した。

## [0.3.4] - 2026-07-22

### 修正

- Codex セッションの `messages` が消失する `@anytime-markdown/trail-db` の修正を同梱。Codex 取り込み経路は `messages.uuid` を `codex-${seq}`（`seq` はセッションごとに 0 リセット）で採番しており、`messages.uuid` は全セッション横断の PRIMARY KEY で `INSERT OR REPLACE` されるため、後から取り込んだセッションが先行セッションの行を無言で上書きしていた（Codex 243 セッション中 23 件しか `messages` が残っておらず、trail-viewer のエージェントタブに Codex のバーが描画されなかった）。uuid 採番にセッション ID を含めるよう修正し、旧採番の残骸を除去する migration を追加。
- 同一修正に対するマージ前レビュー指摘の対処として、依存テーブル `message_tool_calls` の削除漏れ（FK 無効化のため orphan が静かに蓄積し、再取り込みでツール呼び出しが二重計上され得た）と、uuid を導出する 2 経路（取り込み経路とコミット突合経路）が `event_msg` を含む rollout で `seq` の進み方が食い違っていた問題を修正。

### Database Core (database-core / database-viewer)

- 機能変更なし（依存更新のみ）。

## [0.3.3] - 2026-07-17

### Database Core (database-core / database-viewer)

- `FileBackupManager` が 2 GiB 以上のファイルを全読み込みせずに扱えるようになり、非圧縮世代を世代系列として扱うようになりました。バックアップサフィックス指定と失敗ラッチ無効化のオプションを追加しています。

## [0.3.2] - 2026-07-14

### 修正

- 拡張機能が表示する日時をローカルタイムゾーンで表示するようにしました。WSL の Extension Host は `TZ=UTC` で動くため、`Date` のローカル getter が UTC 値を返していました。

## [0.3.1] - 2026-06-13

### 変更

- TypeScript 6.0.3 へアップグレード（モノレポ全体のビルドツールチェーン更新）。

## [0.3.0] - 2026-06-08

### 変更

- `database-viewer` の自前テーマ化に追随し、冗長な MUI ラッパを除去。

### 修正

- VS Code Node 24 ターゲット（Node 24 ABI）向けにビルドした `better-sqlite3` を同梱し、`prepare-native` の reuse をターゲット一致時のみに限定。

### Database Core (database-core / database-viewer)

- `database-viewer` の `@mui` を全廃し自前 `ui/` キットへ置換（MUI 削減 Phase3d）。

## [0.2.5] - 2026-05-27

### Database Core (database-core / database-viewer)

- SonarCloud コード品質改善（認知的複雑度削減・機械的安全修正）。

## [0.2.4] - 2026-05-24

### 変更

- `storagePath` / `docsPath` の設定を trail 拡張から database 拡張側へ移行

### Database Core (database-core / database-viewer)

- `database-core`: `limitDetection` の正規表現から二重 `\s*` による多項式 ReDoS を除去

## [0.2.3] - 2026-05-21

### 変更

- `database-core` / `database-viewer` 0.2.3 に合わせたバージョン更新（拡張固有のソース変更なし）

### Database Core (database-core / database-viewer)

- `database-core`: ユニットテストカバレッジを 99% に改善（各 Adapter を 90%+ に）

## [0.2.2] - 2026-05-20

### セキュリティ

- `makeTransport` の `postMessage` データ形状を検証してからリスナーへ通知するよう修正: `typeof === 'object'` および `typeof type === 'string'` ガードを追加し `InsufficientPostmessageValidation`（SnykCode）を解消

### Database Core (database-core / database-viewer)

- バージョン同期のみ (ソース変更なし)

## [0.2.1] - 2026-05-17

### 追加

- VSIX に MIT `LICENSE` ファイルを同梱。`package.json` では `"license": "MIT"` を宣言済みだったが、公開拡張機能本体にライセンス全文が含まれていなかったため追加

### Database Core (database-core / database-viewer)

- バージョン同期のみ (ソース変更なし)

## [0.2.0] - 2026-05-16

### 追加

- `anytime-database.uploadBackupToS3` コマンド: TreeView の最新世代 `.bak.1.gz` を AWS S3 へ手動アップロード
- 設定 `anytimeDatabase.s3.bucket` / `s3.region` / `s3.prefix` / `s3.accessKeyId` / `s3.secretAccessKey` を追加
- ワークスペース内の全 DB ファイルを SQLite ツリーノードに一覧表示

### 変更

- バックアップ UI を `vscode-trail-extension` から `vscode-database-extension` に移管
- `BackupTreeItem` の `contextValue` を分割し、バックアップ種別単位でコマンドを差し向け可能に

### セキュリティ

- 多項式バックトラッキング（ReDoS）対策として正規表現リテラルを強化
- 4 件の webview message listener で origin 検証を追加

### Database Core (database-core)

- `trail-db` から `FileBackupManager` を `database-core` に分離し、ローリングバックアップ処理を共通化

## [0.1.0] - 2026-05-15

### 追加

- 初回リリース。VS Code 用 SQLite データベースブラウザ
- `*.db` / `*.sqlite` / `*.sqlite3` / `*.db3` ファイルの Custom Editor
- Activity Bar `Anytime Database` パネル（SQLite / Supabase / PostgreSQL バックエンド、ステータス、最終インポート時刻、Backups ツリー）
- 設定:
  - `anytimeDatabase.openMode` (readwrite / readonly)
  - `anytimeDatabase.query.maxRows` (既定 1000)
  - `anytimeDatabase.query.warnThresholdMs` (既定 5000)
- コマンド:
  - `anytime-database.syncToSupabase`
  - `anytime-database.reconnectSupabase`
- per-platform VSIX 配布（linux/darwin/win32 × x64/arm64）。`better-sqlite3` ネイティブバイナリ向け
- read-write モードで `BEGIN IMMEDIATE` → `COMMIT` / `ROLLBACK` のトランザクション分離方式 Save
- WebView ↔ Extension Host IPC ブリッジ（ready ハンドシェイク方式で取りこぼし防止）
- l10n バンドル (`l10n/bundle.l10n.json` + `l10n/bundle.l10n.ja.json`) を導入。ツリーアイテムラベルを多言語化
- `DbLogger` (`Anytime Database` Output チャンネル) に timestamp と `Error.stack` を出力

### 変更

- 拡張機能バンドルから `sql.js` を撤去し、ネイティブ `better-sqlite3` のみに統一（Phase 4）
- `database-viewer` の自己完結 i18n 移行に合わせて webview の shim を更新

### 修正

- webview バンドルでの `navigator` アクセスと動的 import 解決の不整合を解消

### Database Core (database-core / database-viewer)

- SQLite アダプタ層 (`BetterSqlite3Adapter`, `SqlJsAdapter`, `PaginatedSqlSheetAdapter`) とデータベース UI (`DatabaseEditor`, `ErdView`, `TableTree`, `ResultGrid`, `SqlEditorPanel`) を初回リリース。詳細は `packages/database-core/CHANGELOG.ja.md` および `packages/database-viewer/CHANGELOG.ja.md` を参照
- `database-viewer` を自己完結 i18n に移行（公開 API 経由でメッセージを参照）
