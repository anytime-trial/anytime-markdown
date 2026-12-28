# 変更履歴

"anytime-markdown" VS Code 拡張機能の主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) に基づいています。

## [Unreleased]

## [1.31.1] - 2026-12-28

### 修正

- リンク先のファイルとノートグラフからの書き込みで、開いていないファイルの文字コードと改行コードを保つようにしました。これまでは常に UTF-8 で読み書きし、Shift_JIS のファイルは文字化けし、CRLF は LF に変わっていました。
- 設定の文字コードで読むと文字が失われるリンク先のファイルは、表示も編集もせず、理由を表示します。
- リンク先のファイルを保存できなかったときに、成功として扱わないようにしました。
- 同梱の MCP サーバー（mcp-markdown）の `update_section` で、内容の末尾に改行が無いと、次の見出しが本文につながる不具合を直しました。
- 同梱の MCP サーバーの `format_markdown` で、リストと引用の中の強制改行が消える不具合を直しました。

### Editor Core (markdown-editor / markdown-rich-editor)

- `a<b` のような文字があると、読み込み時に後ろの文章が消えることがあった不具合を直しました。`&lt;b&gt;` のように文字として書いたタグは、文字のまま残ります。
- 保存でコードブロックの中身が書き換わる不具合を直しました。`~~~` で囲んだブロック、内側に短い囲みを含むブロック、閉じていないブロックもコードとして扱います。中身に囲みの行があるブロックは、より長い囲みで保存します。
- 本文に元からあるゼロ幅の文字が、保存で消える不具合を直しました。
- コメントの中の `C:\new` のような `\` と `n` の並びが、開き直すと改行に変わる不具合を直しました。

## [1.31.0] - 2026-12-27

### 追加

- 設定 `anytimeMarkdown.formatOnOpen`（既定はオフ）を追加しました。Markdown を開くときの自動整形を切り替えます。
- Markdown を標準のテキストエディタで開いている間、エディタのタイトルバーに「Anytime Markdown で開く」ボタンを出します。
- コマンド「Anytime Markdown: 既定のエディタにする」を追加しました。利用者の設定 `workbench.editorAssociations` に `*.md` と `*.markdown` の関連付けを足します。ほかの拡張子の関連付けは残します。
- 設定 `anytimeMarkdown.claudeIntegration.autoSetup` を追加しました。オフにすると、ワークスペースを開いたときの `.mcp.json` の調整と `.claude/skills/` へのスキル配置を自動では行いません。コマンドからは実行できます。

### 変更

- 編集しても、触っていない箇所の表記（リストの記号、表の空白など）が変わらなくなりました。これまでは、1 文字の編集でも文書全体の整形が保存されていました。以前の動作にするには `anytimeMarkdown.formatOnOpen` をオンにします。
- 編集モードでは、別のファイルへのリンクを Ctrl/Cmd クリックかダブルクリックで開きます。通常のクリックはカーソルを置くだけになり、リンクの文字を直せます。レビューモードと閲覧専用では、これまでどおり通常のクリックで開きます。
- 拡張の通知とステータスバーの表示が、設定 `anytimeMarkdown.language` と VS Code の表示言語に従います。これまでは日本語と英語が混ざっていました。MCP サーバーの登録に関する通知は、日本語のままです。
- すべてのコマンドを「Anytime Markdown」の分類にそろえ、日本語の題名を日本語にしました。「エディターを指定して開く」の一覧での名前は「Anytime Markdown」、履歴のビューの名前は日本語で「タイムライン」になります。
- 「このコミットと比較」は、コマンドパレットに出なくなりました。タイムラインのコミットをクリックして使います。

### 修正

- 差分の代わりに出る案内画面が、存在しない「GIT HISTORY」を指していました。「タイムライン」に直しました。
- 「スキルを再配置」が、ワークスペースを開いていないときや配置に失敗したときにも「再配置しました」と表示していました。配置できたときだけ表示し、それ以外は警告を出します。
- 設定 `anytimeMarkdown.fontSize` の説明が「0 で VS Code のデフォルトを使用」となっていました。実際の動きに合わせ、エディタの既定値（17px）を使うと書き直しました。
- ステータスバーのカーソル位置に、クリックしても動かない「Go to Line」のツールチップが出ていました。ツールチップを外しました。
- README の「履歴とコミット比較」の手順を、実際の操作に合わせました。
- 改行が CRLF のファイルで、AI メモのフロントマターとノートグラフのコードブロックを正しく判定できない不具合を直しました。比較モードの右側は、読み込んだときの改行コードで保存します。
- 改行が CRLF のファイルでも、ステータスバーの改行コードに文書の改行コードを表示します。
- 同梱の MCP サーバー（mcp-markdown）が、改行が CRLF のファイルで画像の注釈を、CRLF か CR のファイルで信頼できない区間（コメントなど）を見落とす不具合を直しました。

### Editor Core (markdown-editor / markdown-rich-editor)

- 右クリックの「画面クリア」は、消す前に確認します。
- スラッシュコマンドで `/markdownAll` と入力すると、全機能テンプレートが候補に出ます。ウェルカムの文書が案内していましたが、候補に出ませんでした。
- ウェルカムの文書の案内を、VS Code の操作にも合う内容に直しました。
- ショートカット一覧の定義から、無効にしてあるキーと、割り当ての無いキーを外しました。
- 改行が CRLF の文書で、空行やコードブロックの行に `\` だけの行が表示される不具合を直しました。比較表示で全行が差分になる点と、貼り付けた文字に CR が残る点も直しました。
- 文書を開いたときと外部で変更されたときに、コメント・画像の注釈・GIF の設定を読み直します。これまでは、その後の保存で古い内容に戻るか、失われることがありました。
- 数式と PlantUML のプレビューを、スクリーンリーダーで扱えるようにしました。数式に名前が付き、PlantUML の読み込みを許可するボタンを操作できます。閲覧専用では、枠からはみ出したプレビューをキーボードでスクロールできます。

## [1.30.2] - 2026-12-26

### 変更

- 同梱スキル `anytime-markdown-output` の `c4Scope` の説明を、変更したコードを担当する設計書を探すための項目として書き直しました。`check_alignment` ツールの記述は除きました。

### Editor Core (markdown-editor / markdown-rich-editor)

- 使われなくなった翻訳キーを削除しました。エディタの動作は変わりません。

## [1.30.1] - 2026-12-26

### セキュリティ

- タイムラインが Git を名前だけで起動していました。Windows では、開いたフォルダーに置かれた `git.exe` が実行され得ました。絶対パスへ解決した Git を使います。
- 画面モック（screenmock）の枠の中で、通常のリンク以外の要素（イメージマップ、SVG のリンク）からも外部のページへ移動できないようにしました。

### 修正

- 数式が代替フォントで描かれ、埋め込みカード（YouTube、Spotify、Figma、draw.io）と GIF 録画のプレビューが表示されませんでした。エディタのコンテンツセキュリティポリシーが、数式のフォント、埋め込みの枠、`blob:` の画像を遮断していました。枠は、この 4 つの埋め込み先に限って許可します。
- UTF-8 以外（Shift_JIS など）の Markdown で、自分の保存が外部変更と判定され、文字化けした内容が読み込まれる問題を直しました。
- 比較モードで、右側の保存が以前に比較したファイルを上書きすることがある問題を直しました。比較を終えた時と、右側をドロップやファイル選択で差し替えた時に、保存先を忘れます。比較するファイルの読み書きは、そのファイルのエンコーディングで行います。
- 自動再読込がオフの時、「再読込」が通知の表示中に届いた後の変更を取りこぼす問題を直しました。
- Git の差分を開くと、他のタブまでランディング画面に置き換わる問題を直しました。
- 1 つのタブのスクロールが、他のすべてのタブへ伝わる問題を直しました。
- 画像の上書きを、文書フォルダ配下にある既存の画像ファイルに限りました。URL エンコードされたパス（`a%20b.png` など）の画像を切り抜くと別のファイルが作られる問題も直しました。
- 保存時の整形（`editor.formatOnSave` など）が外部変更として扱われ、競合の確認が出る問題を直しました。
- マルチルートの 2 番目以降のフォルダで、相対リンクと埋め込みの Markdown を開けない問題を直しました。
- Claude Code が Bash を実行するたびに、直前に編集した Markdown がロックされる問題を直しました。Anytime Agent 拡張の更新も必要です。
- 既に開いているタブで「コミットと比較」を実行した後、同じファイルの差分がランディング画面にならない問題を直しました。
- 同じファイルの Git の差分を開いていると、埋め込みの Markdown を保存できない問題を直しました。
- ノート網で関係を足す時、開いている文書の未保存の内容を無視してディスクへ書く問題を直しました。
- VS Code の MCP 一覧に登録した mcp-markdown サーバーが、デスクトップ版で起動しない問題を直しました。

## [1.30.0] - 2026-12-22

### 変更

- 同梱スキル `anytime-markdown-output`: 開発元の環境だけにある資料・スクリプト・パスへの参照を外し、どのプロジェクトでも使える記述にしました。
- 編集ロックの確認で、Claude Code の会話ログ（`~/.claude/projects/`）を読まないようにしました。ロックの動作は変わりません。
- 同梱スキル `anytime-mermaid` と `anytime-markdown-usage` を `anytime-markdown-output` へ統合しました。この拡張が `.claude/skills/` に配置した旧スキルは、有効化時に削除します。
- 同梱スキル `anytime-markdown-output` を短くしました。一般的な Markdown 構文の説明を削り、`c4Scope` と図表の詳しい決まりは `references/` へ移して、必要な時だけ読むようにしました。

### 削除

- 同梱スキル `anytime-doc-authoring` と、編集した Markdown の点検を求める Claude Code の Stop フック、設定 `anytimeMarkdown.claudeDocCheckHook` を、Anytime Agent 拡張へ移しました。引き続き使うには Anytime Agent 拡張を入れてください。
  - 配置済みのスキルとフックは消しません。不要なら `.claude/skills/anytime-doc-authoring/` と、`.claude/settings.local.json` の `doc-check.cjs` を呼ぶ `Stop` フックを削除してください。
- 同梱スキル `anytime-reverse-spec` を、Anytime Agent 拡張へ移しました。引き続き更新を受け取るには Anytime Agent 拡張を入れてください。配置済みのスキルは消しません。不要なら `.claude/skills/anytime-reverse-spec/` を削除してください。

## [1.29.0] - 2026-12-21

### 削除

- **破壊的変更:** ドキュメント検索を削除しました。検索用のデータベース（`catalog.db`）は、作成も更新もしなくなります。
  - コマンド「ドキュメント検索インデックスを再構築」と、設定 `anytimeMarkdown.docSearch.dbPath`・`anytimeMarkdown.docSearch.intervalMinutes` を削除しました。
  - 同梱の MCP サーバー（mcp-markdown）から `search_docs`・`search_sections`・`doc_backlinks`・`doc_neighbors` を削除しました。代わりに、エージェントの組み込み検索とフォルダ索引を使ってください。
  - 作成済みの `catalog.db` は消しません。不要なら、ワークスペースの `.anytime/markdown/catalog.db`、または `docSearch.dbPath` に設定していたファイルを削除してください。

### 変更

- フォルダ索引（`index.<lang>.md`）は、これまでどおり起動時・30 分ごと・コマンドで生成します。間隔は固定になったため、`docSearch.intervalMinutes` を `0` にしていた場合も 30 分ごとに生成します。

### セキュリティ

- 文書の frontmatter に書かれた JavaScript（`---js`）を実行しなくなりました。これまでは、ノート網の表示、フォルダ索引の生成、同梱の MCP サーバーでの読み取りの際に、書かれたコードが実行されていました。今後は frontmatter が不正な文書として扱います。
- 信頼していないワークスペースには書き込まなくなりました。これまでは、制限モードで開いただけで `.mcp.json` を作り、`.claude/skills/` にスキルを配置していました。今後は、ワークスペースを信頼した時点で行います。
- 埋め込みカードと、貼り付けた画像のダウンロードが、リダイレクトを経由して内部ネットワークへ届かないようにしました。`localhost` や社内サーバーなど、内部アドレスの画像はダウンロードできなくなります。制限時間（画像 10 秒・カード 5 秒）は、受信の完了までを対象にします。
- IPv6 の形で書かれた内部アドレス（`::ffff:127.0.0.1` など）を、埋め込みカード・RSS・Web ページ取り込み・画像のダウンロードで遮断するようにしました。
- 編集ロックの確認で Anytime Agent のステータスワーカーへ問い合わせる先を、`agent-worker.json` に記録された URL ではなく、`127.0.0.1` のワーカーのポートに限るようにしました。

### 修正

- エディタと文書の同期を、時刻ではなく版と内容で判定するようにしました。変更が続けて届いても、編集が失われたり戻ったりしません。
- モードの切り替えと比較が、今見ているタブに効くようにしました。差分表示かどうかを、直前のファイルを開いてからの時間で判定しないようにしました。
- 別ファイルの見出しへのリンク（`other.md#見出し`）で、ファイルを開いて見出しへ移動するようにしました。
- 画像の保存で、同名の既存ファイルを上書きしないようにしました。SVG の data URL の画像も保存できます。
- 字下げしていない `related` リストへ、正しく追記するようにしました。
- ワークスペースを信頼したときと `docsRoot` を変えたときに、フォルダ索引の生成を始め直すようにしました。人が書いた索引は自動生成で上書きせず、警告して飛ばします。
- 同梱の MCP サーバーで、`update_frontmatter` が触らないキーの書式とコメントを保ち、`~~~` や入れ子のコードフェンスがあっても見出しを正しく取り出すようにしました。
- Claude Code が続けて別のファイルを編集したとき、前のファイルのロックを解除するようにしました。
- `.mcp.json` に登録する MCP サーバーの設定に `ELECTRON_RUN_AS_NODE` を付けるようにしました。デスクトップ版の VS Code でも同梱の MCP サーバーが起動します。

