# 変更履歴

"database-viewer" パッケージの主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/) に基づき、[セマンティックバージョニング](https://semver.org/) に準拠します。

## [Unreleased]

## [0.3.14] - 2026-11-30

### 変更

- 機能変更なし。`anytime-database` の同期セットにバージョンを揃えた。

## [0.3.13] - 2026-10-03

### 変更

- メニューのバックドロップを `role="presentation"` から `aria-hidden="true"` に替え、支援技術から隠すようにした（Sonar S6819）。

## [0.3.12] - 2026-09-13

### 修正

- `ListItemButton` の選択状態を `aria-current` で伝えるようにした。`aria-selected` は `role="button"` がサポートせず支援技術に無視されていた（Sonar S6811）。
- メニューのバックドロップに `role="presentation"` を付け、装飾用のオーバーレイを支援技術へ提示しないようにした。

## [0.3.11] - 2026-08-20

### 変更

- データベースリリースセットとバージョンを同期するための更新のみ。機能変更はない。

## [0.3.10] - 2026-08-11

### 変更

- database 系の同期セットを揃えるためのバージョン更新のみ。機能変更はない。

## [0.3.9] - 2026-08-09

### 変更

- database 系の同期セット（database-core / database-viewer / VS Code 拡張）を揃えるためのバージョン更新のみ。機能変更はない。

## [0.3.7] - 2026-08-03

### 変更

- database 系のバージョン同期のみ。機能変更はない。

## [0.3.6] - 2026-08-01

### 変更

- スタイル注入を `@anytime-markdown/ui-core` の `ensureStyle` 経由へ移した。

## [0.3.5] - 2026-07-30

### 変更

- `anytime-database` 拡張のリリースに合わせたバージョン同期のみ。本パッケージの機能変更はない。

## [0.3.4] - 2026-07-22

### 変更

- `@anytime-markdown/trail-db` とのリリース整合のためのバージョン更新。本パッケージへの機能変更はありません。

## [0.3.3] - 2026-07-17

### 変更

- database 系統のバージョン同期のための bump です。機能変更はありません。

## [0.3.1] - 2026-06-13

### 変更

- TypeScript 6.0.3 へアップグレード（モノレポ全体のビルドツールチェーン更新）。
- 残存していた React consumer 配線を vanilla mount へ再配線、移行経緯の @mui コメントを除去。

## [0.3.0] - 2026-06-08

### 変更

- `@mui` を全廃し、自前 `ui/` キット（tokens・`injectStyles`・primitives・icons）を新設して 5 コンポーネントを置換（MUI 削減 Phase3d）。
- peerDependencies から `@mui` を削除し、テストの MUI `ThemeProvider` ラッパを除去。

## [0.2.5] - 2026-05-27

### 変更

- SonarCloud コード品質改善: 認知的複雑度の削減 (S3776)、S3358 / S6582 / S4325 / S6353 / S7778 の修正。機能変更なし。

## [0.2.4] - 2026-05-24

### 変更

- `database-core` 0.2.4 に追随（`limitDetection` の ReDoS 修正）

## [0.2.3] - 2026-05-21

### 変更

- `database-core` 0.2.3 に合わせたバージョン更新（ソース変更なし）

## [0.2.2] - 2026-05-20

### 変更

- `anytime-database` 0.2.2 と同期するためのバージョンアップ (`database-viewer` 自体のソース変更なし)

## [0.2.1] - 2026-05-17

### 変更

- `anytime-database` 0.2.1 と同期するためのバージョンアップ (`database-viewer` 自体のソース変更なし)

## [0.1.0] - 2026-05-15

### 追加

- 初回リリース。SQLite データベース閲覧用の React UI コンポーネント
- `DatabaseEditor`: タブ管理（table / query / ERD）、折りたたみ SQL エディタ、`ResultGrid`、スキーマビューを持つメインエディタ
- `TableTree`: テーブル / ビュー一覧の左ペイン。右クリックでスキーマ表示 / ER 図表示メニュー
- `ResultGrid`: `spreadsheet-viewer` 統合。カラム名ヘッダ、ダブルクリックで列名を SQL エディタに挿入
- `SqlEditorPanel`: 折りたたみ式 SQL 入力欄、Run / Clear、最終クエリ結果ステータスバー、`forwardRef` でカーソル位置への文字列挿入 API、読み取り専用対応
- `ErdView`: ER 図タブ。FK 推定（手動 + 自動）、`graph-core` の階層レイアウト、パン / ズーム / ミニマップ、障害物回避の直交エッジルーティング、参照先カラム行のアンカー菱形、選択時の関連テーブルハイライト
- i18n キー（ja / en）を `Database` namespace に追加 — 自己完結 i18n に移行し、公開 API 経由でメッセージを提供
- per-platform 対応（`database-core` 経由で Node + WASM SQLite 双方をサポート）

### 性能

- `anchorSidesByTable` を `useMemo` 化し、パン / ズーム時の再計算を排除
- `ResizeObserver` コールバックを関数型 `setState` + 同値ショートサーキットに変更し no-op 再レンダリングを抑制
- `TableTabState` 全フィールド readonly 化。直接ミューテーションを `setTabs(prev =&gt; prev.map(...))` の immutable 更新に置換し、`forceRender` / `tick()` ハックを撤去
