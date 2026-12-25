# 変更履歴

"Anytime Agent" 拡張機能の主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/) に基づいています。

## [Unreleased]

## [2.3.0] - 2026-12-26

### 追加

- 同梱スキル `anytime-dev-cycle` に、Codex へ委譲する前の契約検査（`delegation-contract-check.cjs`）を追加しました。対象パスの実在、変更禁止範囲との重なり、対象に隣接するテストの許可漏れ、検証コマンドの着手前の結果を調べ、`timeout` の推奨値（見積りの 3 倍。20〜90 分）を出します。
- 同梱スキル `anytime-dev-audit` に検証モードを追加しました。`/anytime-dev-audit 検証` で、モデル・effort・指示ファイル・スキルの違いを、同じタスク（実装とレビュー）の繰り返し実行で比べ、成功率、成功 1 件あたりの費用、時間を表にします。エージェントの実行には利用料がかかるため、実行回数と費用の上限を示し、承認を得てから始めます。設定は書き換えません。
- タスクの記録漏れの警告を追加しました。Claude がコミットしたのにタスクの `log.md` を更新していないと、応答の終わりに画面へ警告を出します。警告は次に記録されるまで 1 度だけで、Claude の作業は止めません。`claude -p` などの非対話の実行では出しません。
- 同梱スキル `anytime-dev-audit` に導入モードを追加しました。`/anytime-dev-audit 導入` で、新規・既存のプロジェクトに足りない設定（`CLAUDE.md`、docsRoot、`develop` ブランチ、権限など）を調べて計画を示し、承認した項目だけを作ります。引数なしの診断は、これまでどおり何も変更しません。

### 変更

- **破壊的変更:** 同梱スキル `anytime-loop-start` / `anytime-loop-stop` の起点を、`.tickets/` の Markdown チケットから GitHub issue へ変えました。リポジトリの関係者が作成し、ラベル `agent` が付いた open の issue を拾います。進み具合はラベル `in-progress` / `needs-human` で表し、報告は issue のコメントに書きます。close は人が行います。認証済みの `gh` CLI が必要です。既存のチケットは移行しません。子セッションが行うのはコードのファイルの編集までで、ブランチの作成・コミット・テストの実行はしません。未コミットの変更を人が確かめてコミットします。
- 同梱スキル `anytime-dev-cycle` の実行手段の判定（`delegation-triage.cjs`）を変えました。`--verify` は必須です。検証コマンドが実在しないときは、メイン直執行にせず実装計画へ戻します。自動検証が無いタスクは `--manual-verify`、文書だけのタスクは `--doc-only`（除外 ID `E6`）を指定します。
- `anytime-dev-cycle` の事前チェックは、`codex` の有無を毎回調べ、検査結果を 7 日で失効させます。未完了プランは直近 30 日に更新したものだけを挙げ、同じ worktree に他のセッションがあるときは先頭行を警告にします。
- `anytime-dev-cycle` の中断規則と信頼境界の文を直しました。テストを先に失敗させる段階と着手前からの失敗は「失敗の反復」に数えず、ファイルの読み取りは許可と明記しました。
- `anytime-dev-cycle` の完了通知の形を変えました。結論を冒頭に置き、「何が変わったか」「承認した内容から変わった点」「未解決事項」「次回の懸念点」「工程の記録」を見出しと表で分けます。該当が無い部分は省き、同じ内容を 2 回書きません。
- 同梱スキル `anytime-analysis` の手順を変えました。
  - 依頼を「原因分析・外部資料の突合・選択肢の比較・判断の依頼」の 4 種類に分け、種類ごとに手続きと形式を決めます。外部資料の取り込み用に、突合型のひな形を加えました。
  - 根拠の表（エビデンス台帳）と、原因を覆す証拠を先に探す手続き（事前反証）を、`--deep` を付けない通常の分析でも行います。台帳は提案書の末尾に残ります。
  - 原因の候補が複数あるときに、仮説と証拠を表で比べる手続き（競合仮説分析）を加えました。
  - 提案書の frontmatter に `status`（`proposed` / `adopted` / `rejected` / `superseded`）を加え、推奨に「予測した結果・測る指標・見直す条件」を書くようにしました。
  - 第一原理思考を、レンズの 1 行から手続きに変えました。技術選定などの選択肢の比較、改善案がどれも現行の微修正にとどまるとき、案の根拠が前例や類推であるとき、「第一原理で」と指示したときや、現行の構成が要るかを問うたときに、制約を「原理・契約・慣習」に分け、理由の無くなった慣習を外して解を組み立て直し、現行と比べます。結果は制約の表として提案書に残ります。
- Claude Code のセッション開始時の案内に、続きの作業では前回の記録を読んでから始める手順を加えました。タスクの `log.md` の末尾を読み、`git log` や実際の作業場所と照合し、現在地・次のアクション・未解決の論点を 3 行で報告するよう Claude に求めます。新しいタスクとレビューのセッションは対象外で、会話の圧縮の直後には表示しません。
- 同梱スキルを開発ガイドラインと食い違わないようにしました。
  - `anytime-dev-cycle`: 設計書からの意図的な逸脱の理由を、タスクの `log.md` に残します。スキル・フック・拡張の設定を変えたときは、docsRoot の `guideline` も突き合わせます。
  - `anytime-analysis`: ADR のひな形に「予測した結果」と「見直す条件」を加えました。
  - `anytime-doc-authoring`: 箇条書きを 3 階層まで認め、技術記事の「つまり」での言い換えを勧めるのをやめました。
  - `anytime-doc-authoring`、`anytime-dev-cycle`: テスト仕様書を、ユーザーの指示がある時に加えて、リリース手順が新機能のぶんを求める時にも作るようにしました。

### 修正

- ループの検知による Kill Switch の発動が、同じワークスペースのほかの Claude Code セッションまで止めていたのを直しました。止まるのはループしたセッションだけです。手動の発動は、これまでどおり全セッションを止めます。解除コマンドは、どちらの停止もまとめて解除します。
- 拡張をアンインストールしても、Claude Code のフックの登録（`~/.claude/settings.json`）とスクリプト（`~/.claude/scripts/`）が残っていたのを直しました。VS Code の次回起動時に外します。同じエントリに足してある自分のフックと、そのフックがまだ呼んでいるスクリプトは残します。
- 文書点検フックの登録・削除が、同じエントリに足してある自分の Stop フックや、後ろへ処理をつなげたコマンド、別の場所に置いた同名のスクリプトを呼ぶフックまで消していたのを直しました。
- 同梱スキル `anytime-loop-start` の成果物の公開（`docs-publish.cjs`）で、push に 1 度失敗すると、以後の公開がすべて「未 push のコミットがある」で止まっていたのを直しました。push に失敗したら自分のコミットを取り消し、ファイルは作業ツリーに残します。別のセッションや人が先に push していた場合に備えて、コミットの前に origin の先行分を取り込みます（fast-forward のみ。作業ツリーの変更と重なるときは、何も変えずに止めます）。
- macOS で、フックが動くたびに「claude process not found」などの警告が出ていたのを直しました。並行セッションの衝突の検知が働くのは Linux と WSL です（README に明記しました）。
- ワークスペースのパスに単一引用符があると、コミットの記録が止まっていたのを直しました。パスの一部がスクリプトとして解釈されることもなくなります。
- Claude Code が Bash を実行している間、直前に編集したファイルが編集中として記録され続ける問題を直しました。Anytime Markdown 拡張が、そのファイルを誤ってロックしていました。
- `~/.claude/settings.json` に書き込めない、または設定の形でない内容が入っているときに、拡張の起動が途中で止まる不具合を直しました。フックの登録だけを見送り、Agent マッピング・Git Activity・worktree 占有・Kill Switch は動きます。形が想定外の `settings.json` は書き換えません。
- 「ノートページを削除」などツリーの行から呼ぶコマンドを、コマンドパレットから実行するとエラーになる不具合を直しました。これらのコマンドはコマンドパレットに表示しません。
- AI ノートの「パスをコピー」が、存在しない `anytime-context.md` のパスをコピーする不具合を直しました。最新のノートページのパスをコピーします。
- フォルダを開いていないウィンドウで、拡張ホストの作業ディレクトリが属するリポジトリへ作業スナップショットを取り続ける不具合を直しました。
- Windows で Codex への引き継ぎがターミナルの起動に失敗する不具合を直しました。Windows では PATH 上の codex を絶対パスで起動し、作業フォルダにある同名のファイルは実行しません。Windows と、引き継ぎの本文が長いときは、本文を引数に載せず handoff doc を読ませます。
- 同じフォルダを別のプロファイルや別の接続（WSL とローカルなど）で開いたときに、過去の破壊的な git 操作の警告が一斉に出る不具合を直しました。通知済みの記録が無いときは、起動より後の操作だけを警告します。
- ワークスペースのフォルダを移動・改名・コピーした後、`anytime-note` スキルが古いノートフォルダを指し続ける不具合を直しました。違いが拡張の書いたノートフォルダのパスだけなら、新しいパスで書き直します。パスを自分で別の場所へ書き換えた場合や、本文を編集した場合は上書きしません。
- worktree 占有と Git Activity の一覧が、手動で更新するまで古いままになる不具合を直しました。worktree 占有は表示中 10 秒ごとに、Git Activity は記録が変わったとき、取得の成否が変わったとき、スナップショットの作成後に更新します。
- worktree 占有の「コマンドをコピー」が、ブランチ名をそのままコマンドへ埋め込む不具合を直しました。記号を含むブランチ名は安全な文字へ置き換え、基点にその行のコミット ID を明示します。

