# 変更履歴

"database-core" パッケージの主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/) に基づき、[セマンティックバージョニング](https://semver.org/) に準拠します。

## [Unreleased]

## [0.3.14] - 2026-11-30

### 追加

- `copySqliteDbOnline` を追加した。SQLite のオンラインバックアップ API で DB を写す。書き戻し先がロックされていれば短く再試行し、それでも駄目なら `SqliteOnlineCopyBusyError` で失敗する。
- `FileBackupManager` に、DB をファイルとして開かずに写す `snapshot` と、復元を SQLite 経由で書き戻す `onlineCopy` の経路を足した。

### 変更

- `FileBackupManager.restoreFromBackup` が Promise を返すようにした。同じ DB への復元はプロセス内で 1 つずつ実行する。

### 修正

- 開いている DB をファイルとして上書きして復元していたため、他の接続の `-wal` が新しい本体に重なり DB が壊れることがあった。`onlineCopy` を渡すと、安全コピーと書き戻しを SQLite 経由で行う。SQLite で開けない DB は、安全コピーをファイルのまま取り、`-wal` / `-shm` が無いときだけファイルを置き換える。

## [0.3.13] - 2026-10-03

### 変更

- `FileBackupManager` の `maxGzipBytes` を `readonly` にした（挙動の変更なし）。

## [0.3.12] - 2026-09-13

### 変更

- 機能変更なし。`anytime-database` の同期セットにバージョンを揃えた。

## [0.3.11] - 2026-08-20

### 変更

- データベースリリースセットとバージョンを同期するための更新のみ。機能変更はない。

## [0.3.10] - 2026-08-11

### 変更

- database 系の同期セットを揃えるためのバージョン更新のみ。機能変更はない。

## [0.3.9] - 2026-08-09

### 変更

- database 系の同期セット（database-core / database-viewer / VS Code 拡張）を揃えるためのバージョン更新のみ。機能変更はない。

## [0.3.8] - 2026-08-08

### 変更

- Trail のデータベース改名に追従し、ドキュメントコメントの参照を `activity.db` へ更新した。

## [0.3.7] - 2026-08-03

### 変更

- database 系のバージョン同期のみ。機能変更はない。

## [0.3.6] - 2026-08-01

### 変更

- Database 拡張とのバージョン同期のみ。機能変更なし。

## [0.3.5] - 2026-07-30

### 変更

- `anytime-database` 拡張のリリースに合わせたバージョン同期のみ。本パッケージの機能変更はない。

## [0.3.4] - 2026-07-22

### 変更

- `@anytime-markdown/trail-db` とのリリース整合のためのバージョン更新。本パッケージへの機能変更はありません。

## [0.3.3] - 2026-07-17

### 追加

- `FileBackupManager`: バックアップサフィックスの指定と失敗ラッチの無効化オプションを追加しました。

### 修正

- 2 GiB 以上のファイルのバックアップが失敗しなくなりました。コピー時にファイル全体をメモリへ読み込まない方式にし（Node のバッファ上限）、巨大 DB での起動不能の崖を除去しました。
- 非圧縮のバックアップ世代を世代系列の一部として扱うようにしました（保持・剪定の正しさ）。

## [0.3.1] - 2026-06-13

### 変更

- TypeScript 6.0.3 へアップグレード（モノレポ全体のビルドツールチェーン更新）。

## [0.3.0] - 2026-06-08

### 変更

- database 系統のバージョン整合のための bump。アダプタ層の機能変更なし。

## [0.2.5] - 2026-05-27

### 変更

- SonarCloud 機械的安全修正。機能変更なし。

## [0.2.4] - 2026-05-24

### セキュリティ

- `limitDetection` の正規表現から二重 `\s*` による多項式 ReDoS を除去

## [0.2.3] - 2026-05-21

### 変更

- ユニットテストカバレッジを 99% に改善（各 Adapter を 90%+ に）

## [0.2.2] - 2026-05-20

### 変更

- `anytime-database` 0.2.2 と同期するためのバージョンアップ (`database-core` 自体のソース変更なし)

## [0.2.1] - 2026-05-17

### 変更

- `anytime-database` 0.2.1 と同期するためのバージョンアップ (`database-core` 自体のソース変更なし)

## [0.2.0] - 2026-05-16

### 追加

- `trail-db` から `FileBackupManager` を `database-core` に分離し、ローリングバックアップ処理を共通化

### セキュリティ

- 多項式バックトラッキング（ReDoS）対策として正規表現リテラルを強化

## [0.1.0] - 2026-05-07

### 追加

- 初回リリース。VS Code 拡張・Web アプリ共通の SQLite アダプタ層
- `DatabaseAdapter` インタフェース（`listSchema` / `selectRows` / `countRows` / `executeSql` / `save` / `revert` / `dispose`）
- `BetterSqlite3Adapter`（VS Code Extension Host 用、`nativeBinding` 直接指定方式）
- `SqlJsAdapter`（Web アプリ用、sql.js WASM）
- `RemoteDatabaseAdapter`（VS Code WebView ↔ Extension Host ブリッジ）
- `PaginatedSqlSheetAdapter`（ページング対応クエリ層、`applyQueryResult` / `loadPage`）
- スキーマ取得（テーブル / ビュー / カラム / 外部キー、複合 FK 対応）
- `assertSafeIdentifier` による識別子バリデーション
- `isMutationSql` による更新系 SQL 判定
- `hasTopLevelLimit` によるトップレベル LIMIT 検出
- ER 図向け FK 推定

### 修正

- 複合主キーの 2 番目以降のカラムが PK と認識されないバグを修正（`pk > 0` で判定）