### Editor Core (markdown-editor / markdown-rich-editor)

- CRLF の文書でもフロントマターを分離し、ソースモード中の外部変更でフロントマターとコメントが消えないようにしました。

## [1.28.1] - 2026-12-19

### 変更

- 同梱スキル `anytime-doc-authoring`: シンプル化規約の「削るもの」に、どの文書にも書ける一般論、関係の示されない断定の並び、図と重なる説明を加えた。結論・理由・例を並べる順の節も加えた。

## [1.28.0] - 2026-12-08

### 追加

- 同梱スキル `anytime-doc-authoring` に、シンプル化規約（`references/simplicity.ja.md`）と Claude Code の Stop フック（`scripts/doc-check.cjs`）を入れた。スキルの配置時に、ワークスペースの `.claude/settings.local.json` へフックを登録する。Claude がその応答で Markdown を編集すると、変えた箇所を規約で点検するよう求める。
  - 設定 `anytimeMarkdown.claudeDocCheckHook`（既定 `true`）を追加した。`false` にするとフックを外す。
  - 未信頼のワークスペースと、スクリプトが無いときは登録しない。

### 変更

- 同梱スキル: 「シンプルに」の定義を `anytime-doc-authoring/references/simplicity.ja.md` だけに置いた。補足は、対象の表や段落のすぐ下に「（メモ）」の箇条書きで書く。

### セキュリティ

- `dompurify` を 3.5.1 へ更新した（無害化した出力を再解析すると `SAFE_FOR_TEMPLATES` をすり抜ける）。

### Editor Core (markdown-editor / markdown-rich-editor)