### 削除

- 設定 `anytimeAgent.tickets.directory` と `anytimeAgent.tickets.workspace` を削除しました。issue ループは、ワークスペースの `origin` が指す GitHub リポジトリを対象にします。

## [2.2.0] - 2026-12-22

### 追加

- Kill Switch を手動で発動・解除するコマンド `Anytime Agent: Kill Switch` / `Kill Switch 解除` を追加しました。Anytime Trail 拡張から移したもので、遮断するフックと同じ拡張にそろえました。
- 同梱スキル `anytime-doc-authoring` と、編集した Markdown の点検を求める Claude Code の Stop フックを追加しました。Anytime Markdown 拡張から移したものです。
  - 設定は `anytimeAgent.docCheckHook`（既定 `true`）です。未設定の間は、旧設定 `anytimeMarkdown.claudeDocCheckHook` に従います。
  - Anytime Markdown 拡張も更新してください。1.29.0 以前では、「Markdown スキルを再配置」を実行した時や、スキルをまだ配置していないワークスペースを開いた時に、スキルが古い版に戻ることがあります。また、1.29.0 以前は旧設定だけを見てフックを登録・削除するため、併用中に無効にするには両方の設定を `false` にしてください。
- 同梱スキル `anytime-reverse-spec` を追加しました。Anytime Markdown 拡張から移したものです。基本設計書の生成には、これまでどおり Anytime Trail 拡張が必要です。
  - 生成する設計書の `c4Scope` を、`anytime-doc-authoring` の決まり（システム全体の `sys_…` とパッケージの `pkg_…` だけ）にそろえました。これまでは、パッケージより細かい要素の ID も書いていました。
  - Anytime Markdown 拡張も更新してください。1.29.0 以前では、「Markdown スキルを再配置」を実行した時や、スキルをまだ配置していないワークスペースを開いた時に、スキルが古い版に戻ることがあります。

### 変更

- 同梱スキル `anytime-reverse-spec`: Claude Code 2.1.355 の仕様に合わせて組み直しました。
  - 本文を約 5 分の 1 に短くし、各工程の手順を `references/` へ移しました。会話が圧縮されても、守るべき決まりと実行順が残ります。
  - サブエージェントの完了を待ってから次の工程へ進むようにし、起動時に `model` と `effort` を両方渡すようにしました。
  - 章 3〜5・8〜11 の本文と評価の採点は、サブエージェントがファイルに書き、メインの会話には要点だけを返します。
  - 生成物は、作業用の場所で確かめてから出力先へ反映します。`dry-run` では出力先を変更しません。
  - `anytimeTrail.workspace.path` が未設定で `repoRoot` も指定していない場合は、現在の Git リポジトリのコードグラフが Trail DB に在るかを確かめ、無ければ中断します。これまでは確かめずに現在のフォルダを解析対象にしていました。
- 設定 `anytimeAgent.tickets.workspace` に、任意のプロジェクト名を指定できるようにしました。これまでは決まった 3 つの値しか選べませんでした。`anytime-loop-start` は、対象から外したチケットの件数を `workspace` の値ごとに報告します。
- 作業ツリーのツールチップの最終活動を、ほかの表示と同じ書式（例: `2026/7/19 23:57`）にしました。
- 同梱スキル `anytime-dev-cycle`: マージ前レビューの指摘への対処を、タスクの `log.md` に記録するようにしました（§2.4）。`anytime-cross-review` も同じ書式を使います。
- 同梱スキル `anytime-dev-cycle`: Claude Code 2.1.355 の仕様に合わせ、本文を約半分に短くしました。会話が圧縮されても残るよう、必須ゲートを先頭に置きました。
  - モデルと effort の表を `references/model-effort.md` へ、レビュー記録の書式を `references/review-log.md` へ移しました。
  - サブエージェントの起動時に `model` と `effort` を両方渡すようにしました。Claude Code は再開後もモデルを保つため、メインとモデルが違うサブエージェントを必ず作り直す決まりは廃止しました。
  - `/effort` で選んだレベルを上書きしていた `effort: medium` の指定を外しました。
  - 事前チェックは、スキルの更新を日付ではなく内容で判定し、同じ作業ツリーを使う他の生存セッションを報告します。拡張が `CLAUDE.md` に書く案内も、毎回実行する内容に改めました。
  - 委譲の判定は、`--workspace` と `cd <dir> &&` 付きの検証コマンドも確かめ、確かめられない場合は警告します。
- 同梱スキル `anytime-dev-cycle`・`anytime-cross-review`: Codex のモデルを `gpt-6.2-sol` と `gpt-6.3-astra` に更新しました。これらのモデルを使える Codex CLI が必要です。
- 同梱スキル `anytime-cross-review`: Claude Code 2.1.355 の仕様に合わせました。
  - Claude と Codex をどちらもバックグラウンドで起動し、両方の完了を待ってから相互検証に進みます。中断の条件は、会話が圧縮されても残るよう先頭に置きました。
  - `/effort` で選んだレベルを上書きしていた `effort: medium` の指定を外しました。
  - 規則ファイルの変更は変更前の規則で判定し、既存実装との重複を `info` で報告します。
  - Codex の時間の上限を、既定で 5 分から 15 分に延ばしました。
- 同梱スキル `anytime-loop-start` を手動起動専用（`disable-model-invocation: true`）にしました。`/anytime-loop-start` で起動します。チケットループの 2 回目以降は、これまでどおり自動で実行されます。
- 同梱スキル `anytime-analysis`: 起動時の文脈を減らすため、説明文を短くしました。提案書の起動の言葉と手順は変わりません（共起グラフについては「削除」を参照してください）。
- 同梱スキル `anytime-analysis`: Claude Code 2.1.355 の仕様に合わせ、必須ゲートを先頭に置きました。会話が圧縮されても残ります。分析の手順は変わりません。
  - ヘルプ・思考レンズ・因果分解の手順を `references/` へ分け、使う時だけ読むようにしました。
- 同梱スキル `anytime-doc-authoring`: レビュー文書に書く指摘の書式を、例と許容値で示しました。
- 同梱スキル `anytime-dev-audit`: 診断の基準を Claude Code 2.1.355 に合わせました。`MEMORY.md` の上限（200 行または 25KB）、`paths` 付き rules のロード、`AGENTS.md` の直接読み込み、auto モードの既定化、フックの `onFailure`、`Explore` が CLAUDE.md を受け取らない点などを直しています。
- 同梱スキル（`anytime-loop-stop` を除く 8 本）: 開発元の環境だけにある資料・スクリプト・パスへの参照を外し、どのプロジェクトでも使える記述にしました。
  - `anytime-dev-cycle` の起動条件を、特定のリポジトリ名からコードの開発・変更全般に改めました。
  - `anytime-doc-authoring` の索引の再生成は、プロジェクトにコマンドがあれば使い、無ければ手で更新します。
  - `anytime-loop-start` が子セッションに許可する push を、`push origin HEAD` だけに絞りました。force push は許可されません。
  - Codex への委譲では、サンドボックスを起動できる環境なら `--sandbox workspace-write` を使います。
  - `Explore`・`Plan` サブエージェントが CLAUDE.md を受け取らないことを、委任の手順に書きました。

### 削除

