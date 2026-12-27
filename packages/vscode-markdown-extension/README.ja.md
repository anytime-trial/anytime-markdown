# Anytime Markdown Editor

![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=alert_status)![Bugs](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=bugs)![Code Smells](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=code_smells)![Coverage](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=coverage)![Duplicated Lines (%)](https://sonarcloud.io/api/project_badges/measure?project=anytime-trial_anytime-markdown&metric=duplicated_lines_density)

[日本語](https://github.com/anytime-trial/anytime-markdown/blob/master/packages/vscode-markdown-extension/README.ja.md) | [English](https://github.com/anytime-trial/anytime-markdown/blob/master/packages/vscode-markdown-extension/README.md)

**AI が書いた Markdown を、コーディングしながらリッチにプレビュー — VS Code だけで完結。**

AI アシスタントは仕様書や設計書を Markdown で書いてくれますが、プレーンテキストでのレビューは読みにくく、外部ツールとの行き来で集中が途切れがちです。

Anytime Markdown なら、WYSIWYG エディタで Markdown をリッチに表示・編集でき、**AI との協調編集機能**でファイルの競合も防げます。


[**オンラインエディタで試す**](https://www.anytime-trial.com/markdown)

![Anytime Markdown Editor の画面](images/markdown-editor-screen.png)


## 1. できること

- **Markdown をリッチに表示・編集** — テーブル・Mermaid・PlantUML・KaTeX をそのまま表示
- **AI の編集中はエディタが自動ロック** — Claude Code がファイルを書き換えている間、誤操作を防止
- **AI 更新箇所をガターでハイライト** — Claude Code が編集した箇所をガターにマーカーを表示して視覚的に通知
- **3つのモードをワンクリック切り替え** — WYSIWYG・ソース・レビュー
- **フォルダ索引とノート網** — ドキュメントリポジトリのフォルダごとに索引ページを作り、文書同士のつながりをグラフで表示
- **履歴とコミット比較** — Timeline ビューから過去のコミット時点の内容と差分比較

記法ごとの解説（そのままエディタへ貼れる例つき）:

- [Mermaid](https://www.anytime-trial.com/markdown/mermaid) — フローチャート・シーケンス図
- [PlantUML](https://www.anytime-trial.com/markdown/plantuml) — クラス図・配置図
- [KaTeX](https://www.anytime-trial.com/markdown/katex) — LaTeX 記法の数式
- [差分・マージ](https://www.anytime-trial.com/markdown/diff) — 2 つの版を並べて比べる
- [表](https://www.anytime-trial.com/markdown/table) — パイプ記号を数えずに表を作る


## 2. はじめかた

`.md` / `.markdown` ファイルを右クリックし、「Anytime Markdown で開く」を選択すると表示されます。

テキストエディタで Markdown ファイルを開いているときは、エディタのタイトルバーにある「Anytime Markdown で開く」ボタンからも開けます。既定のエディタにするには、コマンドパレットで「Anytime Markdown: 既定のエディタにする」を実行します。

エクスプローラのコンテキストメニューまたはエディタタイトルバーのコンテキストメニューから開けます。


## 3. AI が編集中はエディタを自動ロック（Claude Code 協調編集）

Claude Code がファイルを編集している間、エディタを読み取り専用にして競合を防ぎます。\
編集が終わると自動的にロック解除され、最新の内容に更新されます。

- [**Anytime Agent**](https://marketplace.visualstudio.com/items?itemName=anytime-trial.anytime-agent) **が必要** — Agent 拡張が Claude Code のフックを登録し、本拡張がステータスを読み取ってロックを制御
- **連続編集に対応** — 最後の編集から 3 秒後にまとめてロック解除
- **クラッシュ対策** — 30 秒後にタイムアウトで自動解除


## 4. AI 更新箇所のハイライト確認

Claude Code がファイルを編集して自動再読み込みされた際、変更・追加されたブロックをエディタ左端のガターにマークして表示します。\
どこが書き換わったかを一目で確認でき、確認後は `Escape` キーでマーカーをクリアできます。

- **追加・変更ブロック** — ガターに変更マーカーを表示
- **削除箇所** — 削除が発生した位置に削除インジケータを表示
- **自動再読み込みが有効な場合のみ動作**


## 5. エディタモード

| モード | 内容 |
| --- | --- |
| **WYSIWYG** | 書式・ダイアグラム・テーブル付きのビジュアル編集 |
| **ソース** | 生の Markdown を直接編集 |
| **レビュー** | 読み取り専用。AI 出力のレビューに最適 |

ツールバーのモードメニューから切り替え。


## 6. フォルダ索引とノート網

`anytimeMarkdown.docsRoot` にドキュメントリポジトリのルートを設定すると、次の機能を使えます。

- **フォルダ索引** — `spec`・`tech`・`proposal`・`review`・`report` 配下のフォルダごとに、文書の一覧と概要を載せた `index.<lang>.md` を作る。起動時と 30 分ごとに自動更新。手動更新はコマンドパレットの `Anytime Markdown: ドキュメントのフォルダ索引 (index.<lang>.md) を再生成`
- **ノート網** — フロントマターの `related` ・ `tags` ・ `c4Scope` と本文中の `.md` リンクから文書同士の関係グラフを構築し、サイドツールバーに表示。関連文書をたどって設計書間を移動できる
- `docsRoot` が空の場合、フォルダ索引は作られず、ノート網は現在のドキュメントが属する git リポジトリにフォールバックします


## 7. 履歴とコミット比較

Markdown ファイルを開くと、**Anytime Markdown** サイドバーの **タイムライン** ビューにそのファイルのコミット履歴が表示されます。\
コミットをクリックすると、その時点の内容と現在の内容を比較できます。

エクスプローラーの Markdown ファイルまたはエディタのタブを右クリックし、**Anytime Markdown で比較** を選ぶと、現在開いている Anytime Markdown のタブと選んだファイルを比較できます。


## 8. ショートカット

| キー | 動作 |
| --- | --- |
| `Ctrl+Shift+V` / `Cmd+Shift+V` | Markdown として貼り付け |


## 9. 同梱スキル

拡張は有効化時にワークスペースの `.claude/skills/` へ Claude Code スキルを配置します。\
配置し直す場合はコマンドパレットで `Anytime Markdown: Markdown スキルを再配置` を実行します。

| スキル | 用途 |
| --- | --- |
| `anytime-markdown-output` | 構文・フロントマター・整形の出力規約と、出力後の検証（自動整形できない意味判断の確認。旧 `anytime-markdown-check` を統合）。Mermaid 図の規約（旧 `anytime-mermaid` を統合）と、`mcp-markdown` を使った低トークンな検索・参照・部分編集の手順（旧 `anytime-markdown-usage` を統合）も含む |


## 10. 設定

| 設定 | デフォルト | 説明 |
| --- | --- | --- |
| `anytimeMarkdown.fontSize` | `0` | エディタのフォントサイズ（px）。0 のときはエディタの既定値（17px）を使用します。 |
| `anytimeMarkdown.formatOnOpen` | `false` | Markdown を開くときに自動で整形します。開いただけではファイルに書き込みません。オンにすると、次に編集したときに文書全体の整形を保存します。オフにすると、編集した箇所だけを保存し、ほかの箇所は元の表記のまま残します。 |
| `anytimeMarkdown.claudeIntegration.autoSetup` | `true` | 信頼済みのワークスペースを開いたときに、Claude Code 連携の `.mcp.json` を調整し、`.claude/skills/` にスキルを自動で配置します。オフにしてもコマンドから実行できます。 |
| `anytimeMarkdown.measure` | `standard` | 本文カラム幅（行長）（focus / standard / wide / full） |
| `anytimeMarkdown.language` | `auto` | エディタ UI の表示言語（auto / en / ja） |
| `anytimeMarkdown.themeMode` | `auto` | カラーモード（auto / light / dark） |
| `anytimeMarkdown.themePreset` | `handwritten` | テーマスタイル（handwritten / professional） |
| `anytimeMarkdown.docsRoot` | `""` | ドキュメントリポジトリのルート（絶対パス）。フォルダ索引とノート網パネルで使用（空 = 索引を作らず、ノート網は git リポジトリにフォールバック） |


## 11. ライセンス

MIT