- Ctrl+F / Ctrl+H で、どのモードでもフォーカスの位置に依らず検索バーを開く。ソースモードでも検索・置換できる。
- 脚注定義行を保存すると、括弧のエスケープと行末の `\` が付く不具合を直した。
- レビューモード中でも、外部変更（Claude の編集など）を表示へ反映する。

## [1.27.0] - 2026-11-30

### 追加

- PlantUML を、ダウンロード済みの `plantuml.jar` でローカル描画できるようにした。図のソースを www.plantuml.com へ送れない環境（社外秘の図・オフライン）向け。
  - 設定 `anytimeMarkdown.plantuml.renderer`（`server` / `local`、既定 `server`）・`anytimeMarkdown.plantuml.jarPath`・`anytimeMarkdown.plantuml.javaPath` を追加した。実行ファイルを指すため 3 つとも machine スコープで、ワークスペース設定からは変えられない。
  - コマンド「PlantUML の jar を選択」で jar を選ぶと、ユーザー設定へ保存して `local` に切り替わる。
  - 制限モードでは `local` を無効にし、Web 描画で扱う。
  - PlantUML を ALLOWLIST プロファイルで起動し、`!includeurl` などによる外部通信を止める。`!include` で読めるのは文書のフォルダとワークスペースフォルダだけで、相対パスは文書のフォルダから解決する。
  - 失敗しても Web 描画へは切り替えず、メッセージを表示して OutputChannel に記録する。

### 修正

- ドキュメント索引の関連行で、既定型（references）の項目が直前の型（part-of など）に見えていた。既定型と他の型が混ざるときだけ、既定型にも型名を付ける。

### Editor Core (markdown-editor / markdown-rich-editor)

- 引用ブロック途中の `[!TYPE]` 段落を、保存で `\[!TYPE\]` に書き換えないようにした。
- PlantUML の描画をローカルレンダラへ差し替えられるようにし、PNG エクスポート・NBSP・古い結果の上書きを直した。

## [1.26.4] - 2026-10-25

### 変更

- 同梱スキル `anytime-reverse-spec` を手動起動専用（`disable-model-invocation: true`）にした。description が Claude Code の起動時文脈に載らなくなり、`/anytime-reverse-spec` で呼び出したときだけ動く。
- `anytime-doc-authoring`: 廃止した `anytime-build-webapp` スキルへの参照を外した。

## [1.26.3] - 2026-10-25

### セキュリティ

- `dompurify` を 3.4.17（shadow root 内容での `SAFE_FOR_TEMPLATES` のバイパス）、`markdown-it` を 14.3.3（インライン HTML 解析の二乗時間 DoS）へ更新した。
- 同梱の MCP サーバー `mcp-markdown` の `zod` を 3.25.76 から 4.6.7 へ更新した（制約付きの巨大コレクション検証でのメモリ枯渇）。

## [1.26.2] - 2026-10-11

### セキュリティ

- 同梱の `@modelcontextprotocol/sdk` を 1.32.1 へ更新し、MCP サーバーが指定した認可サーバーへ OAuth クライアントが資格情報を送り得る問題に対処しました。
- `prosemirror-view` を 1.42.6（`prosemirror-model` を 1.25.12）へ更新し、貼り付け処理の XSS を修正しました。

## [1.26.1] - 2026-10-03

### 変更

- 同梱 MCP サーバー `mcp-markdown` の HTML `<img>` パターンを、不正入力で super-linear にバックトラックしない形へ書き換えた。一致結果は変わらない。

### Editor Core (markdown-editor)

- SonarCloud 指摘に対する内部リファクタリング（挙動の変更なし）。

## [1.26.0] - 2026-09-30

### 追加

- 同梱 MCP サーバー `mcp-markdown` に `get_image_annotations` を追加した。エディタで画像に付けた注記（矩形・円・線とコメント）を、対応する画像と直前の見出しに紐付けて返す。画像の数え方はエディタと同じ markdown-it に揃えた。

### Editor Core (markdown-editor)

- 画像アノテーションの保存形式を `mcp-markdown` と共有する 1 モジュールへ集約した（保存形式は不変）。

## [1.25.2] - 2026-09-29

### Editor Core (markdown-editor)

- `professional` プリセットの見出しが monospace で描画される不具合を修正した。
- `markdown-it` を 14.3.2 へ更新した（GHSA-253c-mchw-3w2r）。

## [1.25.1] - 2026-09-29

### 変更

- 同梱スキルを更新した（`anytime-doc-authoring` 18 → 19、`anytime-reverse-spec` 9 → 10）。`anytime-reverse-spec` の並行検知を `.git/anytime/claims` へ改め、削除済み `validate-markdown.sh` の注記を消し、ルート外ファイルの整形を `npm run docs:format` へ差し替えた。両スキルの不在パス・移設済み参照を是正した（prompt-audit High 指摘）。

## [1.25.0] - 2026-09-28

### 追加

- 外部変更の再読込時に AI 編集台帳（文書の祖先ディレクトリの `.anytime/markdown/agent-edits.jsonl`）を照合し、AI が書き換えた節を編集器へ渡して識別表示するようにした。文書を開いた時刻（以後は前回照合の時刻）より後の同一文書のエントリを見出し＋出現順で畳む。台帳が無い・読めない場合は従来どおり外部変更としてだけ扱い、AI 編集と偽らない。

### 変更

- 同梱スキルを更新した。`anytime-markdown-output` のルート外ファイルの手順を、目視確認から `npm run docs:format`（MCP と同じ整形規則と Section Lock ガードを持つ CLI）へ差し替えた。

### Editor Core (markdown-editor / markdown-rich-editor)

- AI が書き換えた節を識別表示する。ホストが `setAgentEdits` で渡した見出しの節に `data-am-agent-edit="recent"` を付け、見出し末尾に 🤖 を併記する。人間がその節を編集するか、アウトラインの確認ボタンを押すとその節だけ解除される。編集はブロックしない。表示対象は見出しの同一性（レベル・正規化テキスト・出現順）で持ち、上に見出しが増減しても別の節へ表示が移らない。
- 他者・外部由来の本文（tweet 埋め込み・OGP カード・他者コメント本文）に信頼境界属性 `data-untrusted-content` を付与した。
- 本文 `role="textbox"` に aria-label を付け、axe の a11y 違反を解消した。

### MCP Server (mcp-markdown)

- 読取ツール（`get_section` / `search_docs` / `search_sections`）の応答に境界情報 `structuredContent.trust`（boundary: workspace / external / unknown と、節の行範囲へクリップした untrustedSegments）を載せる。本文テキストは変えない。
- 書込ツール（`update_section` / `update_frontmatter` / `format_markdown` の fix）の実施を AI 編集台帳 `agent-edits.jsonl` へ追記する。追記に失敗しても成功済みの文書書込は失敗にしない。

## [1.24.3] - 2026-09-26

### 変更

- 同梱スキルを更新した。退避したスキルが持っていた clarity 評価を `anytime-doc-authoring` へ移し、起動時文脈を減らすためスキル description を短くした（`anytime-markdown-output` / `anytime-markdown-usage` / `anytime-reverse-spec`）。

## [1.24.2] - 2026-09-23

### セキュリティ

- mermaid を 11.15.0 から 11.17.2 へ更新した。

### 変更

- 同梱スキルを更新した。`anytime-mermaid` に図へ layout / theme / look を書かない規約を足し（テーマはアプリがダーク/ライトで切り替えるため）、サブエージェントが CLAUDE.md を継承しないとしていた記述を実測に合わせて直した。

### Diagram Core (diagram-core / diagram-viewer)

- 図の向き（左→右 / 上→下）を設定できるようにし、折れ線の取り付きと折れる位置を向きから決めるようにした。上→下では自動配置も世代＝行に組み替える。同じ列・行に並ぶ 2 つは向かい合う面の中央どうしを結ぶ。
- 子の居る夫婦の婚姻線・3 人目以降の親の線が折れ線で消える退行、縮めた図で破線が実線に見える不具合、選んだ線の中点の取っ手が ＋ の下に隠れる不具合を直した。

## [1.24.1] - 2026-09-22

### Editor Core (markdown-editor / markdown-rich-editor)

- `constants/colors.ts` に、テーマ 7 値の写しが `diagram-viewer` にあることを明記した（同時に直すため）。挙動は変わらない。

### Diagram Core (diagram-core / diagram-viewer)

- ビューアを Custom Element（`<anytime-diagram-viewer>`）にし、テーマを自給するようにした。宿主は要素へ独自の項目群を添えられ、選択を受け取れる。
- 拡張が同梱するビューアの修正: 項目群を開いただけで選択が通知される、属性変更で options 指定の `editable` / `compact` が戻る、要素が宿主の `--am-color-*` を踏み潰す、構文だけ通る JSON で図が白紙になる、の 4 件を直した。

## [1.24.0] - 2026-09-22

### 変更

- webview のバンドルで `@anytime-markdown/diagram-core` / `@anytime-markdown/diagram-viewer` を当該 worktree の `src` に固定した（他のワークスペースパッケージと同じ扱い）。別チェックアウトのソースへ解決されないようにするため。

### Editor Core (markdown-editor / markdown-rich-editor)

- コードブロック言語 `anytime-diagram`（系図フェンス）を追加した。本文は `*.diagram.json` と同じ `DiagramDocument` の JSON で、スラッシュコマンド「系図」で空の系図を挿入して専用の編集ダイアログを開く。
- `anytime-diagram` のインラインプレビューが題名の文字幅まで潰れていたのを直した。全幅にする判断を種別から言語へ移し、プレビューの器を縦の flex にしてビューアが伸びられるようにした。

### Diagram Core (diagram-core / diagram-viewer)

- 手で引いた線を持つ系図を保存すると検証で断られていたのを直した。画面の形の端を `diagram-core` の `validateDiagramDraft` で正規化し、フェンス・`mcp-diagram`・web-app の 3 経路が同じ入口を通る。
- 編集ダイアログを最初から編集状態で開き、保存の口を「適用」1 つへ寄せた。上下（左右）に揃った 2 要素を結ぶカーブは直線に潰れず右回りに張り出す。

## [1.23.3] - 2026-09-21

### Editor Core (markdown-editor / markdown-rich-editor)

- i18n リソース（`en` / `ja`）にナビゲーション用の `diagramPage` ラベルを追加した。

## [1.23.2] - 2026-09-13

### 変更

- 同梱スキル `anytime-doc-authoring`（manifest 15 → 16）: 実装後テスト設計の手順から `superpowers` プラグインのスキルへの依存を外し、本リポジトリのレビュー経路を指すようにした。

### Editor Core (markdown-editor / markdown-rich-editor)

- mermaid のスタイルで `url('#id')` のフラグメント参照が外部 URL と誤判定されて消えていたのを修正した。
- スラグ生成・screenmock 解析・3D サーフェス生成から super-linear バックトラック（Sonar S8786）と非推奨グローバル API を除いた。

### Bundled Packages (mcp-markdown / markdown-catalog / section-lock-core / chart-core)

- `get_outline` / `get_section` / `update_section` の見出しパーサ、カタログのセクション分割、セクションロックで、見出し本文を `\S` で固定した（`(.+)` と前後の空白の重なりによる Sonar S8786 の解消）。**受理範囲が広がる**: 本文が空の見出し行（`"## "`）は、従来まったく一致しなかったが、今後は空タイトルとして一致する。
- セクションロックの ATX 見出し読み取りと閉じハッシュ除去を走査に置き換え、行末の正規化を `trimEnd()` にした。
- `chart-core` が見出し末尾の ` x` / ` y` を `/\s*[xy]$/i` ではなく走査で落とすようにした。

## [1.23.1] - 2026-08-25

### 修正

- MCP 登録コマンド: `.mcp.json` の登録を「無ければ書く」から鮮度検証つきの再登録（reconcile）へ変更。旧版が書いた古いエントリが更新されるようにした。
- MCP 登録コマンド: reconcile の更新を全置換から部分更新へ変更。既存エントリに利用者が足したフィールド（`cwd` 等）が消えないようにした。

### Editor Core (markdown-core)

- 変更なし。

### MCP Server (mcp-markdown)

- `rootDir` の解決を明示化した。`ANYTIME_MARKDOWN_ROOT` があればそれ、無ければプロセスの cwd を使う（`.mcp.json` 経路は生成時のワークスペースが陳腐化するため環境変数を渡さない）。解決したルートが実在しない場合は stderr へ警告を出す（従来は実在しないルートのまま静かに起動していた）。

## [1.23.0] - 2026-08-22

### Added

- スキル配置（installSkills）: 統合・廃止で同梱から外れた旧スキル dir を activate 時に削除する（`OBSOLETE_SKILL_NAMES` の明示リスト方式。manifest に無いものの一括削除はしない。初回対象は `anytime-spec-lookup`）。
- 同梱スキル: `anytime-reverse-spec` を Trail 拡張から本拡張へ移管して同梱した（v6）。あわせて agent 拡張の `anytime-ux-archeologist` を同スキルの外形リバースモード（ソース非アクセスの稼働中 Web アプリから DESIGN.md / UX 設計思想 / UX 評価レポートを抽出。手順は `references/ux-archeologist.ja.md`）として統合した。

### Changed

- 同梱スキル: `anytime-markdown-check`（出力後の検証）を `anytime-markdown-output` §10 へ統合。書く規約と検証手順を同一スキルへ集約し、旧 dir は `OBSOLETE_SKILL_NAMES` で掃除する。
- 同梱スキル: `anytime-doc-authoring` に要件定義書テンプレート（`references/requirements-template.ja.md`）と記載ルール §2.8 を追加。
- 同梱スキル: agent 拡張の `anytime-impl-test-design`（実装後テスト設計）を `anytime-doc-authoring` §6 へ統合（手順は `references/impl-test-design.ja.md`。試験設計 §5 と同居させ、テスト設計の書き手側スキルを一本化）。
- 同梱スキル: `anytime-spec-lookup`（設計書ナビゲーション）を `anytime-markdown-usage` §D へ統合。どちらもトークン軽減の利用手順のため一本化し、バックリンク逆引きは `doc_backlinks` 優先へ更新。
- 同梱スキル: `anytime-markdown-output` のスキル分担の注記を `anytime-spec-lookup` 統合に合わせて更新。

### Removed

- 同梱スキル: `anytime-spec-lookup` を単体スキルとしては廃止（内容は `anytime-markdown-usage` §D が正本）。

## [1.22.0] - 2026-08-20

### Removed

- MCP（mcp-markdown）: `read_markdown` / `write_markdown` / `grep_markdown` / `compute_diff` / `sanitize_markdown` を削除。エージェント組み込みの Read / Write / Grep / `git diff` で代替する（公開ツールは 10 本）。

### Changed

- 同梱スキル: `anytime-markdown-usage` から削除した MCP ツールの記載を除去。

### Editor Core (markdown-editor / markdown-rich-editor)

- 本リリースでの変更なし。拡張機能とバージョンを同期するための更新。

## [1.21.2] - 2026-08-17

### 変更

- 同梱スキル: `anytime-mermaid` に「色だけに意味を持たせない」アクセシビリティ規則を追加した。`anytime-markdown-check` の記述を整理した。

### Editor Core (markdown-editor / markdown-rich-editor)

- 本リリースでの変更はない。バージョンは拡張機能と同期している。

## [1.21.1] - 2026-08-11

### 変更

- 拡張側の変更はバージョン更新のみ。本リリースはエディタコアの品質修正を運ぶ。

### Editor Core (markdown-editor / markdown-rich-editor)

- 高複雑度関数 28 件を挙動不変で分割した。
- SonarCloud high 指摘を解消した（`setAttribute` → `dataset`、比較関数なしの `sort`、冗長な `void`、非推奨 DOM API）。

## [1.21.0] - 2026-08-09

### 変更

- ドキュメント DB の改名に追随した。`doc-core.db` は `catalog.db` となり、テーブルへ `catalog_` 接頭辞が付く。パス解決と取込エントリを追随させ、既存 DB は拡張が初めて開いた時点でリネームされる。
- 同梱スキルを更新した（`anytime-doc-authoring` / `anytime-markdown-output` / `anytime-markdown-usage` / `anytime-spec-lookup`）。

### Editor Core (markdown-editor / markdown-rich-editor)

- markdown 系の同期リリースに合わせたバージョン更新のみ。機能変更はない。

## [1.20.0] - 2026-08-08

### 変更

- ドキュメント検索データベースを `doc-core.db` から `catalog.db` へ改名し、パス解決を新設の `docDbPath` へ集約した。既存の `doc-core.db` は拡張が初めて開いた時点で自動的にリネームされる。

## [1.19.2] - 2026-08-04

### 変更

- 同梱スキル `anytime-markdown-output` を v6 へ更新しました（c4Scope の宣言基準と使える要素 ID を反映し、判定基準を「一次実装者か」へ改めました）。

### Editor Core (markdown-editor / markdown-rich-editor)

- ランディング用の i18n にロードマップ要件 3 件の文言を追加しました。

## [1.19.1] - 2026-08-03

### 変更

- 拡張マニフェストに `homepage` を追加し、Marketplace のページからプロジェクトサイトへ辿れるようにした。
- README にプロジェクトサイトと他の Anytime 拡張へのリンクを追加した。

### Editor Core (markdown-editor / markdown-rich-editor)

- `html` フェンス内の HTML5 media 要素（`video` / `audio` / `source` / `track` / `picture`）と `crossorigin` を許可（issue #155）
- `installChrome` を分割し認知的複雑度を 128 から 15 以下へ

## [1.19.0] - 2026-08-01

### 変更

- webview の import ブリッジとテーマ配線を、エディタパッケージの新しい用途別 subpath 公開面へ追従させた。

### Editor Core (markdown-editor / markdown-rich-editor)

- パッケージを `markdown-viewer` → `markdown-editor`、`markdown-rich` → `markdown-rich-editor` へ改名（破壊的変更）
- 公開面を用途別 subpath へ整理し、catch-all exports を `internal/*` へ隔離
- スタイル注入・translator 解決・SSR 安全化基底・chrome トークン供給を ui-core へ集約

## [1.18.0] - 2026-07-30

### 変更

- `.mcp.json` の登録ロジック（アトミック書き込み・マージ・登録コマンド）を共通パッケージ `@anytime-markdown/vscode-common` へ移した。挙動は同じだが、`mcpServers` が object でない `.mcp.json` は上書きせず退避するようになった。

### 修正

- webview が Google Fonts を読み込まないようにした。webview の CSP（`style-src ${webview.cspSource} 'unsafe-inline'`）は外部 CDN を許可しておらず、読み込みは必ずブロックされていた。プリセットのフォントはシステムフォントへフォールバックする。不変条件を単体テストで守るため、テーマ適用を `webviewTheme` モジュールへ分離した。
- `ts-loader` の `configFile` を絶対パスで固定し、親方向探索がルートの `tsconfig` を掴むことによる間欠的なビルド失敗を解消した。

### Editor Core (markdown-editor / markdown-rich-editor)

- Google Fonts の `<link>` を再適用のたびに取り除くようにした
- 埋め込みの共起ネットワーク図が共起の向き・時間軸・要素メモに対応

## [1.17.0] - 2026-07-22

### 追加

- コマンドパレットから docsRoot 配下の `index.<lang>.md` を再生成する「Regenerate Doc Folder Indexes」コマンドを追加しました。doc-core.db の走査（DocIngestRunner）が成功した場合、続けて索引再生成を自動実行します（走査失敗時は不完全な入力で上書きしないため実行しません）。

### 修正

- コマンド経由の `startDocIngest` が初回 ingest を実行しない問題を修正しました。ランナー自身の起動時 `runOnce` とコマンドハンドラが続けて呼ぶ `runOnce` が同じ `running` ガードを取り合っており、`regenerateDocIndexes` が誤った失敗警告を出したり、`rebuildDocIndex` の 2 回目がスキップされたりしていました。

### Editor Core (markdown-editor / markdown-rich-editor)

- initialMode オプションを追加し、ホストが起動モードを明示的に指定できるようにしました。
- 共起ネットワーク図種を anytime-graph に追加しました。
- 山括弧オートリンクの sanitizeMarkdown 消失を修正しました。

## [1.16.0] - 2026-07-19

### 変更

- 同梱スキルのインストーラをディレクトリ再帰コピーへ拡張し、複数ファイル構成のスキルが正しく配置されるようにしました。
- 同梱スキル `anytime-doc-authoring` に日本語技術文書の文章規範を追加し、レビュー指摘 3 件（旧スキル参照・テンプレート見出し・出典ライセンス）を対処しました。

### Editor Core (markdown-editor / markdown-rich-editor)

- screenmock 編集ダイアログに右側編集パネル（部品・属性・構造・画面）を追加し、バリアント・色トークン・オフセット・ドラッグ挿入・階層ツリー・画面管理・スニペット・テンプレート・プリセット・並べ替え・整列・ズームに対応しました。
- screenmock デザイン編集がドラッグ並べ替えと Alt 自由配置に対応しました。
- Ctrl/Cmd + ホイールで全体ズームができるようになり、コードブロック編集ダイアログにコードペインの折りたたみ/展開アイコンを追加しました。

### 追加

- 同梱スキル `anytime-doc-authoring` に全 type 共通の文章規範（`references/writing-standards.ja.md`）を追加しました。文体・段落構成・論証の厳密さ・LLM 口調の排除・冗長排除・見出し・読者への誠実さを定め、推敲時のチェックリストを備えます（manifest バンプで配布に反映）。

### 修正

- 同梱スキルインストーラがスキル dir 全体を再帰コピーするようにし、`references/` 等のサブファイルを配布ターゲットへ配置するようにしました（従来は `SKILL.md` のみ配置し、参照ファイルがユーザー環境へ届かなかった）。
- 同梱スキル `anytime-doc-authoring` の技術記事テンプレートの見出しプレースホルダを内容特定型（「なぜそうなるか（内部の仕組み）」）へ改め、文章規範の LLM 口調排除方針と整合させました。文章規範の出典に、派生物である旨とライセンス確認の一文を追記しました。

## [1.15.0] - 2026-07-17

### Editor Core (markdown-editor / markdown-rich-editor)

- screenmock フェンス: 画面遷移・トランジション・部品語彙を備えたインタラクティブな画面モックフェンス。デザイン編集モード（マウスリサイズ + ソース書き戻し）とスラッシュコマンドの挿入項目を追加。cross-review 指摘 9 件の修正を含みます。

## [1.14.0] - 2026-07-17

### 追加

- 同梱の MCP サーバー（`mcp-markdown`）の変更系ツールがセクションロックを検査するようになりました。ロックされた見出しセクションに触れる編集は第 2 の防御層として拒否されます。

### Editor Core (markdown-editor / markdown-rich-editor)

- セクションロック: 見出しセクションを「確定」としてロック可能に（アウトラインのロック/解除ボタン・frontmatter 永続化。FR-8.3）。アウトラインボタンの表示不具合・frontmatter 自動展開・ロック付き文書のマウント失敗の修正を含みます。

## [1.13.4] - 2026-07-16

### Editor Core (markdown-editor / markdown-rich-editor)

- web アプリで表示するプライバシーポリシー文言を更新。拡張機能自体の機能変更はなし。

## [1.13.3] - 2026-07-14

### 修正

- git タイムラインビューのコミット日時をローカルタイムゾーンで表示するようにしました。WSL の Extension Host は `TZ=UTC` で動くため、`Date` のローカル getter が UTC 値を返していました。

## [1.13.2] - 2026-07-13

### 変更

- 同梱スキル `anytime-doc-authoring` の委譲参照を `anytime-dev-cycle` へ更新しました（skill manifest を bump したため activate 時に再配置されます）。

### Editor Core (markdown-editor / markdown-rich-editor)

- コードフェンス内の markdown プレビューが本文幅設定に追従しない不具合を修正しました。

## [1.13.1] - 2026-07-12

### 変更

- 同梱スキル `anytime-doc-authoring` の委譲タスク記載ルールの参照先を `anytime-delegation` へ更新（参照していた `codex-delegation` スキルが統合されたため）。

## [1.13.0] - 2026-07-11

### 追加

- activate 時に同梱の mcp-markdown サーバーをワークスペースの `.mcp.json` へ自動登録（既存エントリとマージし、アトミック書き込みで反映）。

### 変更

- 同梱スキルを更新: `anytime-doc-authoring` スキル（type 別の記載内容規約）と `anytime-spec-lookup`（設計書ナビゲーション。`spec-lookup` から改名）を新規同梱。`anytime-markdown-mcp-tactics` を `anytime-markdown-usage` へリネーム。`anytime-markdown-output` を更新。

## [1.12.0] - 2026-07-11

### 追加

- GitHub で開いた文書に限りノート網パネルを webview に表示（閲覧専用）。

### 変更

- 同梱の mcp-markdown が重複見出しに対して曖昧エラーを返し、update 系ツールが実施サマリを返すよう変更。
- mcp-tactics スキルを実装と同期し、書き側の罠を追記。

### エディタコア (markdown-core)

- ノート網パネルをエディタのサイドツールバーへ配線。フロントマターを編集/レビューモードで表示。

## [1.11.0] - 2026-07-11

### 変更

- アイコン資産を `camel_markdown-<size>` 命名へ統一。

### 修正

- editorMode 通知に hostReadOnly を反映。

### エディタコア (markdown-core)

- ツールバーの「開く」を Google Drive・「GitHub から開く」を含むメニュー化。「新規」ボタン・「保存」メニュー・未保存変更ガードを追加。
- ステータスバーに保存先バッジ（ローカル / GitHub / Drive）を表示。GitHub の上書き保存を「GitHub にコミット」に改名。
- フェンス付き markdown のレンダリングプレビュー、DOMPurify による Mermaid ラベル削除の修正、readOnly prop とユーザー readonly モードの分離。

## [1.10.0] - 2026-07-09

### Editor Core (markdown-editor / markdown-rich-editor)

- Google Drive の Markdown を revision 突合の競合検出付きで開閉・保存する `DriveFileSystemProvider` を追加。
- Google Drive API リクエストとページキャプチャの共有純粋関数を追加。
- コードスパン保護の多項式 ReDoS を修正 (CodeQL js/polynomial-redos)。

## [1.9.1] - 2026-07-02

### セキュリティ

- workspace trust ガードを追加し、Disposable 処理とログ規約をプロジェクト規約に整合。

### Editor Core (markdown-editor / markdown-rich-editor)

- vanilla UI のロジック・状態購読・エラー可視化の回帰を修正、diff 色をテーマトークン化。
- PlantUML encoder 修正、KaTeX/印刷 SVG サニタイズ、webImport サニタイズの対称化と origin 検証。
- vanilla UI のキーボード操作・aria・i18n に対応。

## [1.9.0] - 2026-06-30

### 追加

- VS Code の measure 設定に `full`（画面幅いっぱい）プリセットを追加。

### 修正

- 「Claude 編集中」バナーが解除されない問題を修正（stale 状態の安全網＋ファイル単位ロック配信）。

### Editor Core (markdown-editor / markdown-rich-editor)

- 思考法ダイアグラム: structure-map 図種、プレビュー上でのインラインラベル編集、DSL 由来ラベル編集（structure-map まとめ／causal-loop 極性）。
- マインドマップを FreeMind 風レイアウトへ変更、子ノード重なりを修正。
- 埋め込み用の読み取り専用 `<anytime-markdown-view>` 要素を追加。

## [1.8.0] - 2026-06-27

### 追加

- Web ページ取り込み: 拡張ホストで SSRF ガード付き fetch（リダイレクト各ホップ再検証・content-type/サイズ/タイムアウト制限）により URL を取得し Markdown 化。カーソル位置へ挿入（`/web`）または無題ドキュメントとして新規作成（ツールバー）。

### Editor Core (markdown-editor)

- スラッシュコマンド/ツールバーから Web ページ取り込み（Readability + Turndown）。フロントマターは YAML 安全化。

## [1.7.0] - 2026-06-27

### 追加

- リンク先 Markdown ファイルを Markdown エディタで開く: 内部リンクのクリックで対象をエディタで開き、リンク先ファイルの取得・保存を host 経由で行う。

### 修正

- 内部リンクを window capture フェーズで横取りし、`vscode-resource` URL でブラウザへ遷移しないように修正。ワークスペースルート（先頭 `/`）相対リンクをワークスペースルートで解決。
- webview の `Ctrl+S` を host の保存ハンドラに配線（「名前を付けて保存」ダウンロードダイアログにフォールバックしていた問題を修正）。
- webview mount に `vscodeApi` を配線。

### Editor Core (markdown-editor / markdown-rich-editor)

- mdEmbed トランスクルージョン（インライン編集可能な埋め込み Markdown リンク）、`link` スラッシュコマンド、比較モードのミニマップ差分マーカー、変更オーバービューミニマップの復元、変更 gutter／検索バー／mdEmbed 保存整合性の各種修正。

## [1.6.0] - 2026-06-24

### 追加

- 本文幅(measure)を VS Code 設定 `anytimeMarkdown.measure` で変更可能にし、`fontSize` の配線を復活。

### 変更（破壊的 — 設定）

- ドキュメントルートの設定をトップレベルの `anytimeMarkdown.docsRoot` 1 つに統一。ドキュメント検索の索引とノート網パネルの双方で使用します。旧キー `anytimeMarkdown.noteGraph.repositoryPath` と `anytimeMarkdown.docSearch.docsRoot` は削除したため、いずれかを設定していた場合は `anytimeMarkdown.docsRoot` に再設定してください。
- ドキュメント検索が `docsRoot` 配下全体を索引対象にするよう変更（従来はサブディレクトリ限定）。`anytimeMarkdown.docSearch.subDir` 設定を削除。

### 削除

- 未使用だった `anytimeMarkdown.editorMaxWidth` 設定を削除（エディタ側で適用されていませんでした）。
- `anytimeMarkdown.claudeStatus.directory` 設定を削除。Claude Code の編集ステータスは agent-status ワーカー（DB）から取得するようになり、旧 `claude-code-status.json` ファイルパスは不要になりました。

### Editor Core (markdown-editor / markdown-rich-editor)

- スペルチェック機能を削除。ソースモードが狭幅で折り返すように。画像 crop 編集を全画面化。表インラインツールバーの操作を編集画面へ集約。`embed-all` テンプレートに Anytime Chart / Thinking Diagram 節を追加。HTML 編集の実プレビューとコードブロックプレビューのハイライトを修復。

## [1.5.1] - 2026-06-23

### Editor Core (markdown-editor / markdown-rich-editor)

- 狭い表示幅でも幅広テーブルを横スクロールできるようにした（table wrapper を既定で描画）。

## [1.5.0] - 2026-06-22

### 追加

- `mcp-markdown` MCP サーバーを拡張に同梱し自動登録。拡張のインストールのみで Markdown MCP ツールが利用可能に。
- `doc-core` ドキュメント検索パイプラインを同梱（node:sqlite ベースの ingest ＋ `search_docs` / `doc_backlinks` / `doc_neighbors`）。
- Markdown スキル群を同梱し、起動時にワークスペースの `.claude/skills/` へ自動配置。

### セキュリティ

- 同梱スキル名のパストラバーサルを防止（`isSafeSkillName`）。

### MCP (mcp-markdown)

- `format_markdown` を追加。markdown-check 規約に沿って in-place 整形し、差分サマリのみ返してトークンを削減。
- `search_sections` / `get_frontmatter` / `update_frontmatter` / `grep_markdown` を追加。
- `search_docs` の抜粋・`get_section` の `maxChars` に対応し、節単位の FTS を追加。
- 見出し上の空行を 2 → 1 に変更（整形規約の更新）。

### Editor Core (markdown-editor / markdown-rich-editor)

- vanilla UI プリミティブを `@anytime-markdown/ui-core` へ抽出。
- `anytime-chart` に combo-stacked / combo-area / markers サンプルを追加。chart-core の下部凡例・ドリルダウン・円グラフ中心配置。

## [1.4.0] - 2026-06-20

### 追加

- ノート網パネルに型付きノート関連付け（depends-on / implements / part-of / supersedes / refines）の関係タイプピッカーと凡例を追加し、i18n に対応。フロントマター `related` を gray-matter で型付き解析・書き込み。
- spec 索引ジェネレータ（`spec:index` スクリプト）と `spec-lookup` スキルを追加。

### 修正

- `related` フロントマターの読み書きパスを堅牢化（マージ前レビュー指摘対処）。

### Editor Core (markdown-editor / markdown-rich-editor)

- `chart-core` を同梱。`anytime-chart` フェンスを `<anytime-chart>` Web Component（9 図種・DPR 補正・hover ツールチップ・a11y）で描画。編集ダイアログに「表」タブと `chart` スラッシュコマンドを追加。
- 設定パネルに本文幅切替 UI（集中 / 標準 / 広い）を em 基準プリセットで追加し、可読性を改善。
- mermaid サンプルに新規 5 図種を追加し、既存サンプルの Mermaid 11.15 非推奨構文を修正。
- マージ前レビュー指摘を反映（chartLayer 二重生成・面グラフ欠損点・ヘッダ列フォールバック・タブ状態）。

## [1.3.0] - 2026-06-17

### 追加

- エディタ右レール（Outline 風）にノート網パネルを追加。ドキュメント中心ビュー＋バックリンク、マウスドラッグでの幅変更、ピン留め（自動で閉じない・別ファイルでも初期表示で開く）に対応。

### Editor Core (markdown-editor / markdown-rich-editor)

- フロントマター由来のノート網ビューア、思考法ダイアグラムのプレビュー上 WYSIWYG 編集。
- ソースモードの行番号ガター、本文・比較左ペインへの `.md` ドロップで開く。
- 右端全高サイドレール、未保存時のみ有効な保存アイコン、デザイン仕様への整合。
- editor ルート背景/ソース文字色のダークモード追従と Web Component の chrome トークン自給。

## [1.2.0] - 2026-06-13

### 変更

- 拡張機能のアイコンを camel ブランディングに変更。

### Editor Core (markdown-editor / markdown-rich-editor)

- `anytime-markdown-view` Web Component（React 非依存の read-only カスタム要素）と read-only ビューの font/theme 直置きツールバーを追加。
- Web Component 基底クラスを SSR/Node 安全化。
- read-only 狭幅折り返しの修正と chromeless read-only 表示の復元。

## [1.1.0] - 2026-06-13

### 変更

- TypeScript 6.0.3 へアップグレード（ビルドツールチェーン更新）。

### Editor Core (markdown-editor / markdown-rich-editor)

- エディタ本文デザインをデザイン仕様へ整合し、本文 measure 既定を 1000px へ変更。
- a11y 改善（タップ 44px・focus リング統一・フォント上限拡張）。
- ダークモードのサイドツールバーアイコン消失・ブロックツールバー重なり・mermaid/図ブロックダイアログのダークモード回帰を修正。

## [1.0.0] - 2026-06-12

### 変更

- React-free 化したエディタコアを同梱。webview を vanilla bootstrap 化し、拡張バンドルから React を完全除去（バンドル軽量化）。
- VS Code の言語変更を `editorKey` の remount で反映。

### Editor Core (markdown-editor / markdown-rich-editor)

- エディタコアから React を完全排除。全 NodeView と chrome を native/vanilla 化し、旧 React 実装（136 src / 27 css / 148 テスト）と `markdown-react` パッケージを撤去。
- React island（embed/graph プレビュー）を別パッケージ `markdown-react-islands` へ分離。viewer/rich コアは React-free。
- 多数の回帰修正（コンテンツ CSS・ショートカット・beforeunload・merge モード・compare コードブロック編集・StatusBar）。

## [0.18.0] - 2026-06-08

### 変更

- MUI を全廃し自前 UI プリミティブキットへ書き換えたエディタコアを同梱（拡張からの挙動変化なし）。

### Editor Core (markdown-editor / markdown-rich-editor)

- エディタ chrome と `markdown-rich-editor` から `@mui/material`・`@mui/icons-material` を全廃し、自前 `ui/` プリミティブキットと vendored アイコンへ置換（MUI 削減 Phase3a/3b）。
- MUI `GlobalStyles`・`useTheme`・`useMediaQuery` を stylis ベース `ui/GlobalStyle`・`ThemeModeContext`（`useIsDark`）・自前メディアクエリフックへ置換。peerDependencies から `@mui/*`・`@emotion/*` を削除。
- 比較モードの imageRow バッジレイアウトを修正。

## [0.17.0] - 2026-06-03

### 追加

- 編集中ステータスを agent-status ワーカーから読み取るようにした。

### 修正

- 見出しボーダーをデザイン仕様準拠の墨色に統一。

### Editor Core (markdown-editor / markdown-rich-editor)

- フレームワーク非依存の `diffEngine` / sanitize クラスタを新パッケージ `@anytime-markdown/markdown-engine` へ抽出し、`sanitizeMarkdown` を DOM 非依存化。
- 共有のエディタテーマ CSS 変数インジェクタと Tiptap コンテンツスタイル合成を抽出し、比較モードのスタイルを通常エディタと統一。
- `onUpdate` シリアライズをキーストロークパスから遅延し、図表集計をツールバー向けにキャッシュ。
- 比較ビューの imageRow flex レイアウトとノードビュー renderer の SWC クラスフィールドリセットを修正。

## [0.16.0] - 2026-05-31

### Editor Core (markdown-editor / markdown-rich-editor)

- `@tiptap/*` npm 依存を vendored な Tiptap v3.20.0 ソース（`@anytime-markdown/markdown-*` 名前空間）へ全面置換し、外部 Tiptap サプライチェーンを排除。
- リッチコードブロッククラスタ（図表・ダークモード PDF レンダリング）を新パッケージ `@anytime-markdown/markdown-rich-editor` へ分離。`markdown-editor` は利用側の共有 API を公開。
- エディタコアパッケージを `@anytime-markdown/markdown-editor` へ改名（旧 `markdown-core` 名は vendored Tiptap ソースを保持）。

## [0.15.6] - 2026-05-27

### Editor Core (markdown-core)

- SonarCloud コード品質改善（型アサーション除去・機械的安全修正）。

## [0.15.5] - 2026-05-24

### Editor Core (markdown-core)

- ランディングフッターの mindmap viewer リンク用 i18n ラベルを追加

## [0.15.4] - 2026-05-21

### 変更

- `markdown-core` 0.15.4 に合わせたバージョン更新（拡張固有のソース変更なし）

### Editor Core (markdown-core)

- SonarCloud 指摘を解消（S7780/S6582/S6653/S7776/S3358 ほか）
- `mcp-markdown`: SonarCloud 指摘を解消（S7772/S6594）。`sanitizeMarkdown` の未カバー分岐を検証するテストを追加（branch 88→100%）

## [0.15.3] - 2026-05-20

### セキュリティ

- `claudeHookSetup` の末尾スラッシュ正規表現 `/\/+$/` を O(n) の `charCodeAt` スキャンに置き換え、多項式 ReDoS を修正（CodeQL #818、`vscode-common`）
- Gantt DoS および CSS/HTML インジェクション CVE に対応するため `mermaid` を 11.15.0 へアップグレード

### Editor Core (markdown-core)

- `MarkdownEditorPage` のエディタ初期化 effect から `applyInitialFontSizeOnce` / `buildEditorPortalTarget` ヘルパーを抽出し、認知的複雑度を削減（S3776）
- セキュリティ: `mermaid` 依存をアップグレード（上記参照）

## [0.15.2] - 2026-05-17

### 変更

- AI ノートに関するドキュメントリンクを新規 Anytime Agent 拡張に向け直し

### Editor Core (markdown-core)

- `markdown-core` が `next/dynamic` から `React.lazy` へ移行し、Next.js ランタイム依存を排除

## [0.15.1] - 2026-05-16

### Editor Core (markdown-core)

- テーブルセル本文の `|` を `\|` にエスケープ（カラム区切り破壊を防止）
- `SourceModeEditor` の textarea 高さを mirror と同期させ、エディタ全体を埋めるよう修正
- 画像 URL シリアライズ時のバックスラッシュをエスケープし、ラウンドトリップを保証
- 不要な `spreadsheet-core` 依存を削除
- セキュリティ: 4 件の webview message listener で origin 検証を追加

## [0.15.0] - 2026-05-15

### 変更

- **Breaking:** `anytimeMarkdown.claudeStatus.directory` の空既定値を `.vscode` から `.anytime` に変更。既存環境では設定上書きまたは手動移動が必要
- 既定の `.vscode` ストレージパスを `.anytime` 配下に統一
- Timeline `OutputChannel` 名を `Anytime Markdown` に統一

### Editor Core (markdown-core)

- `markdown-core` を自己完結 i18n に移行 (公開 API 経由でメッセージを export)
- 非ブラウザバンドルでの `navigator` アクセスと動的 import 解決の不整合を修正
- `mcp-markdown` の `server.tool()` 呼び出しをラップして MCP SDK の TS2589 深さエラーを抑止
- `updateSection` と `ssrfGuard` 周辺のテストカバレッジを強化

## [0.14.1] - 2026-05-06

### 変更

- README から廃止された VS Marketplace バッジを削除

### Editor Core (markdown-core)

- admonition の初期表示崩れと末尾改行累積を解消
- セキュリティ: CodeQL 検出の remote-property-injection / log-injection を修正
- `ssrfGuard`・`embedSeenStore`・`embedCache` のテストカバレッジを向上

## [0.14.0] - 2026-05-04

### 追加

- Anytime Markdown アクティビティバーと Timeline ビューを追加
- Timeline ビューと `compareWithCommit` コマンドで git 履歴の閲覧が可能に

### 変更

- 未使用コマンド 5 件を削除

### Editor Core (markdown-core)

- admonition シリアライザに未知ノード型へのフォールバックを追加
- Sonar 修正: Readonly props（S6759）・型アサーション削除（S4325）・否定三項反転（S7735）・Number グローバル（S7773）・replaceAll（S7781）・globalThis（S7764）・安定キー（S6479）
- 複数コンポーネントにわたるヘルパー抽出で認知的複雑度を削減（S3776）

## [0.13.4] - 2026-05-02

### Editor Core (markdown-core)

- admonition の改行シリアライズをべき等（idempotent）に修正
- Press ページ向け i18n 文字列を更新

## [0.13.3] - 2026-04-28

### Editor Core (markdown-core)

- 埋め込み抜粋抽出と OGP/frontmatter 解析を見直し、正規表現バックトラッキング由来の Hotspot（`S5852`）を回避
- コメントのエスケープ処理と正規表現文字列を調整し、Sonar 指摘（`S7780`）に対応

## [0.13.2] - 2026-04-26

### Editor Core (markdown-core)

- admonition ブロック内バックスラッシュ増幅バグを修正
- `ReadonlyToolbar` からダーク/ライトモード切り替えアイコンを削除

## [0.13.1] - 2026-04-25

### Editor Core (markdown-core)

- Anytime Trail LP の利点テキストを「構造可視化 / 動作可視化 / 品質可視化」フレームで刷新

## [0.13.0] - 2026-04-24

### 追加

- 拡張機能メッセージング経由で Webview に埋め込みプロバイダを注入（`fetchOgp` / `fetchOembed` / `fetchRss` プロキシ）
- OGP / SSRF ヘルパーと `rssFetch` の実装を拡張内にインライン化し `rootDir` 制約を満たす
- 拡張アイコンと Marketplace ロゴを `anytime-markdown-128` に刷新
- README を言語リンクと AI ガターハイライトセクション付きに更新

### Editor Core (markdown-core)

- URL 判定・SSRF ガード・プロバイダ IF を含む埋め込みブロック基盤を追加
- OGP カード・YouTube・Figma・Spotify・Twitter・Drawio の埋め込みノードビューを追加
- `/embed` スラッシュコマンドと埋め込み編集ダイアログを追加
- 埋め込み更新検知とバッジ UI を追加（RSS 発見・OGP / RSS フィンガープリント・既読ストア）
- カードバリアントの image スタイル幅リサイズと Markdown ラウンドトリップでの幅永続化に対応
- `imageRow` を grid から flex に切り替え、`block` 表示に戻して埋め込みの隙間を解消

## [0.12.0] - 2026-04-23

### Editor Core (markdown-core)

- スクロール同期ビューポートインジケータ付き `MarkdownMinimap` コンポーネントを追加（クリックでジャンプ）
- 見出し・diff マーカーの位置計算を行う `useMarkdownMinimap` フックを追加
- sumi-e ライトパレットと violet warning カラーを適用
- `TableNodeView` でスプレッドシートの `showApply`/`showRange` を有効化
- スプレッドシート機能を `spreadsheet-core`/`spreadsheet-viewer` パッケージに切り出し

## [0.11.4] - 2026-04-19

### Editor Core (markdown-core)

- Trail Viewer・Markdown Editor CTA リンク文言の i18n キーを追加

## [0.11.3] - 2026-04-18

### 追加

- 中間ファイルの保存パスを指定する `anytimeMarkdown.storagePath` 設定を追加

### 変更

- `ClaudeStatusWatcher` を `vscode-common` 共通パッケージへ移行
- `storagePath` を `database.storagePath` と `claudeStatus.directory` に分割
- Note treeview を削除（vscode-trail-extension へ移動）

### Editor Core (markdown-core)

- ファイルオープン時にフロントマターをデフォルトで折りたたむ

## [0.11.2] - 2026-04-12

### 修正

- `trail-core/src/c4/coverage/` ソースファイルをバージョン管理から除外してしまう `.gitignore` パターンを修正

## [0.11.0] - 2026-04-11

### 追加

- Note パネルを複数ページ対応（`anytime-note-N` ファイル命名）
- FileSystemWatcher によるノートファイルの自動更新
- エディタ編集後の自動保存
- anytime-note スキル: ページ番号引数・要約モード・引継ぎモード追加
- Note ビューにスキル表示ボタンを追加
- ノートページ一覧にフロントマターのタイトルを表示
- 新規ノートページをクリア状態で作成

### 変更

- ツリービューの表示名変更: Agent Note → Note、Agent Memory → Memory

### 削除

- Memory パネルを Anytime Trail 拡張に移動

### 修正

- ノートファイルを開く際の破損キャッシュを回避
- スキル自動生成を復元しパスを `anytime-note-1.md` に更新
- PreToolUse イベントを見逃した場合も Claude ロックを発火するよう修正

### Editor Core (markdown-core)

- エディタ主要コンポーネントの認知的複雑度を低減（SonarCloud S3776）

## [0.10.4] - 2026-04-09

### Editor Core (markdown-core)

- Trail ナビゲーションラベル用 i18n 翻訳キー

## [0.10.3] - 2026-04-08

### 追加

- サイドバーの Agent Note ビューを復元

## [0.10.1] - 2026-04-05

### Editor Core (markdown-core)

- ツールバーのアプリアイコンをハンバーガーメニューに置換
- サイドツールバーの枠線・位置修正

## [0.10.0] - 2026-04-04

### Editor Core (markdown-core)

- PlantUML ソース (.puml) および Mermaid (.mmd) エクスポート
- ロゴ画像パス修正
- ESLint 警告の解消

## [0.9.3] - 2026-04-01

### Editor Core (markdown-core)

- 狭い画面での Mermaid 図の横スクロール対応
- エディタ設定に word-break 設定を追加
- 読み取り専用モードでの見出しクリック時のアウトラインパネル修正

## [0.9.2] - 2026-04-01

### セキュリティ

- ファイルシステム操作の TOCTOU 競合を排他作成フラグで修正
- 一時ファイル作成時のパーミッションを制限（mode 0o600）
- VS Code webview の postMessage ハンドラに origin 検証を追加
- ネットワークデータのファイル書き込みにパス走査防止を追加

### Editor Core (markdown-core)

- エディタモード状態管理用 EditorModeContext を追加
- アウトラインパネルの段階的展開と狭いビューポートでのオーバーレイ
- リファクタリング: エディタ DOM ハンドラ、クロップ、マージフック分離
- テーブルセル高さ、見出しセンタリング、インラインテーブルカーソルを修正

## [0.9.1] - 2026-03-30

### Editor Core (markdown-core)
- 狭い画面向けレスポンシブツールバー（900px以下）
- 全ブロック編集ダイアログにApplyボタンと破棄確認ダイアログ
- スプレッドシート: クリップボード、範囲選択、列フィルタ、グリッドサイズ設定

## [0.9.0] - 2026-03-29

### 追加
- Git treeview 機能を新規 Anytime Git 拡張に分離

### 変更
- VS Code 拡張ページのコピーとアイコン順序を改善
- 画像と埋め込みテンプレートを更新

### Editor Core (markdown-core)
- スプレッドシートモード: Canvas ベースのフルスクリーンテーブル編集（セルサイズ設定、セル単位アライメント、Undo/Redo、範囲選択、ドラッグ並べ替え、コンテキストメニュー）
- テーブルセルモード: クリップボード対応のキーボードナビゲーション
- JSXGraph/Plotly による数式グラフ可視化
- 手書き風テーマプリセット
- フォースレイアウト用物理エンジン

## [0.8.5] - 2026-03-28

### 追加
- 外部/base64 画像の貼り付け時にワークスペースフォルダへローカル保存

### Editor Core (markdown-core)
- ブロックノード（画像等）のコピー&ペーストを修正
- GIF 録画で data URL を使用するよう変更
- サイドパネルのボーダー表示を修正
- テンプレートファイルのリネームと未使用アセットの削除

## [0.8.4] - 2026-03-28

### 追加
- Claude Code 編集通知機能: ファイル編集検知 → エディタロック → 解除フロー
- VS Code 設定: `language`、`themeMode`、`themePreset`
- ツールバーコントロールを VS Code ネイティブ editor title bar に移動
- `mcp-cms` サーバーを `.mcp.json` に登録

### 変更
- Claude 編集ステータスバーアイテムを削除し、オーバーレイ方式に移行
- 未使用の `claudeLock` メッセージハンドラを除去
- AI ノートボタンラベルを「AI ノートを編集」→「ノート編集」に短縮
- jsxgraph と plotly を拡張バンドルから除外（バンドルサイズ削減）

### 修正
- Claude 編集通知のロック/アンロック信頼性問題を解消
- Claude Code hook の配列フォーマットを修正
- hook ファイルパス解析で stdin jq パーシングを使用
- ステータスファイル監視を安定化（fs.watch → fs.watchFile → setInterval ポーリング）
- タイムスタンプベースの重複排除がアンロックをブロックする問題を修正
- ロック検知後のアクティブアンロックポーリングを追加

### エディタコア (markdown-core)
- `showFrontmatter` prop: フロントマター表示制御
- エディタコンテキストメニューに「画面クリア」オプション
- Claude 編集インジケータ: 固定オーバーレイバー（レイアウトシフトなし）
- MUI Menu の Fragment children 警告を修正
- セキュリティ: NEXT_LOCALE cookie の Secure 属性追加、importDrawio サニタイズ修正

## [0.8.3] - 2026-03-27

### 追加
- Anytime Git との拡張機能間 diff 連携用 openCompareMode コマンド

### 変更
- Git treeview 機能（リポジトリ、変更、グラフ、タイムライン）を新しい Anytime Git 拡張機能に分離

### エディタコア (markdown-core)
- Math Graph: LaTeX 数式のグラフ可視化（JSXGraph, Plotly.js）
- Handwritten テーマプリセット（手描き風見出し・Admonition・ダイアグラム）
- デフォルトテーマを Handwritten に変更

## [0.8.2] - 2026-03-25

### エディタコア (markdown-core)
- Mermaid: テーマ変更時の古い SVG クリア修正
- ライトモードの配色・PDF エクスポート改善

## [0.8.0] - 2026-03-25

### 変更
- `vscode-extension` パッケージを `vscode-markdown-extension` に名称変更

## [0.7.7] - 2026-03-23

### 追加
- ツリービューエクスプローラに「ファイル名のコピー」コンテキストメニュー項目
- ファイルを開く際の自動再読み込みをデフォルト有効化

### 修正
- ツリービューのドラッグ&ドロップがコピーではなく移動するよう修正

## [0.7.6] - 2026-03-22

### エディタコア (markdown-core)
- スラッシュコマンド: ブロック編集ダイアログ自動起動、frontmatter/脚注改善
- blockquote の Tab/Shift+Tab ネスト（最大6階層）
- Admonition スラッシュコマンドのラベル修正

## [0.7.5] - 2026-03-22

### 変更
- 「AI Note」を「Agent Note」に名称変更（コマンド名・メッセージ・CLAUDE.md 自動追記）

## [0.7.1] - 2026-03-22

### エディタコア (markdown-core)
- ブロック要素アライメントの統一（text-align + inline-block）
- SonarQube 588件の CODE_SMELL 修正

## [0.7.0] - 2026-03-21

### エディタコア (markdown-core)
- GapCursor（ブロック要素左側のカーソル表示）
- スクリーンキャプチャ + ImageCropTool トリミング
- ソースモード base64 画像折りたたみ
- 外部変更の自動再読み込み + 変更ガターハイライト
- MarkdownViewer コンポーネント
- セキュリティ: ReDoS/Cognitive Complexity 修正

## [0.6.5] - 2026-03-20

### エディタコア (markdown-core)
- Admonition スタイルを GitHub 準拠に変更
- テーブル選択時の Ctrl+C/X 修正
- ReDoS 脆弱性修正

## [0.6.4] - 2026-03-20

### 追加
- ツールバーアイコンをアプリのラクダロゴに変更
- VS Code API 型スタブ（`vscode.d.ts`）を追加し型安全性を向上

### 変更
- ブロック移動・複製ショートカットを VS Code のみ有効に変更（Web の Chromium 競合回避）

### エディタコア (markdown-core)
- 用紙サイズ表示（A3/A4/B4/B5、余白調整）
- テンプレート挿入スラッシュコマンド
- スクロールバー・インラインコードの WCAG AA 準拠

## [0.6.3] - 2026-03-20

### エディタコア (markdown-core)
- テンプレートファイル名変更、見出しスタイル変更
- XSS/ReDoS セキュリティ修正

## [0.6.1] - 2026-03-20

### エディタコア (markdown-core)
- GIF レコーダーブロック（/gif スラッシュコマンド）
- ブロック要素キャプチャ保存（PNG/SVG/GIF）
- ブロック単位 Ctrl+C/X、右クリックメニュー対応
- スラッシュコマンド: /h4, /h5, /image, /frontmatter

## [0.6.0] - 2026-03-19

### 追加
- VS Code 拡張: クリップボード画像の自動ファイル保存（Ctrl+V / D&D で images/ に保存しリンク挿入）
- VS Code 拡張: activationEvents 最適化（onLanguage:markdown + onView）
- VS Code 拡張: Workspace Trust 対応（untrustedWorkspaces: limited）
- VS Code 拡張: Markdown リンク検証（ファイル存在・アンカー存在チェック、Diagnostics API）
- VS Code 拡張: パスのコピー・ファイルインポート・外部ファイル D&D をツリービューに追加

### 修正
- VS Code ソースモードで Ctrl+Z（Undo）が効かない問題を修正
- 貼り付け画像が VS Code webview で表示されない問題を修正（base href 動的設定）

### セキュリティ
- ウェブビューメッセージの実行時型ガードを追加（TypeScript 型アサーションから typeof チェックに変更）

### エディタコア (markdown-core)
- 画像アノテーション（SVG オーバーレイ + コメント）
- 画像トリム・リサイズ（プリセットボタン）
- セマンティック比較（見出しベース LCS マッチング）
- コンテキストメニュー、罫線テーブル自動変換、キーボードショートカット追加

## [0.5.2] - 2026-03-17

### エディタコア (markdown-core)
- 全画面テーブル比較: セル単位 diff ハイライト
- パネルヘッダー高さ統一、定数化

## [0.5.1] - 2026-03-15

### 追加
- ツールバーに再読込ボタンを追加（VS Code 拡張のみ）
- VS Code 拡張の多言語化（package.nls.json / package.nls.ja.json、README.ja.md）

### 変更
- customEditors の priority を `option` に変更（VS Code 標準テキストエディタがデフォルト）

### 修正
- Ctrl+S 保存時に外部変更通知が表示される問題を修正（onWillSaveTextDocument で抑制）

### エディタコア (markdown-core)
- セクション番号の挿入/削除機能
- Excel/Google Sheets テーブル貼り付け対応
- ハードブレイク自動付加
- Details/Summary・インライン数式の削除

## [0.5.0] - 2026-03-15

### 変更
- README.md を英語に翻訳

### エディタコア (markdown-core)
- 統一ブロック編集ダイアログ（全7ブロックタイプ）
- ライブプレビュー、ズーム/パン、サンプル挿入パネル
- 共通コンポーネント10件抽出、定数化

## [0.4.0] - 2026-03-11

### エディタコア (markdown-core)
- アウトラインパネル折りたたみ、セクション番号自動表示
- EditorToolbar/MergeEditorPanel 分割リファクタリング
- セキュリティ: SSRF/ReDoS 防止

## [0.3.0] - 2026-03-10

### エディタコア (markdown-core)
- YAML フロントマター対応（認識・保持・編集）
- ブラウザスペルチェック設定

## [0.2.8] - 2026-03-09

### エディタコア (markdown-core)
- 全画面コード比較: 行単位マージ
- Readonly/レビューモードでカーソル・テキスト選択有効化

## [0.2.4] - 2026-03-08

### 追加
- アクティビティバーにアウトラインパネルを追加（TreeView）
- アクティビティバーにコメントパネルを追加（TreeView）

### 変更
- ステータスバーを VS Code ネイティブに移行（カーソル位置・文字数・行数・改行コード・エンコーディング）
- アクティビティバーアイコンを Markdown 風 M 字アイコンに変更
- Open Markdown Editor コマンドを削除
- Compare with Git HEAD コマンドを削除

### 修正
- VS Code Undo/Redo 時の空行消失を修正
- エディタ高さ計算で DOM 実測値を使用し、ステータスバー非表示時の空白を解消

## [0.1.0] - 2026-03-06

### 追加
- FileSystemWatcher による外部変更通知（VS Code 拡張機能）

### 修正
- VS Code 拡張機能でのソースモードタブ切替時永続化

### エディタコア (markdown-core)
- ビューモード（読み取り専用ブラウジング）
- 行番号ナビゲーション (#L)

## [0.0.11] - 2026-03-04

### エディタコア (markdown-core)
- インラインコメント、コールアウト、脚注、セクション番号拡張
- コードブロック シンタックスハイライト（lowlight）
- スラッシュコマンドによるブロック挿入

## [0.0.9] - 2026-03-03

### エディタコア (markdown-core)
- KaTeX 数式レンダリング（インライン・ブロック）
- 目次自動生成、エンコーディング/改行コード変換

## [0.0.7] - 2026-03-01

### エディタコア (markdown-core)
- スラッシュコマンドメニュー、PDF エクスポート
- Mermaid/PlantUML リサイズハンドル、コードブロックコピーボタン

## [0.0.3] - 2026-02-27

### 修正
- vscode-markdown-extension package.json に repository フィールドを追加（vsce 警告解消）

## [0.0.2] - 2026-02-26

### 追加
- VS Code のカラーテーマとエディタのダーク/ライトモードを同期

### 変更
- VS Code 拡張機能でヘルプ・バージョン情報メニューを非表示に変更

### 修正
- ソースモードの行番号がクリップされる問題を修正

## [0.0.1] - 2026-02-26

### 追加
- VS Code Custom Editor（*.md / *.markdown ファイル対応）
- Compare with Markdown Editor: エクスプローラーのコンテキストメニューから外部ファイルを比較モードの右パネルに読み込み
- 比較モード中の Ctrl+S で右パネルの内容も元ファイルに保存
- VS Code 設定連携: fontSize, lineHeight, editorMaxWidth

### エディタコア (markdown-core)
- WYSIWYG Markdown エディタ（Tiptap ベース）
- ソースモード切替、比較（マージ）モード
- テキスト書式、見出し、リスト、ブロック要素、テーブル、画像
- Mermaid / PlantUML ダイアグラム
- 検索・置換、アウトラインパネル、テンプレート挿入
- バブルメニュー、ステータスバー、キーボードショートカット