- 同梱スキル `anytime-analysis`: 共起グラフ（`.cooc.json`）を出力するモードを廃止しました。提案書の出力だけになります。共起グラフの表示と、Anytime Graph 拡張の MCP サーバーは変わりません。
- ループ検知・節ロック違反・Kill Switch の操作を Anytime Trail 拡張へ渡す記録を廃止しました。警告と遮断の動作は変わりません。
- 同梱スキル `anytime-test-spec`: `anytime-doc-authoring` の §7（テスト仕様書）へ統合しました。`/anytime-doc-authoring テスト仕様書 <対象>` で起動します。`.claude/skills/anytime-test-spec/` は有効化時に削除します。
- 同梱スキル `anytime-session-exit`: `anytime-dev-cycle` の完了通知（§6）へ統合しました。`.claude/skills/anytime-session-exit/` は有効化時に削除します。Anytime Trail が取り込んでいた `debrief` ブロックの出力をやめ、達成度・未解決事項・次回の懸念点を通常の文章で書くようにしました。タスクの `log.md` へ完了を書く手順も外しました。
- 開発工程の同梱スキルから Anytime Trail への参照を外しました。`anytime-analysis`・`anytime-cross-review`・`anytime-dev-cycle` は、Trail の DB や MCP の代わりに Git の履歴・レビュー文書・設計書の検索を使います。
- 同梱スキル `anytime-dev-audit`: Anytime Trail の取込を調べる診断（D1〜D5）とスクリプトを削除しました。設定に残った他プロジェクトのパスの点検（旧 D7）は、手順として残しています。
- 同梱スキルから Anytime Markdown 拡張のスキル（`anytime-markdown-output`・`anytime-markdown-usage`・`anytime-mermaid`）への参照を外しました。frontmatter・出力先・出力後の点検の決まりは `anytime-doc-authoring` に書いたため、本拡張だけで使えます。
- チケットボードを削除しました。サイドバーのビューと、開く・再読み込み・GitHub サインインのコマンド、設定 `anytimeAgent.tickets.provider`・`anytimeAgent.tickets.github.*` が無くなります。チケットのファイルはそのまま残ります。`anytime-loop-start` が使う `anytimeAgent.tickets.directory` と `anytimeAgent.tickets.workspace` は変わりません。

### 修正

- 同梱スキル `anytime-reverse-spec`: コードグラフを読む SQL が、撤去済みの列 `repo_name` を参照して必ず失敗していた不具合を直しました。
- 会話の圧縮前に未記録の決定を書くよう促すとき、案内する `log.md` の場所を Anytime Trail が取り込む場所とそろえました。環境変数 `MEMORY_CORE_JUDGMENT_LOG_DIR`、Git リポジトリのルートの `CLAUDE.md`、ルートの `docs` の順に決めます。worktree では、本体リポジトリのルートを使います。セッション開始時の案内と書き忘れの警告も同じです。選んだ場所が無いときと、Git リポジトリの外では促しません。
- 同梱スキル `anytime-cross-review`: Codex のレビューが成立していないのに「指摘 0 件・成功」になる不具合を直しました。
  - 存在しない比較元、Git リポジトリの外、差分の無い対象、不明な引数は、Codex を起動せず終了コード 4 で止めます。`--base=<ref>` と `--cwd=<dir>` の形式も無視せず受け付けます。
  - 決まった書式に合わない本文は、一部の崩れや空の判定も含めて失敗として扱い、本文をログに残します。本文が終了の印を引用しても、以降の指摘を落としません。
  - Codex がコミットした場合と、日本語名の未追跡ファイルを書き換えた場合も、書き込みとして検出します。
  - 時間切れや中断のとき、Codex が起動した子プロセスも止めます。これまでは残って、後からファイルを書き換えることがありました（Windows では、直接起動したプロセスだけを止めます）。
  - 書き込みを検出したときのログに、ファイルの内容を出さないようにしました。

## [2.1.0] - 2026-12-21

### 追加

- Claude Code の長期記憶（`~/.claude/projects/*/memory/`）を守る機能を追加しました。`anytimeAgent.memory.enabled` で無効にできます。
  - 記憶の変更を、この PC だけのローカル Git へ 1 分ごとに保存します。`Anytime Agent: 記憶の履歴を表示` から、前の版へ戻すコマンドをコピーできます。
  - API キーなどの秘密情報を、記憶とタスクの記録（`records/tasks/<タスク ID>/log.md`）へ書く操作を拒否します。
  - `MEMORY.md` が読み込み上限の 80% に達すると、セッション開始時に知らせます。
  - 会話が圧縮される前に、未記録の決定を `log.md` へ書くよう Claude に促します。しきい値は `anytimeAgent.memory.flushThresholdTokens` で変えられます。

### 変更

- 同梱スキル `anytime-dev-audit`: Anytime Markdown がドキュメント検索を廃止したため、点検項目 D6（ドキュメント索引）を削除しました。ほかの項目の番号は変わりません。

### 修正

- 起動時に `~/.claude/settings.json` を更新するとき、自分で追加したフックを消すことがある不具合を直しました。本拡張のフックと同じエントリに追加したものや、`my-commit-tracker.sh` のように名前が似たもの、本拡張のスクリプトに自分の処理をつなげたコマンドが対象です。つなげたコマンドは残したうえで本拡張のフックも登録するため、スクリプトが 2 回動くことがあります。
- Claude の使用量の取得が応答しないとき、15 秒で打ち切るようにしました。前回の値があれば古い値として表示し、無ければ取得エラーを表示します。これまでは応答を待つ間、使用量が更新されませんでした。
- ステータスワーカーが止まると、自動で起動し直すようにしました。起動元のウィンドウを閉じた場合も含みます。PC の再起動後に、同じプロセス ID の別プロセスをワーカーと取り違えることもなくなりました。
- 引き継ぎは、**新ターミナルで claude 起動** で開いたセッションだけに渡すようにしました。これまでは、最初に入力したセッションが受け取っていました。ほかのセッションへ渡すときは、引き継ぎのパスをコピーして貼り付けてください。
- `claude -p` の実行では、最後に未記録の決定を書くよう促さないようにしました。最終報告が置き換わっていました。
- 作業スナップショットを、`.claude` のようにドットで始まるフォルダと、未追跡ファイルの多いリポジトリでも作れるようにしました。
- `Anytime Agent: 記憶の履歴を表示` に、記憶フォルダを丸ごと失ったプロジェクトも出すようにしました。
- 状態の DB を作り直した後も、破壊的な Git 操作を警告するようにしました。Git 活動ビューでは、新しい操作が 200 件を超えても破壊的操作が残ります。
- チケットを続けて保存したとき、Git のロックで失敗したり、同じ ID を 2 度割り当てたりする不具合を直しました。60 秒で終わらない push は打ち切って知らせます。
- チケットのリポジトリに push 先が無く、変更がこの PC だけに残る場合、ボードで 1 度知らせるようにしました。
- ブランチの切り替えや pull で、セッションのコミット数が増えないようにしました。その場で作ったコミットだけを数えます。
- **Planned** のファイルを、どの環境でも表示するようにしました。`plan` か `plans` という名前のフォルダにある Markdown をプランとして扱います。これまでは、開発者の環境の決まった場所でしか動きませんでした。
- ⚠️ の付いた古いセッションにも、削除メニューを出すようにしました。
- **AI ノートスキルを開く** で、ワークスペースに配置したスキルを開くようにしました。これまではホームフォルダを見ていたため、見つからないと表示していました。
- 再読み込みのコマンドや GitHub へのサインインの後に、チケットボードの一覧を取り直すようにしました。
- Codex のセッションが 2,000 件を超えても、引き継ぎに失敗しないようにしました。
- Claude の使用量の初回取得がレート制限に当たった後、空の使用量を表示する不具合を直しました。待ち時間が終わると取り直します。
- 大きなツール結果の直後に、トークン数と ⚠️ が消えないようにしました。セッションのタイトルは、ウィンドウを再読み込みしなくても表示されます。

### セキュリティ

- 衝突の警告でコマンドを自動承認しないようにしました。通常の許可確認が表示されます。
- Git をコマンド名ではなく絶対パスで起動するようにしました。リポジトリ直下に置かれた `git` は実行しません。`PATH` に絶対パスの `git` が無い環境では `ANYTIME_GIT_PATH` で指定してください。
- 拡張と Claude Code のフックからステータスワーカーへの要求（書き込み用のトークンを含む）を、`127.0.0.1` のワーカーのポートへだけ送るようにしました。これまでは `agent-worker.json` に記録された URL へ送っていたため、このファイルを書き換えると別のホストへ送られるおそれがありました。

### 削除

- **破壊的変更:** Anytime Trail だけが使うフック 4 本（`token-budget.sh`・`safe-point.sh`・`flight-review.sh`・`user-feedback.sh`）を、本拡張からは登録しないようにしました。Anytime Trail を使う場合は、自分で登録する 2.1.0 以降へ更新してください。`~/.claude/settings.json` に登録済みのものは残ります。Anytime Trail を使っていなければ、手で削除してかまいません。
- 設定 `anytimeAgent.budget.*` を廃止しました。Anytime Trail の `anytimeTrail.budget.*` を使ってください。そちらで未設定の項目には、設定ファイルに残っている値を Anytime Trail が引き続き使います。

## [2.0.0] - 2026-12-19

### 修正

- `~/.claude/settings.json` の書き込みが途中で失敗しても、元の内容が残るようにしました。

### 非推奨

- `anytimeAgent.budget.*` は Anytime Trail 2.1.0 の `anytimeTrail.budget.*` へ移りました。新しい設定が未設定の間は、設定済みの値を引き続き使います。

### 削除

