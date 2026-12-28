# 変更履歴

"anytime-sheet" 拡張機能の主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) に基づいています。

## [Unreleased]

## [0.8.6] - 2026-12-28

### 変更

- `.sheet` の数値のセルを、丸めずに書かれたままの表記で開きます。保存すると文字列になります。
- 新しいシートを作るとき、同じ名前のファイルがあれば確認します。

### 修正

- 読めない `.sheet` ファイルが、セルの編集で空のシートに置き換わる不具合を直しました。理由を表示し、編集を受け付けません。旧形式のファイルは変換して開きます。
- エディタの外で加えたファイルの変更を、古い表で上書きする不具合を直しました。外部の変更と重なった編集は、警告を出して取り消します。
- 続けて編集したときに、ファイルが壊れることがある不具合を直しました。編集は 1 件ずつ適用します。
- 新しいシートの名前に、パスの区切りと先頭の `..` を使えないようにしました。ワークスペースのフォルダの外にファイルが作られるのを防ぎます。

### Spreadsheet Viewer (spreadsheet-viewer)

- セルの入力中に表が外部で変更されると、確定前の入力を取り消します。外部の変更は上書きしません。

## [0.8.5] - 2026-12-26

### 変更

- README から、オンラインエディタへのリンクを除きました。リンク先の画面を削除したためです。Anytime Graph のリンク先は Marketplace に変えました。拡張の動作は変わりません。

## [0.8.4] - 2026-09-28

### 変更

- chart-core の変更を取り込んで再ビルドした。グラフの canvas に role=img と、タイトルを含む aria-label が付く。

## [0.8.3] - 2026-08-03

### 変更

- 拡張マニフェストに `homepage` を追加し、Marketplace のページからプロジェクトサイトへ辿れるようにした。
- ほぼ空だった README を書き直し、概要・機能一覧・使い方と、プロジェクトサイト／他の Anytime 拡張へのリンクを追加した。

## [0.8.2] - 2026-08-01

### 変更

- spreadsheet-viewer の ui-core 集約を取り込んで再ビルドした。

## [0.8.1] - 2026-07-30

### 修正

- `ts-loader` の `configFile` を絶対パスで固定し、親方向探索がルートの `tsconfig` を掴んで空のプログラムになる間欠的なビルド失敗を解消した。

## [0.8.0] - 2026-06-20

### 変更

- `SheetEditorProvider` にチャート連携（charts チャネル・sidecar 永続化）を配線し、webpack の ts-loader allowlist に `chart-core` を追加。

### Spreadsheet Core (spreadsheet-viewer)

- undo/redo 履歴（スナップショット上限100・`transact` グルーピング）を実装し Ctrl+Z / Ctrl+Y 対応。
- フィルハンドルによるドラッグ連続入力（数値・末尾数字・等差・循環）。
- 選択範囲からのチャート作成（charts チャネル経由）。
- VS Code webview でのコピー/ペースト不具合を修正（execCommand フォールバック＋内部バッファ＋paste-bin）。
- コンテキストメニューが編集ダイアログ背後に隠れる z-index 問題を修正。
- 行高/列幅リサイズを undo 対象に追加。`liveSync` でセル編集を adapter へ即反映（ライブチャートプレビュー）。

## [0.7.0] - 2026-06-13

### Spreadsheet Core (spreadsheet-viewer)

- 新しい `anytime-spreadsheet` Web Component（React 非依存埋め込み）をバンドルに同梱。

## [0.6.1] - 2026-06-13

### 変更

- TypeScript 6.0.3 へアップグレード（モノレポ全体のビルドツールチェーン更新）。

## [0.6.0] - 2026-06-12

### 変更

- webview を vanilla bootstrap 化し、拡張バンドルから React を除去。

### Spreadsheet Core (spreadsheet-viewer)

- `spreadsheet-viewer` を React 非依存の vanilla 実装へ全面変換。`react` / `react-dom` / `next-intl` の peerDependencies を除去し、Markdown 表の全画面スプレッドシート編集を復元。

## [0.5.0] - 2026-06-08

### 変更

- `spreadsheet-viewer` の自前テーマ化に追随し、冗長な MUI ラッパを除去。

### Spreadsheet Core (spreadsheet-viewer)

- `spreadsheet-viewer` の `@mui` を全廃し自前 `ui/` キットへ置換（MUI 削減 Phase3c）。

## [0.4.6] - 2026-05-21

### 変更

- `spreadsheet-core` / `spreadsheet-viewer` 0.4.6 に合わせたバージョン更新（拡張固有のソース変更なし）

### Sheet Core (spreadsheet-core / spreadsheet-viewer)

- `spreadsheet-core`: SonarCloud 指摘を解消（S2004/S7758/S7780）。`InMemoryWorkbookAdapter` のカバレッジを 100% に向上（74→100%）

## [0.4.5] - 2026-05-20

### セキュリティ

- `claudeHookSetup` の末尾スラッシュ正規表現を O(n) の `charCodeAt` スキャンに置き換え (CodeQL #818, `vscode-common`)

### Spreadsheet Core (spreadsheet-core)

- `parseCsv` の認知的複雑度 (S3776) 低減のため `readQuotedField` ヘルパーを抽出

### Spreadsheet Viewer (spreadsheet-viewer)

- anytime-sheet 0.4.5 に合わせたバージョン同期

## [0.4.4] - 2026-05-17

### 変更

- バージョンアップのみ (0.4.3 から機能変更なし)

### Spreadsheet Core (spreadsheet-core)

- バージョン同期のみ (機能変更なし)

### Spreadsheet Viewer (spreadsheet-viewer)

- バージョン同期のみ (機能変更なし)

## [0.4.3] - 2026-05-15

### Spreadsheet Core (spreadsheet-core)

- CRLF / CR と区切り行なし markdown テーブルのテストカバレッジを追加

### Spreadsheet Viewer (spreadsheet-viewer)

- 自己完結 i18n に移行。外部利用は公開 API 経由でのみメッセージを参照する形に統一

## [0.4.2] - 2026-05-08

### Spreadsheet Core (spreadsheet-core)

- ページネーション対応のための `SheetAdapter.getPageCount` メソッドを追加

### Spreadsheet Viewer (spreadsheet-viewer)

- ページネーションデータ操作用 `PaginationBar` コンポーネントを追加
- ツールバーの表示制御用 `showImportExport`・`showToolbar` prop を追加

## [0.4.1] - 2026-05-04

### 変更

- 軽微なメンテナンスと依存パッケージ更新

## [0.4.0] - 2026-05-03

### Spreadsheet Core (spreadsheet-core)

- `columnHeaders`・`rowHeaders`・`rotateColumnHeaders`・`cellSize` プロパティ追加
- DSM セル色付けと左上角クリック全選択
- コピー時に列/行ヘッダーラベルを含める

### Spreadsheet Viewer (spreadsheet-viewer)

- グループヘッダーの複数行・複数列対応
- `getCellBackground` 後のセル描画修正、ヘッダーの境界線追加

## [0.3.0] - 2026-04-23

### 追加

- 初版リリース: `.sheet`・`.csv`・`.tsv` ファイル向けカスタムエディタ
- `VSCodeWorkbookAdapter`: VS Code ドキュメントAPIを使用した `WorkbookAdapter` 実装（`.sheet` ファイルのマルチシート永続化をサポート）
- `SheetEditorProvider`: `.sheet` はワークブック形式、`.csv` / `.tsv` はシングルシートアダプタでそれぞれ開くカスタムエディタプロバイダ
- `SheetTabs` によるマルチシートナビゲーション（`.sheet` ファイルでシートの追加・名前変更・削除が可能）
