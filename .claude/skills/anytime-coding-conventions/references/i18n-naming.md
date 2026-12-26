# i18n キー命名規則

更新日: 2026-12-26

anytime-markdown の i18n でキーを追加・変更する際の命名規則。パッケージごとに実装形式が違うので、対象のパッケージの形式に合わせる。

trail-viewer だけが対象だった規則（ドット区切りの階層キー、`types.ts`、`.description` などのサフィックス）は、パッケージを anytime-trail リポジトリへ移したので除いた。

## 適用範囲

| 対象 | パス | 形式 |
| --- | --- | --- |
| spreadsheet-viewer | `packages/spreadsheet-viewer/src/i18n/{en,ja}.json` | フラット単一 namespace（`createSpreadsheetT.ts` で参照）。ドット階層不可 |
| markdown-editor | `packages/markdown-editor/src/i18n/{en,ja}.json` | フラット単一 namespace・**camelCase キー必須**（`createMarkdownT.ts` で参照）。ドット階層不可 |
| web-app | `packages/web-app/src/i18n/messages.ts` | next-intl 方式。`messages.ts` が `app/**/i18n/{en,ja}.json`（例: `app/[locale]/press/i18n/`）を名前空間ごとに集約する単一の真実源 |
| VS Code NLS | `packages/<ext>/package.nls{,.ja}.json` | table-driven（NLS 独自） |

## 1. 命名スタイル

- フラット形式（spreadsheet-viewer・markdown-editor）のキーは、camelCase の単語列にする（例: `mdEmbedOpen`）。ドット、kebab-case（`view-toggle`）、snake_case（`view_toggle`）を混ぜない。
- web-app のキーは、画面ごとの名前空間（`i18n/{en,ja}.json` を置いたフォルダ）の中で付ける。名前空間をまたいで同じ意味のキーを増やさない。
- 略語は、一般化されたものだけを大文字のまま使う。新しい略語は足さない。
- コレクションのラベル（タブ・件数）は複数形、単一の対象への操作・属性は単数形にする。

## 2. 新規キー追加チェックリスト

- [ ] 同じ意味の既存キーが無いか
- [ ] `en.json` と `ja.json` の両方に追加したか
- [ ] 対象のパッケージの形式（上表）に合っているか
- [ ] web-app で名前空間を新しく足したなら、`src/i18n/messages.ts` に登録したか

## 3. キーの削除とリネーム

- 使い手の無くなったキーは削除する。削除の前に、リポジトリ全体を検索して参照が無いことを確かめる（markdown-editor のキーは web-app からも使われる）。
- リネームは、命名と実態が食い違うとき、同じ意味のキーが複数に分かれているときに限る。
- リネームでは、`en.json` / `ja.json`、コード上の呼び出し全箇所、設計書の言及（`<docsRoot>/spec/` 配下）を 1 つの変更で同時に直す。

## 4. VS Code NLS との関係

`package.nls.json` / `package.nls.ja.json` は、ドット区切りの階層（例: `command.openAiNote`、`config.workspace.path`）で運用する。VS Code 側の table-driven な仕組みなので、command id・configuration id と整合させることを優先する。