- **破壊的変更:** Ollama ビューと「Ollama を起動」コマンドを廃止した。ローカル LLM を使う機能が拡張から無くなったため。Ollama の起動はターミナルで `ollama serve` を実行する。
- `session-guard.sh`（経過時間とターン数の警告）を廃止した。全プロジェクトで最後に更新されたログを見ていたため、別のセッションの経過時間で警告することがあった。起動時に、`~/.claude/settings.json` の登録と `~/.claude/scripts/session-guard.sh` を削除する。コンテキスト量の警告は、Agent マッピングのバッジ（`anytimeAgent.contextWarnTokens`）で確認できる。
- 同梱スキル `anytime-dev-cycle`（35 → 36）: ローカル ollama への委譲を廃止した。配置済みの関連スクリプトと判定基準は、起動時に削除する。

## [1.21.2] - 2026-12-19

### 変更

- 同梱スキル `anytime-dev-cycle`: Trail が設計書とコードの矛盾を検知しなくなったため、変更した設計書は読んで突き合わせる手順にした。

## [1.21.1] - 2026-11-30

### 修正

- Windows 形式のパスで、Codex セッションが現在のワークスペース（worktree）に属するかの判定が外れていた。

## [1.21.0] - 2026-10-25

### 追加

- 同梱スキル `anytime-test-spec`（v1）を追加した。実装済みの自動テスト（unit / integration / E2E）を列挙し、テスト結果ではなく「何を確かめているか」を受け入れ試験で人がレビューするためのテスト仕様書を新規作成・更新する。テストの列挙は同梱スクリプト `collect-tests.cjs` が行い、更新時は前回の基準コミットからの差分で追加・変更・削除されたテストを特定する。削除されたテストは行を消さずに残し、確認範囲が縮んだことをレビューできるようにした。列挙は行単位の近似のため、タイトルを確定できなかった呼び出しは `unparsed` として出力し、列挙漏れに気づけるようにした。テスト本体の中の条件付き `test.skip` は `conditional-skip` フラグとして示す。
- `anytime-dev-cycle`（33 → 34）: 受け入れ試験の最初の段（自動テストの内容確認）の入力として `anytime-test-spec` を参照するようにした。

### 削除

- 同梱スキル `anytime-build-webapp` を廃止した。起動時に、本拡張が配置した記録（`.claude/skills/.anytime-agent-skills.json`）のある `.claude/skills/anytime-build-webapp/` を削除する。記録の無い同名ディレクトリ（自作など）は削除しない。

### 変更

- 同梱スキル `anytime-loop-stop` / `anytime-dev-audit` / `anytime-note` を手動起動専用（`disable-model-invocation: true`）にした。Claude Code の起動時文脈に description が載らなくなり、`/スキル名` でだけ起動する。「チケットループを止めて」のような自然言語では起動しないため、`/anytime-loop-stop` のように名前で呼ぶこと。`anytime-loop-start` は対象外。セッション内の cron が発火させるプロンプト `/anytime-loop-start` はスラッシュコマンドとして展開されず、モデルが Skill ツールで読み込む必要があるため。

## [1.20.8] - 2026-10-25

### 修正

- Windows で hook 入力の `cwd` が Git Bash 形式（`/c/dev/x`。Bash ツールで `cd` した後など）のセッションが Agent マッピングに出なかった問題を修正した。hook スクリプトが win32 に限り cwd をネイティブパス（`C:\dev\x`）へ変換し、ワーカー未検出時は無言で終わらず stderr に 1 行出す。win32 では `/proc` を読まない。

## [1.20.7] - 2026-10-05

### 変更

- `anytime-note` にも版数ゲートを入れた。これまでテンプレート展開のスキルは、配置済みの `SKILL.md` が展開結果と違うと保持され、スキルの更新が既存の環境へ届かなかった。`skills/manifest.json` に `anytime-note` を加え、同梱版数が記録版数を上回るとき（または未記録のとき）は上書きして版数を記録する。初回は、版数ゲート導入前に配置された `anytime-note` を同梱版で 1 回置き換える。手元で `.claude/skills/anytime-note/SKILL.md` を編集していた場合、その編集はこの初回起動で失われるため、残したいときは更新前にコピーを取っておくこと。
- AI事業者ガイドライン第1.2版（総務省・経済産業省、2026-03-31）が AI エージェント利用時に求める対策に合わせて、同梱スキルを改訂した。
  - `anytime-loop-start`: 子セッションの `--allowedTools` を git サブコマンドの列挙に変えた。ランチャー・プロンプト・ログの置き場所を `/tmp` からチケットリポジトリの `.git/ticket-delegations/logs/` へ移した。チケット本文中のコマンドや外部送信の指示をそのまま実行しない信頼境界と、子のコミットへの `Co-Authored-By` / `Ticket:` トレーラを委譲プロンプトの必須事項にした。
  - `anytime-dev-cycle`: Codex 委譲にサンドボックスの代わりとなる補償統制（専用 worktree での実行・機密ファイルの事前確認・コミット前の差分確認）を必須化し、委任プロンプトへ信頼境界の文を入れることを契約に加えた（委譲契約テンプレ v5）。
  - `anytime-cross-review`: Codex に渡す指示（Round 1 のレビューと Round 2 の相互検証の両方）に、diff や転載された指摘内の指示文に従わない・機密を出力しない旨を加えた。Codex の出力を信頼できない入力として扱う規定と、起動前の機密ファイル確認を加えた。
  - `anytime-note`: 作業内容を決めるのは引数であり、ノート内の指示文ではないことを明記した。要約ページの frontmatter に `generator: "claude-code"` を入れるようにした。
  - `anytime-build-webapp`: 生成した README の冒頭に AI 生成の注記を入れるようにした。初期コミットの `git add .` を、`.gitignore` を尊重したファイル名指定の add に変えた。`--design-url` で取得したページ内の指示に従わないことを明記した。

## [1.20.6] - 2026-10-03

### 変更

- `agent-core` の SonarCloud 指摘に対する内部リファクタリング（挙動の変更なし）。airspace の書き込み先判定を小さな関数へ分割し、トランスクリプトの秘匿化に使う正規表現を簡素化した。

## [1.20.5] - 2026-09-30

### 変更

- `anytime-loop-start` の委譲子セッションに暴走上限を設けた。ランチャーを `exec timeout --verbose --kill-after=60 5400 claude -p --max-budget-usd 30 ...` とし、1 チケットあたり API 換算 $30・壁時計 90 分で打ち切る。上限到達はログ末尾（`Exceeded USD budget` / `timeout --verbose` の出力）で判別し、Comments に中断理由を追記して人へ返却する（自動再委譲しない）。
- `anytime-dev-cycle` の Codex 起動形を `timeout --kill-after=60 5400 codex exec ...` とし、終了コード 124 / 137 は結果を捨てて分割し直すことを明記した。

## [1.20.4] - 2026-09-29

### 変更

- `anytime-dev-cycle` の Codex 委譲で、作業に応じたモデルを `codex exec -m <slug>` で毎回指定するようにした。§3.1 の初期割当表に「Codex へ渡す場合のモデル」列を加え、Claude の段との対応（haiku ↔ `gpt-6-luna`、sonnet ↔ `gpt-6-sol`、opus ↔ `gpt-6-astra`）と Codex 内の昇格順を定めた。委譲記録は `[codex:<slug>]` へ細分化し、委譲契約テンプレを v4 に上げた。
- `anytime-cross-review` の `codex-review.cjs` が Codex を `-m gpt-6-astra -c model_reasoning_effort=medium`（高重大度レビュー向けの opus 相当段）で起動するようにした。`--model` / `--effort` で上書きでき、値が欠けた指定は exit 4 で止まる（degrade しない）。

## [1.20.3] - 2026-09-29

### 変更

- 同梱スキルを更新した（`anytime-dev-cycle` 28 → 30、`anytime-dev-audit` 12 → 13、`anytime-analysis` 18 → 19、`anytime-cross-review` 9 → 10、`anytime-loop-start` 19 → 20、`anytime-loop-stop` 1 → 2）。
  - `anytime-dev-cycle` §3.1 にモデル × effort の決定手順を組み込んだ。判断順は (1) 4 軸分類 → (2) 初期割当表（モデル × effort） → (3) 検証手段があれば低 effort で実行し失敗のみ昇格 → (4) `anytime-dev-retro` の受動 Eval で較正。effort の指定経路（`/effort`・agents 定義の `effort:` frontmatter・`codex -c model_reasoning_effort`）と、Trail が effort を記録しない間は委譲結果行に `— effort=<level>` を併記する運用を明記した。バグ修正手順の「2 案提示」を CLAUDE.md / AGENTS.md の「提示せずベストプラクティス案で実装」に揃え、fable 行の「Opus 5」固定を外し、`references/delegation.md` の見送り行の扱いを `grounding.cjs` の実装に合わせた。
  - `anytime-dev-audit` §1.3 を、自前の 7 観点表から global CLAUDE.md を含む範囲での `/claude-api prompt-audit` 起動へ置き換えた。同スキルが無い実行系向けに旧 7 観点を縮退経路として残した。
  - `anytime-loop-stop` の生存判定を `kill -0` 単独から `anytime-loop-start` と同じ判定式へ揃えた。
  - `anytime-analysis` / `anytime-cross-review` / `anytime-loop-start` の不在パス・移設済み参照・不在メモリ wikilink を是正した（prompt-audit High 指摘）。

## [1.20.2] - 2026-09-26

### 変更

- 同梱スキルを更新した。`anytime-session-exit` の締め手順で Flight Record の指示を閉じる（`record_instruction` close）ようにし、`anytime-dev-cycle` の委任較正表を再較正し、起動時文脈を減らすためスキル description を短くした。

## [1.20.1] - 2026-09-23

### 変更

- 同梱スキルを更新した。サブエージェントが CLAUDE.md を継承しないとしていた記述を実測（CLAUDE.md と rules は継承し、スキル本文は継承しない）に合わせて直した（`anytime-analysis` / `anytime-dev-audit` / `anytime-dev-cycle` / `anytime-loop-start`）。`anytime-dev-cycle` に fork と fresh のサブエージェントの選び分け、`anytime-dev-audit` に供給経路（プラグイン・hooks スクリプト・同期スキル）の read-only 棚卸し、`anytime-loop-start` に子セッションで `--restricted` を使わない理由を足した。

## [1.20.0] - 2026-09-21

### 追加

- Codex セッションにも **新セッションへ引き継ぎ** を追加した。選択した Codex セッションの rollout（`~/.codex/sessions`）だけを決定論的に読み、目的・直近状態・変更ファイル・実行コマンドを圧縮したうえで、`codex fork`/`codex resume` ではなく `codex [PROMPT]` で新しい session ID の Codex セッションを、元セッションの記録済み作業ディレクトリで起動する。引き継ぎ本文はシェルへ文字列連結せず、VS Code の `shellPath`/`shellArgs` で codex プロセスを直接起動して渡す（rollout 由来の本文にシェル制御文字が含まれても再解釈されない）。rollout 不在・読み取り不能・作業ディレクトリ不在・Codex CLI 起動不能は通知し、新規ターミナルを作らない。

## [1.19.0] - 2026-09-13

### 追加

- 同梱スキル `anytime-dev-audit`（manifest 8 → 10）: 外部ツール設定と Trail の ingest 配線を診断する領域を追加した。`ingest-wiring-check.cjs` が 7 点（D1〜D7 = 監視リポジトリの解決、コミット取込の鮮度、恒久 skip のパイプライン、LLM 到達性、`lep.json` の `stage` 妥当性、ドキュメント索引、他プロジェクトを指す残留パス）を、パイプライン台帳ではなく**実際に取り込まれたデータ**を読んで判定する。2026-09-12 に anytime-travel で実測したところ、`caravan_pipeline_runs.CommitResolver` が 786 回連続で `success` を返す裏でコミット取込は 11 日間止まっていた。success の回数は健全性の証拠にならない。VS Code 設定は Machine → User → workspace の順にマージし、読めなかった値は 0 ではなく「測定不能（理由）」として報告する。`.anytime/trail/db` が無いワークスペースでは D1〜D5 を失敗ではなく対象外として扱う。終了コードは `2`（診断自体が中断）と `1`（error 指摘）を分けるので、「測定できなかった」が「配線が壊れている」と読まれることはない。

### 変更

- 同梱スキルから `superpowers` プラグインへの依存を外した（`anytime-cross-review` 7 → 8、`anytime-dev-cycle` 23 → 26、`anytime-loop-start` 16 → 17、`anytime-build-webapp` 6 → 7）。マージ前レビューの経路は `pr-review-toolkit:code-reviewer` subagent を直接指し、git worktree の手順はプラグインのスキルへ委ねずルール側に書き出した。同プラグインは毎セッション 5,421 バイトを常時注入し、現行の既定モデルが明示的に削除を求める「完了前の再検証ゲート」を同梱していた。
- 同梱スキル（`anytime-analysis` 15 → 16、`anytime-dev-cycle`）: 旧既定モデル名（Fable 5）の残骸を Opus 5 へ追随させた。

### Bundled Packages (tickets-core / section-lock-core / agent-core)

- チケットの slug 生成とフロントマター配列パーサから super-linear バックトラック（Sonar S8786）を除き、セクションロックの ATX 見出し読み取りを走査に置き換えた。
- ハンドオフの秘密情報伏字化で、区切り文字と後続空白を 1 つの任意グループへ畳み、`KEY=value` の値側を `\S` で固定した。伏字化する文字列の集合は変わらない。

## [1.18.0] - 2026-08-22

### 追加

- 同梱スキル `anytime-build-webapp`: `--devcontainer` オプションを追加した。スキル同梱テンプレートから `.devcontainer/devcontainer.json` を生成する（`docker-compose.yml` / `Dockerfile` は不在時のみ）。参照リポジトリのクローン結果に依存せず WSL ホストで Dev Container を作成できる。既存ファイルは一覧提示して確認してから上書きする。

### 変更

- 同梱スキル: `anytime-analysis` / `anytime-build-webapp` の検証手順の参照先を、markdown 拡張の `anytime-markdown-output` §10（出力後の検証）へ更新した（旧 `anytime-markdown-check` の統合に伴う）。**markdown 拡張と同一リリースで配ること** — markdown 拡張だけ先に出すと配置済みの `anytime-markdown-check` が削除され、本拡張の未更新スキルが存在しないスキル名を指す。
- 同梱スキル `anytime-build-webapp`: 生成スタックを Next.js（T3 Stack）固定にし、インタビューを 5 問から 4 問へ減らした。

### 削除

- 同梱スキル: `anytime-impl-test-design` を markdown 拡張の `anytime-doc-authoring` §6（実装後テスト設計。手順は `references/impl-test-design.ja.md`）へ統合し、本拡張の同梱から外した。配置済みの旧 dir は `anytime-dev-cycle` の `oldNames` により activate 時に削除される。
- 同梱スキル: `anytime-ux-archeologist` を markdown 拡張の `anytime-reverse-spec` 外形リバースモード（手順は `references/ux-archeologist.ja.md`）へ統合し、本拡張の同梱から外した。配置済みの旧 dir（旧名 `ux-archeologist` 含む）は `anytime-dev-cycle` の `oldNames` により activate 時に削除される。
- 同梱スキル `anytime-build-webapp`: Python バックエンド（FastAPI）経路を、設計・計画ドキュメント／スタック定義／scaffold テンプレートごと削除した。

## [1.17.1] - 2026-08-20

### 変更

- 同梱スキル `anytime-dev-audit`: `MEMORY.md` 索引の整理手順を追加し、上限をバイト数ではなく行数（200 行）へ訂正した。

## [1.17.0] - 2026-08-19

### 追加

- Bash 経由のファイル書き込みも airspace の claim へ記録するようにした。Edit / Write を通さないコマンド実行でも、同じファイルを触る他セッションを検知できる。
- 永続ブランチ（`master` / `main` / `develop`）への直接コミットを機械的に拒否するゲートを追加した。`develop` ブランチを持つリポジトリだけを対象とし、例外はコマンド行の脱出口で明示する。

### 変更

- 同梱スキル `anytime-dev-cycle`: 段 4（実装）の実行手段を Codex 委譲既定へ改めた。継続によるモデル復帰の実測値と、その再現期間の但し書きを回転リファレンスへ追記した。

### 修正

- Bash コマンドから書き込み対象を推定する処理を修正した（6 件）。リダイレクトと `cd` のずれ、パイプ越しの `cd`、`;` と改行が続く区切りの判定、ディレクトリ宛ての `cp` / `mv` と BSD `sed -i ""`、`cp` / `mv` のオプション値と実在判定、`-T` / `--no-target-directory` 指定時の宛先展開。
- `SendMessage` による継続でサブエージェントの model 指定が失われる問題を、回転判定で塞いだ。

## [1.16.0] - 2026-08-17

### 変更

- 同梱スキル: `anytime-dev-audit` にスキル競合スキャン観点を追加した。`anytime-analysis` に因果分解の規律（定量固定・分解軸の宣言・打ち手からの停止判定・3 軸採点）を追加し、`anytime-build-webapp` の PLAN を更新した。

## [1.15.1] - 2026-08-11

### 変更

- 同梱スキル `anytime-analysis` を更新した。知識グラフ検索（`search_caravan_book`）をワークフローへ配線し、記録済みの決定・過去の不具合から grounding を始めるようにした。
- `agent-core` の高複雑度関数を分割した（transcript 解析・status worker・JSONL spool・section-lock ゲート・stop フック spool）。挙動は変えていない。

## [1.15.0] - 2026-08-09

### 変更

- 同梱スキルを更新した。`anytime-cross-review` に worktree 起動の実態と実在する検証手段を注記し、`anytime-analysis` / `anytime-impl-test-design` / `anytime-session-exit` も併せて更新した。
- airspace バンドル導入・worktree 所有者判定・同梱スキル配線を `trail-core` → `trail-activity` のパッケージ改名へ追随させた。

## [1.14.1] - 2026-08-08

### 変更

- 緊急スプールの説明と同梱スキルの記述を、Trail のデータベース改名（`activity.db`）へ追従させた。

## [1.14.0] - 2026-08-08

### 追加

- SessionStart フックで、そのセッションがどの指示に属するかの宣言を毎回依頼するようにしました。指示とセッションの対応はこの宣言だけが作るため（先頭プロンプトの文面からは推測しません）、宣言を忘れると Flight Record 上で同じ作業が別々の行に分かれます。依頼は他セッションとの衝突有無に関わらず出します。衝突時だけ助言する airspace に相乗りさせると、単独作業のセッション（大多数）で一度も出ないためです。

### 変更

- 同梱スキル `anytime-debrief` を `anytime-session-exit` へ改名し v2 へ更新しました（出力形式ではなく発火タイミングを名前に出しました）。旧名で配置済みのコピーは初回 activate で移行します。

## [1.13.0] - 2026-08-04

### 変更

- 同梱スキル `anytime-analysis` を v10 へ更新しました（`anytime-stock-cooccurrence` への委譲記述を削除し、共起グラフ出力モードを一般形へ戻しました）。

### 修正

- airspace バンドルの導入と worktree 所有者の判定で、git を PATH 探索でなく絶対パスで起動するようにしました（SonarCloud S4036）。

### 削除

- `anytime-stock-cooccurrence` スキルを同梱から外した（株価特化の規約は別プロジェクト固有のスキルへ移した）。移設先での誤削除を避けるため自動 cleanup は登録していないので、配置済みコピーは手動で削除する。汎用の共起グラフ出力モードは `anytime-analysis` §9 に残る。

## [1.12.0] - 2026-08-03

### 追加

- ソースにアクセスできない稼働中の Web アプリから、デザインシステム・UI/UX 設計思想・ユーザビリティ評価をリバースエンジニアリングする `anytime-ux-archeologist` スキルを同梱した。
- 同スキルに 48 項目のヒューリスティック評価チェックリストを追加し、宣言のみで未実装だった 4 観点を `measure-ux.js` へ実装した。

### 修正

- チェックリストの区分内訳の集計を実データへ合わせた。
- チケットの `extras` の未知キーが API / RPC 経由で消える問題を修正した。
- 同梱スキルのマージ前レビュー指摘 8 件へ対処した。

### 変更

- 拡張マニフェストに `homepage` を、README にプロジェクトサイトと他の Anytime 拡張へのリンクを追加した。

## [1.11.0] - 2026-08-01

### 追加

- チケットをローカル git 経由で読み書きできるようにし、GitHub 認証を不要にした。プロバイダ生成でローカル git / GitHub を切り替え、保存先は設定から選ぶ。
- 同梱スキル `anytime-analysis` に批判的思考レンズ 9 種を追加した。
- 汎用の共起グラフスキルから相場向けを切り出し、同梱スキル `anytime-stock-cooccurrence` を新設した。

### 変更

- 同梱スキル `anytime-proposal` を `anytime-analysis` へリネームし、「提案書の生成」から「分析と分析結果の出力」へ再定義した。提案書（RFC / ADR / 軽量提案）に加えて、調査結果を共起グラフ（`.cooc.json`）として出力するモードを追加した。併せて progressive disclosure 化し、モデル名のハードコードを解消した。
- `anytime-stock-cooccurrence`: 追記手順を append 禁止（全量 replace）へ是正し、定義的リンクを禁止、クラスタ命名規約を改め、スライス別の孤立ノード検査を追加した。
- その他の同梱スキルを更新: `anytime-dev-cycle`（並行実行数の早見表・予防系規律）、`anytime-dev-audit`（CLAUDE.md のプロンプティング規範照合）、`anytime-impl-test-design`（verifier-first 規律）、`anytime-build-webapp`（Phase 6 を `verification.md` へ分離）。

### 修正

- 未認証判定を init 送信時の解決結果に相乗りさせ、余分な往復を無くした。
- 認証導線を復活させ、保存先の UI を設定へ寄せた。
- local-git プロバイダのマージ前レビュー指摘を対処した。

## [1.10.0] - 2026-07-30

### 追加

- チケット管理を本拡張へ移設した。専用の TreeView からチケットの webview パネルを開き、リポジトリ / ブランチ解決、GitHub 認証、プロバイダ生成、webview と拡張ホスト間の RPC ハンドラを備える。
- webview 向けの `next-intl` shim（ネスト解決と ICU 補間）を `@anytime-markdown/vscode-common` 経由で追加した。

### 修正

- チケットリポジトリを `tickets.directory` 設定から解決し、git 実行の基点をそのリポジトリに固定した。
- webview の初期化エラーを起こしていた循環 import を断った。
- 型検査を host / webview で分離し、host コードでの DOM 誤参照の検出力を戻した。テストも `tsconfig.test.json` で型検査対象に含めた。
- `save` でも tickets-core のフロントマター検証を通し、応答の `updated_at` を永続化内容と一致させた。
- リダイレクト先も許可ホスト判定にかけ、`Request` の method / body を inner へ引き継ぎ、webview メッセージ処理の例外を握り潰さずログへ残すようにした。

## [1.9.0] - 2026-07-22

### 追加

- 委譲マーカーの heartbeat 化: チケットループのヘッドレス子セッションへ hooks（PostToolUse/Stop/SessionEnd）を注入し、同梱 heartbeat-hook.cjs が `state`/`lastActivity`/`updatedAt` をマーカーへ追記するようにしました。進捗観測が「push 済み差分＋生死判定」の間接推定からマーカー読み取りへ変わりました（子セッション実行中観測 Phase 1）。
- チケットループ: 作業成果物ドキュメント（検討結果・設計書・レポート等）をチケット本文へ貼らず docsRoot 配下へ保存し、チケットにはリンクを記載する契約を追加しました。子セッションは docsRoot のドキュメントをコミット・push まで行い（チケットファイルに加えて）、リンクはローカルパスから git blob URL / Drive 共有リンクなどのリモート URL へ書き換え、他環境からも開けるようにしました。
- チケット: コメントスレッドを折りたたみ表示（既定: 最新 1 件のみ展開）にし、コメントの編集を投稿者本人（操作者）のみへ制限しました。
- チケット管理ボード表示: リストと同じフィルタ欄（ステータス・優先度・担当・ワークスペース）を表示するようにし、アーカイブ表示の切替をビュー切替ボタン群からフィルタ欄右端のチェックボックスへ移しました。

### 変更

- チケットのステータスから `in_review` を廃止し、4 状態モデル（backlog/up_next/in_progress/completed）へ簡素化しました。完了は Comments への「完了報告:」コメント追記と既存の手離し手順（担当を `user` へ返却）で行い、`completed` への遷移は人の手動操作のみとしました。
- チケット編集ダイアログの最大幅を 900px へ広げました（フォーム項目増加への対応）。

### 修正

- ゾンビ（`<defunct>`）プロセスのクレームが生存と誤判定される問題を修正しました。`/proc/<pid>` の存在・comm・starttime だけではゾンビを排除できないため、`/proc/<pid>/stat` の state を確認し `Z` を死亡として扱うようにしました。
- 作業ツリー占有状況ツールチップの最終活動時刻を、表示時にローカルタイムゾーンへ変換するようにしました（保存は UTC のまま）。
- 着手宣言の push 競合でチケットループが自滅し以後全チケット着手不能になる問題を修正しました。着手宣言前に BASE コミットを記録し、失敗時は BASE へ reset → pull --ff-only → 再判定 → 1 回だけリトライする設計に変更しました。
- `anytime-loop-start` の委譲起動テンプレートで、プロンプト本文の内容次第で引用が崩れる問題を修正しました。起動スクリプトとプロンプトを分離し、プロンプトを stdin 経由で渡すようにしました。
- Comments セクションの境界判定が本文中の「Comments」という単語を見出しと誤検知し、Description を巻き込む問題を修正しました。見出し行のみに限定しました。
- チケット編集ダイアログの本文プレビューが初回表示時に白紙になる問題を修正しました（フォーム状態の初期化を mount 後の effect からレンダー中の調整へ変更）。
- コミット成功時にチケット編集ダイアログを閉じるようにし、離脱ボタンの表記を編集可能なチケットでは「キャンセル」へ変更しました（アーカイブ済みの読み取り専用ビューは「閉じる」のまま）。
- 依存チケットのリンクで切り替えた際に本文プレビューが直前のチケットのまま残る問題と、`git reset --hard` が子セッションの未コミット作業を巻き込みうる問題を修正しました（マージ前レビュー指摘 error 1 件・warn 1 件への対処）。

## [1.8.1] - 2026-07-19

### 変更

- 同梱スキル `anytime-dev-audit`: レビュー指摘 3 件（旧スキル参照・テンプレート見出し・出典ライセンス）を対処しました。

### 修正

- 同梱スキル `anytime-dev-audit` の `/usage` 裏取り参照を、統合済みの `anytime-dev-retro`（コスト詳細分析。旧 `anytime-token-budget`）へ更新しました。

## [1.8.0] - 2026-07-17

### 追加

- 生成フック: セッション終了デブリーフを trail サーバーへ依頼する Stop フック（`flight-review.sh`）と、事後の修正指示を報告する UserPromptSubmit フック（`user-feedback.sh`）を追加しました（いずれもサーバー未達時は fail-open / silent skip）。
- 同梱スキル: チケットループがスキル内で cron 自己確保するようになり、`anytime-loop-start` / `anytime-loop-stop`（停止スキル新設）へ分割しました。チケット選定を担当 × ワークスペースで行い、担当を `user` へ返却する手離し手順を追加しました。

### 変更

- `anytime-ticket-loop` を `anytime-loop-start` / `anytime-loop-stop` へリネームしました。

### 修正

- ループスキル: ゾンビプロセスを生存セッションと誤認する判定、委譲の権限不足、チケット変更の `push` 漏れ 2 箇所と委譲子セッション実行中の進捗観測欠落を修正しました。

## [1.7.0] - 2026-07-17

### 追加

- Kill Switch 連携: 緊急状態台帳（`emergency.json`）とフックゲート判定（`ANYTIME_AIRSPACE=off` より前に評価）、生成フックへのセーフポイント配線を追加しました。
- PreToolUse ゲート: セクションロック検査（ロックされた markdown セクションへの編集を拒否）とツール呼出ループ検知を追加しました。trail サーバー不達時のイベントは emergency spool（JSONL・rename 先行 drain）へ書き出します。
- チケット管理: チケットリポジトリを指定する `anytimeAgent.tickets.directory` 設定を追加しました。Agent Note のページ作成がコンテキスト引数とページテンプレート生成に対応しました。
- 同梱スキル: `anytime-ticket-loop`（チケット駆動実行。チケット作業は子セッションへ委譲し、親は低コストモデルで動作）と `anytime-build-webapp`（Web アプリ MVP の雛形生成）を追加しました。
- Agent マッピング: セッションの hover に PID を表示するようになりました。

### 修正

- PID 列の移行を列ごとの独立判定にし、部分適用状態から復旧可能にしました。
- 台帳書込の失敗を握り潰さず通知するようにしました。

## [1.6.0] - 2026-07-16

### 追加

- 同梱スキル `anytime-dev-audit`（Anytime Trail 拡張から移管）: PC 環境と Claude Code 設定を read-only で診断するスキル。2026-07 の運用ベストプラクティス観点を反映した。

### 変更

- `anytime-dev-cycle`: 委譲契約 v3（委譲見積→実測の突合ループ必須化・過去委譲の reference class 集計）、内周ループのハーネス設計（loop engineering）、委譲・監督の安全設計、承認ゲートの What（要件書・設計書と受け入れ試験）承認への再設計（プラン単位承認の廃止）、設計書ドリフト検知の段 5 ゲートへの移管。
- `anytime-cross-review`: 委譲・監督の安全設計を反映。

## [1.5.0] - 2026-07-14

### 追加

- 並行セッションの衝突防止（airspace）を追加しました。セッションが作業中の作業ツリーとブランチを台帳に主張し、同一ブランチで生きている別セッションからの編集を Claude Code のフックで拒否します。台帳は `.git/anytime/` 配下（全 worktree で共有・デーモンや DB は不要）に置き、生存は `/proc` で観測します。意図的な並行作業には `ANYTIME_AIRSPACE=off` を脱出口として用意しました。
- 作業ツリー所有権ビューを追加しました。どのセッションがどの作業ツリー・ブランチを所有しているかを表示し、衝突する代わりに別 worktree へ退避できるようにします。
- git 活動タイムラインビューを追加しました。git 操作（commit・merge・rebase・ブランチ作成/削除・reset・force push）を `reference-transaction` フックで実行元セッションつきに記録し、セッション別に束ねた TreeView で表示します。
- 未コミット作業の非破壊スナップショットを追加しました。タイマーで作業ツリー（追跡・未追跡とも）を git の ref 名前空間へ記録します。index やユーザーの編集には触れません。復元コマンドと `anytimeAgent.workSnapshot.*` 設定を併せて追加しました。

### 修正

- `/api/oauth/usage` が 429 を返したときに Claude Usage の消費率が無言で消える問題を修正しました。取得値を拡張ホスト間で共有キャッシュし、バックオフと縮退表示で空欄化を避けます。
- git タイムラインの日時をローカルタイムゾーンで表示するようにしました。WSL の Extension Host は `TZ=UTC` で動くため、`Date` のローカル getter が UTC 値を返していました。
- 同梱スキルの更新がユーザーへ届くようにしました。`installStaticSkillDir` は配置済みファイルの内容が同梱と異なると常に preserve していたため、`SKILL.md` を変更しても既にスキルが配置されたワークスペースへ二度と反映されませんでした（`anytime-cross-review` が実在しない `references/` パスを指したまま出荷されていました）。配置を `skills/manifest.json` の版数（記録先 `.claude/skills/.anytime-agent-skills.json`）でゲートし、同梱版数が上回るときだけ上書き・据置ならローカル編集を保持・版数未記録のワークスペースは一度だけ修復するようにしました。

## [1.4.0] - 2026-07-13

### 追加

- ワークスペース `CLAUDE.md` への `anytime-dev-cycle` 誘導ブロックを追加しました。activate 時に管理マーカー内のみを冪等 upsert し、開発指示の基本スキルを同スキルにします。`anytimeAgent.claudeMdGuidance` で無効化できます。
- `anytime-dev-cycle` プリフライト（`preflight.cjs`）を追加しました。必須前提（git/develop・docs リポ・スキル完全性）と任意の委譲ランタイム（codex CLI・ollama プロファイル・agent-core）、事前調査（未完了プラン・git 概況）を検査します。マーカー `.anytime/dev-cycle-preflight.json` による初回必須実行とスキル更新時の再実行を持ち、`--check` で診断のみ実行できます。

### 変更

- 旧 `anytime-agent-rotation` と `anytime-delegation` スキルを `anytime-dev-cycle` へ統合しました。旧スキル名は同梱スキルの移行 alias で掃除されます。
- サブエージェントの用途別モデル表（haiku / sonnet / opus / fable）をグローバル `CLAUDE.md` から `anytime-dev-cycle` §3.1 へ移管しました。モデル・effort の階層化がスキルと一緒に配布されます。

### セキュリティ

- `agent-core` のトランスクリプト env 行伏字化に含まれる ReDoS を解消しました（CodeQL 指摘）。
- `agent-core` でユーザー入力をログのフォーマット文字列として渡さないようにしました。

## [1.3.0] - 2026-07-12

### 追加

- AGENT マッピングにアカウントごとの Claude Code 使用量（%）を表示するようにしました。消費率はローカルファイルに存在しないため `/api/oauth/usage` から取得します。未知の使用量枠種別は黙って捨てず warn ログに出します。
- Codex グループにも Claude グループと同様に Usage（%）と Today を表示するようにしました。
- 同梱スキルを 4 本追加しました（`anytime-delegation`: Codex CLI / ローカル ollama への委譲、`anytime-dev-cycle`、`anytime-impl-test-design`、`anytime-proposal`）。`.claude/skills/` へ自動配置されるため、グローバル環境がなくても利用できます。

### 変更

- `codex-delegation` と `anytime-ollama-delegation` を `anytime-delegation` へ統合しました。委譲先の選択・委譲契約 6 点・中断（abstain）の出口を 1 スキルで扱います。

### 修正

- `limits` を解釈できない時に使用量表示ごと消えてしまう問題を修正しました（フォールバック表示に切り替わります）。
- `rate_limits` を持たない Codex rollout ファイルで、スキャンのたびに tail を 1MB まで読み上げていた性能問題を修正しました。

### セキュリティ

- 使用量取得の外側 catch でもトークンをサニタイズし、失敗経路からログへ漏れないようにしました。

## [1.2.0] - 2026-07-12

### 追加

- AGENT マッピングをワークスペース単位で階層表示するようにしました。複数ワークスペースのセッションがフラットに並ばなくなり、hover のワークスペース名も見出しと同じ解決済みパスを表示します。
- ローカル ollama へのタスク委譲スキル `anytime-ollama-delegation` を同梱しました。PC の実効 VRAM とモデルの capability を実測し、実証テスト（スモークベンチ）の合否で委譲可否を判定します。モデルを入れ替えると判定が自動的に更新され、結果はレポートとして出力されます。

### 変更

- 同梱の `anytime-cross-review` スキルの参照を、改名後の指摘書式 `anytime-trail-review` へ更新しました。
- 同梱スキルの `.cjs` テストを jest のゲート対象に含めました（従来 `roots` が `src` のみだったため、`codex-review.test.cjs` は実行されていませんでした）。

## [1.1.1] - 2026-07-11

### 修正

- agent-status hook を hook 実行時の cwd からの walk-up 解決に変更（`settings.json` への絶対パス焼き込みを撤廃）し、複数ワークスペース同時起動時のステータス誤配信を修正。報告するブランチも cwd 基準（worktree 対応）にしました。

### 変更

- 同梱の `anytime-cross-review` スキルを、改名された `anytime-review` 指摘書式の参照へ更新。

## [1.1.0] - 2026-07-11

### 追加

- `anytime-cross-review` スキルを同梱し、`.claude/skills/` へ自動配置するようにしました。異なるエージェント（Claude / Codex）による相互レビューを目的とするスキルのため、配布元を Anytime Trail 拡張から本拡張へ移行しました。

## [1.0.1] - 2026-07-02

### 追加

- Agent 委任契約: 返却契約に abstention 出口（`taskStatus` / `abstainReason`、additive optional）を追加し、委任先サブエージェントがタスクを辞退できるようにした。`anytime-agent-rotation` スキルに対応するハンドリングを追加。

## [1.0.0] - 2026-06-27

### 変更

- Stop フックスクリプト `trail-token-budget.sh` を `token-budget.sh` にリネーム。setup 時に旧スクリプトと stale なフックエントリを掃除する。
- Agent マッピングツリーを、worktree/ブランチでグルーピングせずセッションをフラットに（最近使用順・新しい順で）並べるようにした。各セッションの hover（tooltip）に最後に利用したブランチ名と worktree 名を表示する。worktree ノードとその `Open Worktree` / `Copy Worktree Path` コマンドは削除した。
- Agent マッピングツリーのセッション経過時間を、1 時間以上は `Xh Ymin ago` 形式で表示するようにした（従来は分のみ。例 `135 min ago`）。
- Agent マッピングツリーのセッション行からコミット数（`committed(N)`）の表示を削除した。コミット数はセッションの hover（tooltip）と Today サマリ行には引き続き表示する。
- セッションのタイトル/最終ファイル名を Agent マッピングツリーの行から削除した。タイトルは hover（tooltip）に **タイトル** として表示し、最終ファイル名はツリーに表示しない。

### 追加

- セッション引き継ぎ: セッションツリーの **新セッションへ引き継ぎ** コマンドで、圧縮した文脈保持ステート（決定論的な recall 抽出）を agent-status ワーカーの `/handoff` エンドポイント経由で fresh な Claude Code セッションへ引き継ぐ。コンテキストが肥大したセッションには引き継ぎ推奨バッジを表示する。
- Agent マッピングツリーをソース別に **Claude Code** と **Codex** の見出しでグルーピング。現在のワークスペースの Codex（OpenAI CLI）セッションを Codex rollout ファイル（`~/.codex/sessions`）の読み取り専用スキャンで表示する（保持期間内かつ作業ディレクトリが現ワークスペースの worktree 配下のもののみ）。Codex はライフサイクルフックを持たないため **最終アクティビティ** と **コンテキストトークン**（⚠️ handoff ヒントバッジ）のみ利用可能で、編集ロック・コミット数・引き継ぎは Claude 限定。`anytimeAgent.showCodexSessions`（既定 on）で切替。**Today** サマリは Claude 限定として明記。
- 未使用セッションの定期削除: agent-status ワーカーが、最終アクティビティから保持期間を超えたセッションを起動時および 1 日ごとに DB から削除します。保持期間は `anytimeAgent.sessionRetentionDays`（既定 7 日）で設定可能です。

### 削除

- 「セッション編集履歴を表示」（セッションツリー右クリックの QuickPick とツールチップの **Edits:** 一覧）を削除。編集履歴は分かりづらいため撤去しました。内部の `session_edits` 記録は維持します（handoff の変更ファイルは transcript から独立して導出するため影響なし）。

## [0.3.3] - 2026-06-24

### 変更

- `anytimeAgent.claudeStatus.directory` 設定を削除。エージェントのステータスは agent-status データベースで管理するようになり、旧 `claude-code-status.json` ファイルパスは不要になりました。
- `session-guard.sh` の警告デデュープ state ファイル（`claude-session-guard.json`）を `.anytime/trail/state/` から `.anytime/agent/` 配下へ移動し、エージェント所有の state を agent ホーム配下へ集約。

## [0.3.2] - 2026-06-13

### 変更

- 拡張機能アイコンとアクティビティバーアイコンを camel ブランディングに変更。

## [0.3.1] - 2026-06-13

### 変更

- TypeScript 6.0.3 へアップグレード（モノレポ全体のビルドツールチェーン更新）。

## [0.3.0] - 2026-06-03

### 追加

- agent-status ワーカーを起動し、エージェントごとのコミット情報 (コミット数 / 最終コミット) を表示。
- Claude hooks とステータスウォッチャーを agent-status ワーカー経由に変更 (`vscode-common`)。

### Agent Core (agent-core)

- `node:sqlite` ベースの agent-status ストア・ワーカー・クライアントを追加。
- `committedCount` / `lastCommit` をエージェントマッピングに貫通。phantom な `last_commit` なしでコミットを seed。
- 部分更新の編集セマンティクスと delete エンドポイントを追加。

## [0.2.2] - 2026-05-24

### 変更

- `agent-core` が Ollama throttle governor / decorator を re-export するようになり、エージェント側からスロットル制御を利用可能に

## [0.2.1] - 2026-05-20

### セキュリティ

- `claudeHookSetup` の末尾スラッシュ正規表現を O(n) の `charCodeAt` スキャンに置き換え (CodeQL #818, `vscode-common`)

### Agent Core (agent-core / ollama-core)

- Ollama split-brain を解消: ヘルスチェックと実取込で共通の `resolveOllamaBaseUrl` ヘルパーを使用するよう統一 (優先順位: `OLLAMA_BASE_URL` env > 明示設定 > Dev Container 自動検出 > localhost)。`agent-core` から re-export 済み
- `OllamaChatProvider` / `OllamaEmbeddingProvider` の末尾スラッシュ処理で polynomial-redos を修正 — `/\/+$/` 正規表現を `stringUtils.stripTrailingSlashes` による O(n) の `charCodeAt` スキャンに置き換え (CodeQL #815/#816)

## [0.2.0] - 2026-05-17

### 追加

- Anytime Trail 拡張から AI ノートパネルを移行しました。
  `anytimeAgent.aiNote` view が Agent アクティビティバー先頭に表示され、
  7 個の `anytime-agent.openAiNote*` コマンドを提供します。\
  ノートはワークスペース直下 `.anytime/notes/` に保存され、テンプレ
  ート展開された `anytime-note` Claude Code スキルが
  `.claude/skills/anytime-note/SKILL.md` に配置されます（保存先パスは
  trail 拡張と同一で、既存ノートをそのまま引き継げます）。
- VSIX に MIT `LICENSE` ファイルを同梱。`package.json` では `"license": "MIT"` を宣言済みだったが、公開拡張機能本体にライセンス全文が含まれていなかったため追加

### 変更

- AI ノートに関するドキュメントリンクを本拡張に向け直し

## [0.1.0] - 2026-05-16

### 追加

- 初回リリース。Anytime エージェントの状態をアクティビティバーに表示する VS Code 拡張
- Activity Bar `Anytime Agent` パネル（2 ビュー構成）:
  - `anytimeAgent.mapping`: エージェント ↔ worktree / session マッピング（stale フィルタ切替対応）
  - `anytimeAgent.ollama`: ローカル Ollama ランタイムの状態と起動コマンド
- コマンド:
  - `anytime-agent.mapping.refresh`
  - `anytime-agent.mapping.cleanupStale`
  - `anytime-agent.mapping.toggleStale`
  - `anytime-agent.mapping.openWorktree`
  - `anytime-agent.mapping.copyWorktreePath`
  - `anytime-agent.mapping.showSessionEdits`
  - `anytime-agent.mapping.copySessionId`
  - `anytime-agent.mapping.deleteStatusFile`
  - `anytime-agent.startOllama`
- 設定:
  - `anytimeAgent.claudeStatus.directory` (既定 `.anytime/trail/agent-status`)
  - `anytimeAgent.budget.dailyLimitTokens`
  - `anytimeAgent.budget.sessionLimitTokens`
  - `anytimeAgent.budget.alertThresholdPct` (既定 80)
- エージェントマッピングを新パッケージ `@anytime-markdown/agent-core` に移動（`trail-core` から分離）
