# 変更履歴

"Anytime Trail" 拡張機能の主な変更をこのファイルに記録します。

形式は [Keep a Changelog](https://keepachangelog.com/) に基づいています。

## [Unreleased]

### 削除

- 実行時トレースの機能を削除しました。コマンド「Run with Trace」、テストと `package.json` のスクリプトに出ていた CodeLens、Trail Viewer の「トレース」タブ、トレースファイル保存時の通知がなくなります。保存済みのトレースファイル（`<TRAIL_HOME>/trace/*.json`）は消しません。
- C4 図の右クリックメニューから「シーケンス表示」を削除しました。移動先だった「トレース」タブがなくなったためです。

## [2.3.0] - 2026-12-26

### セキュリティ

- トレースと C4 のビューアから開くファイルを、ワークスペースフォルダと設計書のフォルダ（`docsPath`）の配下に限りました。配下のリンクが外を指している場合も開きません。
- 「Run with Trace」が、ファイル名や `package.json` のスクリプト名に含まれる記号をシェルに解釈させることがありました。コマンドを文字列で送るのをやめ、VS Code のタスクとして実行します。引用符・制御文字・`${` を含むパスでは実行しません。英数字と `_`・`:`・`.`・`-` 以外の文字を含むスクリプトには、「Run with Trace」を表示しません。

### 変更

- 同梱スキル `anytime-dev-retro`: 改善提案の起票先を、チケットから GitHub issue（ラベル `retro`）へ変えました。ラベル `agent` は付けないので、着手させるかどうかは人が決めます。
- 同梱スキル `anytime-dev-retro` の委譲率は、文書だけの見送り（除外 ID `E6`）を分母から外すようにしました。件数は `declinedDocOnly` に出します。
- 同梱スキル `anytime-dev-retro`: 実行結果（スナップショットと健全性レポート）を、`report/` でなくタスクのフォルダ（`records/tasks/TASK-<日付>-dev-retro/`）に出すようにしました。更新後の最初の実行では、前回との比較を出せません。

### 修正

- 「Run with Trace」が PowerShell とコマンドプロンプトで動かず、`[id]` などを含むパスでは別のテストを実行することがありました。出力は「Anytime Trace」ターミナルでなく、タスクのパネルに出ます。テストや `package.json` のスクリプトの行から呼ぶコマンドなので、コマンドパレットには表示しません。
- 複数のフォルダを開いているとき、「Run with Trace」が常に先頭のフォルダで実行されていました。対象のファイルがあるフォルダで実行します。
- 同じセーフポイントへの 2 回目以降のロールバックが失敗していました。復旧ブランチが先へ進んでいるか、別の worktree で使われているときは、別名のブランチを作ります。
- フォルダを開いていないウィンドウで、無関係な場所にデータベースを作るか、起動が途中で失敗していました。フォルダを開くよう案内します。
- VS Code を閉じた後に、応答しない trail-daemon のプロセスが残ることがありました。
- C4 の解析ができないとき（外部の daemon に接続中など）は、ビューアを開く前に理由を表示します。

### 削除

- 指標「タスク完了率（TCR）」を削除しました。入力だった `.tickets/` のチケットを使わなくなったためです。

## [2.2.0] - 2026-12-22

### 変更

- 同梱スキル `anytime-dev-retro`: 開発元の環境だけにある資料・スクリプト・パスへの参照を外し、どのプロジェクトでも使える記述にしました。チケットの `workspace` は、固定の名前でなく設定かフォルダ名から決めます。

### 削除

- Kill Switch のコマンド（`Anytime Trail: Kill Switch` / `Kill Switch 解除`）を削除しました。Anytime Agent 拡張の `Anytime Agent: Kill Switch` / `Kill Switch 解除` を使ってください。遮断するフックを入れるのは Agent 拡張なので、Trail 拡張だけの環境では、発動しても遮断されませんでした。
- Trail Viewer の緊急パネル（右下の Kill Switch の状態表示と、緊急イベント・セーフポイントの一覧）を削除しました。ロールバックは、これまでどおり `Anytime Trail: セーフポイントへロールバック` で行えます。
- 振り返り・セーフポイント・事後修正指示の自動記録を廃止しました。Claude Code フック `flight-review.sh`・`safe-point.sh`・`user-feedback.sh` は、次の起動時に `~/.claude/settings.json` と `~/.claude/scripts/` から外します。記録済みのデータは残り、これまでどおり閲覧できます。セーフポイントは `Anytime Trail: セーフポイントを記録` で手動で記録できます。
- Anytime Agent 拡張が検知したループや Kill Switch の操作を、Trail に取り込まなくなりました。
- 同梱スキル `anytime-dev-retro`: 振り返りの自動記録から集計していた指標（`flightRecord.reviews30d`・`staleDays`）を削除しました。
- トークン予算の通知を削除しました。設定 `anytimeTrail.budget.*` も削除しています。旧 Anytime Agent 拡張の設定 `anytimeAgent.budget.*` も読まなくなりました。Claude Code の Stop フック `token-budget.sh` は、次の起動時に `~/.claude/settings.json` と `~/.claude/scripts/` から外します。
- C4 図の右クリックメニューから「Agent Note に出力」を削除しました。作成済みのノートはそのまま残ります。
- 同梱スキル `anytime-trail-review` を削除しました。`.claude/skills/anytime-trail-review/` は有効化時に削除します。レビュー指摘への対処は、タスクの `log.md` に書いてください。書式は Anytime Agent 拡張の `anytime-dev-cycle` にあります。決まった書式で書かれたレビューの指摘は、これまでどおり取り込みます。
- **破壊的変更:** C4 図の手入力（要素・関係・グループの追加と編集）を削除しました。C4 図はコードの解析結果だけから作ります。**手入力したデータは、更新後の最初の起動時に `activity.db` から削除され、元に戻せません。** 必要な場合は、更新の前に `activity.db` を複製してください。
- 検証コマンドの実行記録（検証台帳）と、指示一覧の検証の表示を削除しました。記録済みのデータも、更新後の最初の起動時に `activity.db` から削除します。
- 記憶の検索履歴の記録と、エージェントの照会一覧を削除しました。蓄積済みの履歴も `caravan-book.db` から削除します。検索そのものは変わりません。
- 設計書（spec）の取り込みを削除しました。
- ビューアから、振り返りの手動訂正と drift の解決の操作を削除しました。代わりにタスクの `log.md` に書いてください。
- 同梱の MCP サーバーから、`list_groups`・`get_verification_status` と、記録用の `record_instruction`・`record_doctrine_judgment`・`record_human_decision`・`record_delegated_approval`・`resolve_underspecified_points`・`resolve_drift`・`link_review_to_commit` を削除しました。指示・判断・drift の解決・レビューへの対処は `log.md` に書いてください。代行の可否は `evaluate_doctrine_gate` で評価します（記録はしません）。

### 修正

- 判断ログ（`log.md`）で、見出しが `承認記録`・`レビュー記録` のブロックも取り込むようにしました。これまでは `判断ログ` の見出しだけを読み、ほかは読み飛ばしていました。
- レビュー文書に書いた `重大度` を取り込むようにしました。これまでは無視して本文の語から推定していたため、`error` や `warn` の指摘が `info` になることがありました。
- worktree で開いたときも、判断ログ（`log.md`）を本体リポジトリの置き場所から取り込むようにしました。`docsRoot` が相対パスか未設定のときに、worktree の中を見ていました。

### 追加

- 判断・指示・drift の解決・レビューへの対処を、タスクの `log.md` から取り込むようにしました。Anytime Agent 拡張 2.2.0 以降も入れていると、書き忘れたときに Claude Code の Stop フックが 1 回だけ知らせます。

## [2.1.1] - 2026-12-21

### 変更

- 同梱スキル `anytime-dev-retro`: Anytime Markdown がドキュメント検索を廃止したため、検索用データベースから集計していた指標（`docCore`）を削除しました。

### セキュリティ

- レビューや仕様の文書の frontmatter に書かれた JavaScript（`---js`）を、取り込み時に実行しないようにしました。
- データの変更や解析の開始を求めるリクエストが外部の Web ページから届いた場合に、拒否するようにしました。これまでは、ブラウザで開いている任意のページから、解析の開始や定期取込の一時停止ができました。
- 信頼していないワークスペースでは拡張が起動しないようにしました。これまでは制限モードでフォルダーを開いただけで、ファイルの書き込み・Git の実行・フォルダー内の設定に従ったサーバーの起動が行われていました。Anytime Trail を使うには、ワークスペースを信頼してください。
- Trail のサーバーを探す Claude Code のフックで、Git を絶対パスで起動するようにしました。これまでは `git` を名前で起動していたため、Windows ではカレントフォルダーの `git.exe` が実行されることがありました。

### 修正

- 日次トークン上限の判定が、当日のセッションを取り込む前後で変わらないようにしました。これまで取込前は、当日の入力と出力の合計ではなく、キャッシュを含む各セッションの文脈サイズを足していたため、警告の出る時点がずれることがありました。Codex のセッションは、これまでどおり取込後にだけ数えます。
- 設定 `anytimeTrail.analyzeAll.enabled` が、初回だけでなくウィンドウを再読み込みするたびに効くようにしました。これまでは `lep.json` を最初に作るときにしか使われず、後でオフにしても取込が止まらず、後でオンにしても動きませんでした。設定をオフのまま `lep.json` の `stage` だけで動かしていた場合は、設定をオンにするまで取込が止まります。そのときは、オンにするための通知を表示します。外部デーモンは、これまでどおり `stage` だけに従います。
- ビューアのポートが使用中でも、Trail のデーモンが停止しないようにしました。次のポートへ移るため、2 つ目の VS Code ウィンドウでも動きます。
- 不正な URL・壊れた JSON の本文・不正な WebSocket フレームを受け取っても、Trail のデーモンが停止しないようにしました。サーバーはエラーを返します。
- Trail のデーモンが予期せず停止したとき、連続 3 回まで自動で再起動するようにしました。停止が続く場合は、ウィンドウの再読み込みを促す通知を表示します。
- 起動時に `~/.claude/settings.json` を更新するとき、自分で追加したフックを消すことがある不具合を直しました。本拡張のフックと同じエントリに追加したものや、`my-safe-point.sh` のように名前が似たもの、本拡張のスクリプトに自分の処理をつなげたコマンドが対象です。つなげたコマンドは残したうえで本拡張のフックも登録するため、スクリプトが 2 回動くことがあります。
- 「セーフポイントへロールバック」の確認画面が「作業ツリーは変更されません」と表示しながら、実際にはブランチとファイルを切り替えていた誤りを直しました。動作は変えず、切り替わる範囲と、未コミットの変更が残ることを表示します。
- 複数のウィンドウを開いたとき、緊急停止・セーフポイント・デブリーフの記録が、別のウィンドウのデータベースに混ざることがある不具合を直しました。MCP サーバーも、対象のワークスペースを開いているサーバーへ接続します。
- 記録の送信中にウィンドウを閉じると、未送信のセーフポイント・デブリーフ・検知イベントが失われる不具合を直しました。
- 複数のウィンドウを開いたとき、Claude Code のフックが送るトークン消費の通知と事後修正指示の記録が、別のウィンドウに届くことがある不具合を直しました。git リポジトリを開いている場合、事後修正指示は Trail のサーバーが停止していても失われず、次の接続時に記録されます。
- 開いているフォルダーの中にある別の git リポジトリやサブモジュールで Claude Code を使うと、セーフポイント・デブリーフが記録されないことがある不具合を直しました。

### Trail Core (trail-activity / trail-db / trail-server)

- 1 回の応答のトークンと費用を、応答の行数分ではなく 1 回だけ数えるようにしました。
- 日次トークンの集計を、DB と未取込の JSONL で同じ定義にしました。

## [2.1.0] - 2026-12-19

### 追加

- 有効化時に、Trail 専用の Claude Code フック 4 本（`token-budget.sh`・`safe-point.sh`・`flight-review.sh`・`user-feedback.sh`）を `~/.claude/settings.json` へ登録するようにしました。Anytime Agent 拡張が無くても、トークン消費・セーフポイント・デブリーフを記録します。両方の拡張を入れていても、登録は 1 本ずつです。
- トークンバジェットの設定 `anytimeTrail.budget.dailyLimitTokens`・`sessionLimitTokens`・`alertThresholdPct` を追加しました。未設定の項目には、従来の `anytimeAgent.budget.*` の値を引き続き使います。

## [2.0.0] - 2026-12-19

### 削除

- ローカル LLM（ollama）に依存する機能を廃止した。対象は、会話の取り込み、仕様書の要約と主張の抽出、レビュー指摘のカテゴリ推論と再抽出、埋め込みとベクトル検索、ビューアの Chat タブ。
- 設計書・会話・コードの間の矛盾の検知を廃止した。`detect_drift` の種別 `spec_vs_code`・`conv_vs_code`・`conv_vs_spec`・`three_way`・`spec_clarification_recurring` は新しく記録されない。
- `lep.json` の `llm`・`throttle`・`memory.rag`・`memory.conversation` は使われなくなった。残っていても起動は止まらず、警告だけを出す。

### 追加

- 廃止した取り込みが残したデータを数え、`--apply` を付けたときだけ削除する `caravan purge-llm-generated` コマンドを足した。削除の前にバックアップを取る。`trail-server` の CLI にあり、拡張には同梱しない。

### 変更

- `search_caravan_book` はキーワード検索だけになった。言い換えには一致しない。
- レビュー指摘のカテゴリは、本文の `**カテゴリ:**` 行から読み取る。

### 修正

- 全文索引を作り直すと、識別子を分割した語が索引から抜けていた。

## [1.10.0] - 2026-12-02

### セキュリティ

- レビュー文書や設計書の frontmatter に書かれた JavaScript（`---js`）を、取り込み時に実行しなくなりました。
- 同梱の `ws` を 8.21.0 から 8.23.1 へ更新した（pong 応答の無制限な自動送信によるメモリ枯渇。GHSA-37g9-w4hg-h9qr）。

### Trail Core (trail-activity / trail-server / trail-viewer)

- MCP（mcp-trail）: レビュー・知識ベースの取得結果の各項目に信頼区分を付けた。取得系 8 ツールに共通の引数 `exclude_trust` を足し、信頼できない区分を除ける。`search_caravan_book` の `source_type` 引数は外した。
- MCP（mcp-trail）: 判定の記録に、ゲートへの入力・モデル・引用文書の版・人の理由と前提を残す列を足した。`get_acceptance_review` は検証結果と規範を集め、コミットやブランチも対象にできる。
- MCP（mcp-trail）: `resolve_drift` で、是正と意図的な逸脱を区別して記録できる（caravan-book.db の migration 039）。`get_code_dependencies` に簡易形式を足し、`get_cochange_partners` は起点ファイルを含む組だけで順位を付ける。
- MCP（mcp-trail）: 全 47 ツールに、読み取り専用・破壊的かなどの注釈を付けた。429 のときは再試行してよいかと待ち時間を返し、サーバーが起動していないときのエラーには代わりの経路を書く。
- MCP（mcp-trail）: `detect_drift`・`explain_drift`・`list_recurring_bugs`・`resolve_drift`・`link_review_to_commit` は、DB の失敗を空や `false` で返さず、エラーにする。一部だけ読めなかったときは `incomplete` で知らせる。`resolve_drift`・`link_review_to_commit`・`record_human_decision` は記録の ID を返す。
- MCP（mcp-trail）: `list_recurring_bugs` は絞り込みの条件が必須になり、`limit`（既定 20）で件数を切る。`get_review_history` の `package` は、指定しても絞り込まれていなかった。
- MCP（mcp-trail）: `link_review_to_commit` が、レビューとコミットを結ぶ edge を一度も作れていなかった。
- `list_caravan_communities` は読み取り専用になった。コミュニティの要約の付け替えは、知識グラフのレイアウト計算と要約の登録で行う。
- 更新後に知識グラフのレイアウトを一度 `force` で計算し直すと、古いコミュニティ名に付いたままの要約が付け替わる。

## [1.9.0] - 2026-11-30

### 修正

- 「KB スナップショットの復元」と起動時バックアップを、SQLite のオンラインバックアップ API 経由に替えた。デーモンや他のウィンドウが activity.db を開いたままでも、復元で DB が壊れない。4 GB ほどの DB では、復元中に拡張とデーモンの処理が数十秒止まることがある。
- caravan-book.db のバックアップを SQLite 経由で取るようにした。ファイルとして直接読むと、同じプロセスが持つ SQLite のロックが外れ、DB が壊れることがあった。
- caravan-book.db への書込が失敗し続けても気づけなかった。失敗を時刻付きで stderr へ出す（同じエラーの連続は 1 回にまとめる）。

### Trail Core (trail-activity / trail-server / trail-viewer)

- MCP（mcp-trail）: 主要な取得ツールの応答に、元データの時点と不完全性を示す `meta`（`asOf` / `incomplete`）を付けた。上限で打ち切った件数と、各項目の出典 `source` も返す。
- MCP（mcp-trail）: repo 名を推測して別の repo へ書き込まないようにした。書込系は `repoName` か `TRAIL_REPO_NAME` の明示を要求する。グラフ系ツールで `repoName` を省くと失敗していた不具合も直した。
- MCP（mcp-trail）: 読み取りの失敗を空の結果として返さず、エラーにするか `incomplete` で申告する。
- MCP（mcp-trail）: `get_review_history` の `review_id` に、レビューでなく指摘の ID が入っていた。
- コードグラフにテストファイルと、テストを起点にした依存辺を含めた。クラスタリング・重要度などの派生結果からはテストを除く。
- Windows 形式のパスで、ファイルが C4 の要素に対応付かなかった。

## [1.8.5] - 2026-10-25

### 変更

- 同梱スキル `anytime-dev-retro` と `anytime-reverse-codegraph` を手動起動専用（`disable-model-invocation: true`）にした。description が Claude Code の起動時文脈に載らなくなり、`/anytime-dev-retro` / `/anytime-reverse-codegraph` で呼び出したときだけ動く。

## [1.8.4] - 2026-10-25

### セキュリティ

- 同梱の `dompurify` を 3.4.17（`SAFE_FOR_TEMPLATES` のバイパス）、`zod` を 4.6.7（拡張本体は 3.25.76、`mcp-trail` / `trail-caravan-book` は 4.3.6 から）（制約付きの巨大コレクション検証でのメモリ枯渇）へ更新した。

## [1.8.3] - 2026-10-11

### セキュリティ

- 同梱の `@modelcontextprotocol/sdk` を 1.32.1 へ更新し、MCP サーバーが指定した認可サーバーへ OAuth クライアントが資格情報を送り得る問題に対処しました。

## [1.8.2] - 2026-10-03

### 修正

- Supabase 同期: `trail_releases` をページ単位で削除し、statement timeout で同期が止まらないようにした。
- Supabase 同期: リリースのコードグラフを毎回全量（約 1.8 GB）送り直して失敗していたのを、差分同期に改めた。
- Supabase 同期: `message` を持たないリモートエラーの要約で TypeError が出て再試行が止まる不具合を修正した。

### Trail Core (trail-db / trail-server / trail-caravan-book / mcp-trail)

- SonarCloud 指摘に対する内部リファクタリング（挙動の変更なし）。長い関数を分割し、super-linear なバックトラックを指摘された正規表現を一致結果を変えずに書き換えた。

## [1.8.1] - 2026-09-30

### Trail Core (trail-activity)

- Sonnet 5.5 のセッションコストを Sonnet 5 と同じ単価（$2 / $10 per MTok）で計算するようにした。

## [1.8.0] - 2026-09-29

### 追加

- 同梱スキル `anytime-dev-retro`（manifest 31 → 32）のコスト分析に、モデル × effort の選択の効果測定を追加した。モデル × effort 別の採用率（`delegation.effectiveness.byModelEffort`。abstain は分母外）、採用 1 件あたりの実測出力トークン（`cpat`。差し戻し試行の実測も分子に含むリトライ込み原価）、30 日窓のモデル別コストの尾（`tail.byModel`。(model, session) 単位の断片で、`topSessions` のセッション総額とは単位が異なる）、セッションコストの中央値 / p90 / 上位 10% 占有 / 最大（新規の純粋関数モジュール `costTail.cjs`）を出す。effort は委譲結果行の行末 `— effort=<level>` だけから拾い、理由文中の `effort=` は拾わない。SKILL.md に effort sweep の手順と昇格閾値を足した。既存の出力キーは変えていない。

### 変更

- 同梱スキル `anytime-trail-review`（manifest 8 → 9）: サブエージェントが CLAUDE.md もスキルも読まないとしていた記述を実測（CLAUDE.md と rules は継承し、スキル本文と会話文脈は継承しない）に合わせて直した。

### 修正

- 同梱スキル `anytime-dev-retro`（manifest 32 → 33）で、チケットを使わないワークスペースに誤警報が出ていたのを直した。スキル本文が `anytimeAgent.tickets.directory` の既定値を `/Shared/anytime-ticket` と記載していたが実装の既定値は空文字で、未設定のワークスペースでふりかえりを実行すると提案書を `unfiled` と記録し、起票経路の確保を次アクションの最優先に置いていた。チケット運用の判定を 1 箇所（§4.1）へ寄せ、worktree 実行時は本体ワークスペースのルートを起点に解決し、`anytime-loop-start` が未配備でも `tickets.directory` に値があればその値を使う。解決できない場合は起票と滞留点検をスキップし、確認先の起点パスを併記した「対象外」の 1 行だけを出す。その提案書には `ticketStatus: "not-used"` を付け、`unfiled` は起票を試みて失敗した場合に限る。

### Trail Core (trail-db / trail-server)

- Codex セッションを全ワークスペースから取り込むようにした。Codex の rollout だけが git ルートの前方一致で絞り込まれ、他ワークスペースで走ったセッションが Trail に残らなかった（同じマシンの Claude Code セッションは入っていた）。絞り込みを 2 つの取込経路（LEP の `JsonlIngester` と、refresh・analyze-all が使う legacy の `TrailDatabase`）の両方から外した。
- Codex セッションの repo 帰属を、rollout の `session_meta` に記録された `cwd` から決める。導出は Claude Code セッションと同じ規則（git ルートまで遡り、`.worktrees/<name>` を親へ畳む）を使う。ドライブレターや UNC 接頭辞を持つ Windows のパスは正規化する。`cwd` を読めない rollout には主リポジトリ名ではなく `codex-unknown` を割り当て、他プロジェクトの会話を自リポジトリのものとして数えない。該当件数はログに出す。
- 既存の Codex 行は、DB オープン時の in-app migration `backfillCodexRepoNameFromCwd_v3` が 1 回だけ振り直す。rollout ファイルを読めない行は書き換えずに保持する。`scripts/migrate-codex-repo-name.mts` は同じ是正を手動で適用する経路（`--dry-run`・書き込み前バックアップ・同じ冪等キー）。
- `session_meta` の読み取りを rollout の先頭 1MiB に制限し、短読みにも対応した。従来はファイル全体を読んでいた。

## [1.7.0] - 2026-09-28

### Trail Core (trail-activity / mcp-trail / trail-viewer)

- mcp-trail: 接地判断（`record_doctrine_judgment`）を Flight Record の指示へ結び付けた。`caravan_doctrine_judgments` に instruction_id / tool_name / action_scope を追加し（既存 DB は ALTER で純追加）、指示未宣言のセッションはカバレッジゲートが `instruction_unknown` で escalate する。`record_delegated_approval` は instruction_id の無い判断を拒否する。
- mcp-trail: 指示単位で接地判断を一覧する `list_instruction_judgments` を追加した。読み取り専用で開き、テーブル・列の不在は sourceErrors に載せて空で返す。
- mcp-trail: プラン指紋を記録・照合する `record_plan_snapshot` / `verify_plan_snapshot` を追加した。着手時にプランファイルの見出し節ごとの sha256 を `caravan_plan_snapshots` へ記録し、着手前の照合で人間が書き換えた節を changed / removed / added で返す。
- trail-viewer: 読込状態を data-state / aria-busy で同期し、読込表示に role=status を付けた。c4Viewer の非モーダル情報パネルは role=dialog から region へ、読込オーバーレイは status へ改めた。caravan 本文とセッションプロンプトの Markdown プレビューに信頼境界属性 `data-untrusted-content` を付与した。

## [1.6.0] - 2026-09-26

### 追加

- 同梱スキル `anytime-dev-retro` で MCP サーバーの利用消失（`mcpHealth`）を測るようにした。サーバーごとの直近 30 日 / 前 30 日の呼出数、編集ターンがあるのに呼出ゼロのサーバー、呼出が消えたサーバーを出す。あわせて Flight Record の最終記録時刻を出し、7 日超前ならレビュー系指標を測定不能として扱う。

### 修正

- stop-hook と緊急時の spool drain が、監視対象の git ルート全部（設定のワークスペースパス・ワークスペースフォルダ・`lep.json` の gitRoots を git common dir 単位で重複排除）を処理するようにした。これまではワークスペースパスが存在しないディレクトリを指すと drain が黙って 0 件を返し、フックの spool が未消化のまま Flight Record が欠落していた。解決できないパスは 1 回だけ警告する。

### Trail Core (trail-db)

- Supabase 同期で PostgREST の接続系エラー（`PGRST0xx`。例: PGRST002）を恒久エラー扱いせず再試行するようにし、洗い替えの全削除でエラーを無視して upsert へ進んでいたのを直した。

## [1.5.4] - 2026-09-23

### 変更

- 同梱スキル `anytime-dev-retro` の doctrine 抽出手順で、サブエージェントが CLAUDE.md を継承しないとしていた記述を実測に合わせて直した。

### Trail Core (trail-activity)

- LLM コストを世代別の単価で計算するようにした（Opus 5.5 / Fable 5.1 / Sonnet 5）。接尾辞付きのモデル ID でも世代別単価を選ぶ。

## [1.5.3] - 2026-09-13

### Trail Core (trail-activity / trail-server / trail-caravan-book / trail-db / mcp-trail / agent-core / code-analysis)

- 取込・解析経路から super-linear バックトラック（Sonar S8786）を除去した（debrief フェンス抽出、コミット本文と fix コミットの解析、レビュー指摘ヘルパー、対象パス正規化、識別子トークナイズ、Decision コメント走査、Docs API ハンドラ、設計書索引、git 出力の解析、メトリクス閾値ローダ）。
- ハンドオフの秘密情報伏字化で、区切り文字と後続空白を 1 つの任意グループへ畳み、`KEY=value` の値側を `\S` で固定した。伏字化する文字列の集合は変わらない。
- `minIso` / `maxIso` が初期値なしで `reduce` しないようにした。
- Python の import 解決で、ドット区切りのモジュールパス変換をグローバル正規表現の `replace` から `replaceAll` へ置き換えた。

## [1.5.2] - 2026-09-01

### Trail Core (trail-activity / trail-server / code-analysis)

- 非モノレポの C4 表示が 1 段ずれる問題を修正した。system（C1）を常時生成し、トップディレクトリを container（C2）・その配下を component（C3）として表示する。
- `tsconfig.json` がサブディレクトリにある TypeScript + Python 混在リポジトリの解析を修正した。TypeScript のグラフをリポジトリルート基準へ rebase して file 解析・コードグラフと突合できるようにし、これまで一切取り込まれていなかった Python のノード・エッジを合成する。Python の絶対 import はマーカールート（`pyproject.toml` / `setup.py` / `setup.cfg`）単位で解決するため、Python プロジェクトルートが複数並存するリポジトリでも絶対 import が全滅しない。

### 変更

- 拡張機能固有の変更はない。上記 Trail Core の修正を配布するためのリリース。

## [1.5.1] - 2026-08-25

### 修正

- MCP 登録コマンド: `.mcp.json` の登録を「無ければ書く」から鮮度検証つきの再登録（reconcile）へ変更。旧版が書いた古いエントリが更新されるようにした。
- MCP 登録コマンド: reconcile の更新を全置換から部分更新へ変更。既存エントリに利用者が足したフィールド（`cwd` 等）が消えないようにした。

### Trail Core (trail-activity / trail-server / trail-viewer)

- 変更なし。

## [1.5.0] - 2026-08-22

### 変更

- 同梱スキル: `anytime-dev-retro` のレポート検証手順の参照先を、markdown 拡張の `anytime-markdown-output` §10（出力後の検証）へ更新した（旧 `anytime-markdown-check` の統合に伴う）。**markdown 拡張と同一リリースで配ること** — markdown 拡張だけ先に出すと配置済みの `anytime-markdown-check` が削除され、本拡張の未更新スキルが存在しないスキル名を指す。
- 同梱スキル: `anytime-reverse-doctrine` を `anytime-dev-retro` の doctrine 抽出モードへ統合（どちらも実績・履歴から改善・規範を還流させるふりかえり系のため。手順は `references/reverse-doctrine.ja.md`・テンプレートは `templates/doctrine/` へ移設）。旧 dir は `oldNames` により activate 時に削除される。
- 同梱スキル: `anytime-reverse-spec` を markdown 拡張の同梱へ移管し、本拡張の同梱から外した（agent 拡張の `anytime-ux-archeologist` を外形リバースモードとして統合したのに伴う配布元変更。配置済みコピーは、markdown 拡張が同一ワークスペースに導入されていればその初回 activate で統合版 v6 に上書きされる。trail 拡張のみの環境では旧版が削除されずそのまま残る — 本拡張の `oldNames` へ掃除登録すると markdown 拡張が配置した統合版まで毎 activate で削除してしまうため、意図的に登録していない）。

### 修正

- 同梱スキル `anytime-dev-retro`: `grounding.cjs` が測定できなかった指標を理由なしに null / 空で返していたため、レポートが「委譲記録ゼロ」「取りこぼしゼロ」と読めてしまい、測れていないものへ誤った是正を打つ状態だった。null / 空へ倒す経路は必ず `errors` に理由を残すようにし、docsRoot の解決を `lep.json` 依存から外して `<cwd>/docs` へフォールバックし、plan ディレクトリを `plan` / `plans` の双方で探索する。

### Trail Core（trail-caravan-book / trail-server / trail-viewer）

- レビュー取込が chat model を必須としなくなった。書式パース・upsert・`addresses` リンクはすべて決定論だが、analyzer が chat と embedding をハード要件として宣言していたため、Ollama 不在のワークスペースでは scope ごと落ち、レビューが 1 件も記録されていなかった。LLM の用途を category 推論だけに限定し、推論できない分は `pending_llm`（migration 036）として保留して後続 run が埋め直す（`other` で確定させると誤った category が永久に固まるため）。

- パイプラインの skip が台帳に残るようになった。LLM の pre-flight skip は `caravan_pipeline_runs` へ 1 行も書いておらず、「まだ動いていない」と「動いて 0 件だった」を区別できなかった。migration 035 で `skipped` status を追加し、理由コードを `error_detail` の先頭へ固定する。

- 日次集計が `skipped` を `running` として表示していた。status を拡張したときに rank 畳み込みが追随していなかったため。rank を振り直し、サーバ集計と画面集計を同時に揃えた（片方だけ直すと `worstStatus` が食い違う）。

- 保留した category 推論の埋め直しが飢餓しなくなった。試行回数 → `recorded_at` 順で選び、3 回で母集合から外す（`category_refine_attempts`・migration 036）。従来は恒久的に失敗する先頭 100 件がその背後の指摘を永久にブロックしていた。

- レビューディレクトリ不在が `success` で通らなくなった。

## [1.4.1] - 2026-08-20

### 修正

- MCP（mcp-trail）: 配布した VSIX で DB 系ツールが全滅し、`Cannot read properties of undefined (reading 'indexOf')` を返していた。`webpack --mode production` は `copy-webpack-plugin` が emit した vendored CJS も minify するため、`bindings` が native バイナリの解決に使う副作用の無い `dummy.stack` 参照が落ちていた。copy pattern に `info: { minimized: true }` を付け、vendored ファイルを source と byte 一致で同梱するようにした。
- MCP（mcp-trail）: DB の open でバンドル済みの `.node` を `nativeBinding` で明示し、`bindings` の解決経路自体を通らないようにした。`trail-db` / `trail-caravan-book` / `database-core` と同じ手当て。
- MCP（mcp-trail）: `list_open_instructions` の caravan-book → activity フォールバックが、無関係な 2 件のエラーとして見えなくなった。両 DB は open 経路を共有するため、native binding の障害は共通原因として 1 度だけ返す。

### 追加

- MCP（mcp-trail）: 起動時セルフチェックを追加した。各 DB を 1 回 readonly で開き、1 つも開けなければ stderr へ明示的に警告する。DB 系ツールの全滅が、個々のツールの 1 行エラーではなく起動時に見えるようになった。

### Trail Core (trail-activity)

- 本リリースでの変更なし。拡張機能とバージョンを同期するための更新。

## [1.4.0] - 2026-08-20

### Removed

- MCP（mcp-trail）: C4 手動編集ツール（`add_element` / `update_element` / `remove_element` / `add_relationship` / `remove_relationship` / `add_group` / `update_group` / `remove_group` / `list_relationships`）・レビュー実行系（`run_review_agent` / `get_review_run_status` / `list_review_runs`）・`analyze_all` を削除。C4 モデルは `analyze_current_code` の自動生成、レビュー実行はエージェント側、セッション取込はデーモンのパイプラインが担う（公開ツールは 44 本）。

### 変更

- 同梱スキル `anytime-dev-retro`: 計器の誤警報を止め、滞留と委譲量を測れるようにした。走査が完了しなかった場合の `semanticWired` は false ではなく null を返す。
- Marketplace アイコンを web-app の `icon.svg` のデザインへ統一した。

### Trail Core (trail-activity)

- 本リリースでの変更なし。拡張機能とバージョンを同期するための更新。

## [1.3.0] - 2026-08-19

### Trail Core (trail-db / trail-server / trail-caravan-book)

- Task 呼び出しと子エージェントの transcript を `source_tool_use_id` で結ぶようにした。どの委譲がどの子セッションに対応するかを追跡できる。
- 参照先を失った行（外部キー違反 163 件）を修復する保守処理を追加した。
- LLM の可用性を run ごとに測り直すようにした。一度の失敗が以降の run へ持ち越されない。
- マージ前レビュー指摘（error 1 / warn 8）を対処した。

## [1.2.0] - 2026-08-17

### 追加

- 同梱スキル: `anytime-dev-retro` に評価ケース層と失敗 2 分類ルーティング、ゲート理由分布の観測を追加した。`anytime-analysis` に因果分解の規律を追加し、`anytime-reverse-spec` の記述を修正した。

### 変更

- `lep.json` の `memory.workspaceScope` を拡張から caravan-book の取込へ渡すようにした。知識グラフへの取込対象を自ワークスペースへ限定できる。

### Trail Core (trail-activity / trail-server / trail-caravan-book / mcp-trail)

- caravan-book の取込対象を自ワークスペースへ限定できるようにし、他ワークスペース由来の取込済み memory を除去する purge を追加した。
- contentless FTS インデックスの再構築ユーティリティを追加した。
- 未確定論点への回答を論点ごとに記録する `resolve_underspecified_points`（DCT-19）を追加した。指示不足で escalate した判断を再記録して代行へ戻せる。
- 申告の部分削除によるカバレッジゲート迂回を塞いだ。過去の申告との和集合へ矯正する。
- `get_doctrine_agreement` の読み取り縮退を `sourceErrors` で可視化した。部分的な数値を黙って返さない。

### 修正

- 取込パイプラインが行削除の前に `ON DELETE` 無しの FK 参照を外すようにした。削除が外部キー違反で落ちなくなった。

## [1.1.0] - 2026-08-11

### 追加

- 知識グラフ画面に検索と ego 表示を追加した。識別子や概念を入力すると、該当ノードを近傍ごと中心に表示する。
- エージェントの照会（`search_caravan_book`）の結果を知識グラフ上でハイライト・選択表示するようにした。エージェントが何を読んだかが画面で分かる。
- コミュニティ要約を段階的に付与し、検索結果とクラスタ表示へ統合した。
- 実行記録の 3 タブ（Bug Fixed / Review / Drift）へワークスペース列を追加し、知識グラフのカード表示で縦の枚数を選べるようにした。

### 変更

- トップレベルタブの順序を アクティビティ / 実行記録 / C4モデル / 知識グラフ / パイプライン / トレース / 関数ツリー / Chat へ変更した。

### Trail Core (trail-activity / trail-server / trail-viewer / trail-caravan-book / mcp-trail)

- 因果カード取得 `get_bug_causality` と計画コンテキストパック `get_plan_context` を追加した。`search_caravan_book` に段階開示・エッジ集約・abstain を加えた。
- レビュー指摘の対処率を分母別に集計し、抽出経路を指摘へ刻印（`extracted_by`）するようにした。裸のファイル名は一意なパスへ解決して補完し、対処コミットと突き合わせられるようにした。
- コード由来の辺を `calls` / `extends` の述語へ分離し、検索評価ハーネス（golden task・1k トークンあたりの回収事実数）を追加した。

### 修正

- 消滅したファイルを指す drift を自動解決するようにした。再検出が人手の解決を無言で取り消すこともなくなり、再発として記録される。
- `search_caravan_book` が壊れた経路で応答していた問題を修理し、本来のハイブリッド検索へ切り替えた。
- git の引数順の誤りで反転していた SZZ 推定と、書込先テーブルを取り違えていた read-only attach ガードを修正した。
- 会話取込で無名・低情報のエンティティが生成されないようにした。

## [1.0.0] - 2026-08-09

### 追加

- 知識グラフを 100,000 ノード規模へ対応させた。レイアウト座標をサーバ側で事前計算し、全件ではなく視野単位で配信する。事前計算は解析デーモンの定期実行から起動する。

### 変更

- タブ表示名を変更した（Flight Record → CaravanBook / 実行記録、Trail Pipeline → パイプライン、C4 Model → C4モデル）。
- `memory` 用語を `caravan` / `caravan-book` へ一掃リネームし、3 つのデータベースのテーブルへ `activity_` / `caravan_` / `catalog_` の接頭辞を付けた。既存 DB は所有者（拡張・デーモン）が初めて開いた時点で移行される。

### 修正

- 知識グラフでハブノードが孤立点として描かれる問題を解消した（ノード選定をエッジ誘導化し、`File` → `Function` の `defines` 辺を出力する）。
- 配信対象の視野外を指すゴースト端点を除外した。
- 視野がデータの無い場所へ移っても図を消さないようにした。

### Trail Core (trail-activity / trail-server / trail-viewer / mcp-trail)

- 視野単位の知識グラフ配信 API を追加し、索引駆動クエリ（リンク取得は結合順を固定した CROSS JOIN）へ切り替えた。
- サーバ側でレイアウトを事前計算し、座標へ `source: 'server'` を付与する。
- 座標が未計算・書き替え中の窓で配信が壊れないようにした。

## [0.44.0] - 2026-08-08

### 追加

- Flight Record に「知識グラフ」タブを追加した。memory-core の知識グラフを共起ネットワークで表示する。

### 変更

- データベースファイル名を `activity.db`（活動）・`caravan-book.db`（記憶）へ改名した。既存の `trail.db` / `memory-core.db` は拡張が初めて開いた時点で自動的にリネームされる。

### 修正

- `running` のまま固まった `daemon_session` を watchdog が回収するようにした。DB 差し替え後に解析パイプラインが恒久的に skip し続ける状態が解消される。

### Trail Core (trail-core / trail-server / trail-viewer / mcp-trail)

- ADR の脅威分類・検知プロンプト・スキーマを trail-core / mcp-trail へ移植した。
- リリース単位の解析を廃止し、残っていた重複インデックスと生 NUL バイトを回収した。
- 新タブの土台となる memory-core 知識グラフを trail-server が配信するようにした。

## [0.43.1] - 2026-08-08

### 修正

- Flight Record が「運航記録を取得できません（Trail サーバー停止の可能性）」としか表示されなくなる不具合を修正しました。0.43.0 で Flight Record の保存先を memory-core.db へ移した際、その接続だけがネイティブモジュールのパスを明示せずに開いており、バンドル済みの拡張では初期化に必ず失敗していました。サーバーは稼働しており、Flight Record 系の API だけが応答できない状態でした。運航記録の記録側（セッション終了時の取り込み）も同じ理由で失敗しており、0.43.0 の稼働中に終了したセッションは記録されていません。

### Trail Core (trail-core / trail-server / trail-viewer)

- SQLite 接続を開く経路を 1 箇所へ集約し、バンドル済みネイティブモジュールのパス解決を各クラスへ書き写さない構造に変えました。配置漏れを検知したときは警告を残します。

## [0.43.0] - 2026-08-08

### 追加

- Flight Record タブを新設しました。記録の単位をセッションから「指示」へ変え、1 つの依頼に複数セッションがぶら下がる実態をそのまま 1 行で追えるようにしました。指示ごとにレビュー指摘・Bug Fixed・Drift・検証の実施状況を並べて確認できます。

### 変更

- 同梱スキル `anytime-dev-retro` を v19 へ更新しました（Flight Record メトリクス、衛生行動の 3 期間平均、ドクトリンの指示不足を切り分ける採掘クエリ、token-budget の観測値を追加）。
- 同梱スキル `anytime-trail-review` を v5 へ更新しました。
- Memory タブを Trail Pipeline へ改称し、Drift サブタブを Flight Record 側へ移しました。タブ名が中身（取込パイプラインの状態）と合っていませんでした。

### 削除

- Logs タブを削除しました。拡張ログ専用の DB（`extension-logs.db`）を廃し、ログは実行台帳（`pipeline_run_logs`）へ集約したため、単独の閲覧画面は読み手のいない経路になっていました。
- ドキュメント検索 DB（doc-core）の ingest 配線を拡張から外しました。

### Trail Core (trail-core / trail-server / trail-viewer / memory-core / trail-db / mcp-trail)

- Flight Review を指示単位の Flight Record へ再設計し、関連 3 テーブルを `trail.db` から `memory-core.db` へ移設しました。
- ドクトリン判断を D2（低重大度・高可逆な What 承認の代行）へ昇格し、代行の記録と抜き取り監査の経路を追加しました。あわせて未確定論点の事前申告（DCT-14）で、較正の失敗と指示不足を別々に数えられるようにしました。
- ODD ポリシーレジストリと承認ルールエンジンを追加し、「常時人へ聞く操作」の判定を散文の遵守からカバレッジゲートへ移しました。
- PR レビューを `memory_reviews` へ統合し、レビュー記録にワークスペースと対象リポジトリを持たせて照合できるようにしました。Review 一覧には重大度・カテゴリ・状態のフィルタを追加し、対処状態を 3 値化して「未対処」の誤読を断ちました。
- 会話からの LLM 抽出で、取込対象を人間の入力に絞り、捏造・index 衝突・刻印漏れを塞いで失敗率を下げました。
- `pipeline_runs` を LEP 全 Wave の実行台帳へ一般化し、Runs 画面に Wave フィルタと失敗理由への導線、run 単位のログ参照 API を追加しました。
- 検証実施台帳を `trail.db` へ移し、Flight Record の指示タブに実施状況を表示するようにしました。
- 生の `<select>` を共通部品（ui-core Select）へ移行しました。ネイティブの popup が OS 既定配色になり、ダークテーマで判読できなくなっていました。

## [0.42.0] - 2026-08-04

### 追加

- 整合性ツリーと診断で、判定不能（unknown）を stale と別枠で表示するようにしました。

### 修正

- 整合性判定のカバレッジ基準を取込の実行時刻に改め、設計書リポジトリのコミットが未取込のケースを stale と誤判定しないようにしました。

### Trail Core (trail-core / trail-server / trail-viewer)

- コードグラフタブに Time Scrubber と Auto Playback を追加し、コミット粒度で State Replay を再生できるようにしました。
- コミット時点のコードグラフを保持するテーブルと生成 API を追加し、release タグからの遡及生成にも対応しました。
- コードグラフタブに前版との差分表示と、最終編集者・編集頻度による着色（`GET /api/author-heatmap`）を追加しました。
- git を PATH 探索でなく絶対パスで起動するよう全経路を移行し、退行を防ぐ CI ゲートを追加しました（SonarCloud S4036）。

## [0.41.0] - 2026-08-03

### 追加

- コード・git 履歴・設計文書・レビュー記録から暗黙知を明文化する `anytime-reverse-doctrine` スキルを同梱した。

### 修正

- Trail ビューを開かない限り拡張が activate せず、Stop フック記録のスプール drain と TrailDataServer がどちらも起動しない問題を修正した。`activationEvents` に `onStartupFinished` を追加し、記録の取込を UI 操作から切り離した。スプール方式が解消したのは記録の全損であって取込の遅延ではなく、遅延はこの activate 条件が原因だった。
- Stop フック記録をデーモンへの直接 POST（失敗の握り潰し付き）から、`<git-common-dir>/anytime/stop-hook-spool.jsonl` へ追記して拡張が drain するスプール方式へ移行した。従来はデーモン停止中の記録が痕跡なく全損していた。
- 委任プロンプトのルール参照を、解決できない `{repoRoot}/SKILL.md` からインライン転記へ変更した。

### 変更

- 拡張マニフェストに `homepage` を追加し、Marketplace のページからプロジェクトサイトへ辿れるようにした。

### Trail Core (trail-core / trail-server / trail-viewer / trail-db / memory-core / mcp-trail)

- ドクトリン接地判断の記録・照会ツール 3 点（D1）と、承認状態（canon / draft）の解決・集計を追加
- ドクトリンカバレッジゲート（DCT-10〜12）を shadow mode で追加し、受け入れ確認インターフェース（DCT-13）を追加
- 境界ドリフトの判定・記録（`boundary_drift_warnings`）と `list_boundary_drift` による照会を追加
- mcp-trail のワークスペースルート解決を一元化し、全ツールへ注入して fail-closed 化
- memory-core.db の解決を呼び出し側の責務にし、cwd 基準の暗黙フォールバックを廃止
- `safe_points` の INSERT を内容キーで冪等化
- trail-server の `handleHttp` をルートテーブル化し、解析方式を判別子にして HTTP 経路の縮退を型で封じた
- `TrailDatabase` の認知的複雑度（S3776）超過を 15 件から 0 件へ
- Python 解析で `node_modules` を常に除外（依存パッケージ同梱の `.py` による汚染を停止）

## [0.40.1] - 2026-08-01

### 変更

- 同梱スキルを更新: `anytime-dev-retro` にレトロ提案 3 件を取り込み、`anytime-proposal` を `anytime-analysis` へ改名した。

### Trail Core (trail-core / trail-server / trail-viewer)

- trail-viewer のミニマップ定数を graph-core と共有
- jest の兄弟ソースマップを `exports` から導出（テスト基盤のみ）

## [0.40.0] - 2026-07-30

### 追加

- Trail の MCP サーバーをワークスペースの `.mcp.json` へ自動登録するようにした。登録ロジックは `@anytime-markdown/vscode-common` の共通実装を使う。

### 修正

- `ts-loader` の `configFile` を絶対パスで固定し、親方向探索がルートの `tsconfig` を掴むことによる間欠的なビルド失敗を解消した。

### Trail Core (trail-server / mcp-trail / doc-core / memory-core)

- `mcp-trail` の `search_docs` semantic に `granularity: doc/section` を追加
- `doc-core` に節単位埋め込みを追加し、doc 埋め込み入力へ見出しアウトラインを混ぜ込む。節の選定を葉節限定から固有本文の disjoint 分割へ変更
- `trail-server` の docCoreRunner へ節埋め込みの backfill を配線
- 空 body へ遷移した doc の節埋め込み残留を洗い替えで削除。節の意味検索を格納モデルの行に絞り、新旧混在による無言の劣化を防止

## [0.39.0] - 2026-07-22

### 追加

- 同梱スキル: `anytime-dev-retro` に料金表の追従漏れを検知する 2 層トリガを追加しました。機械層（`grounding.token-budget.cjs` が `session_costs` から料金表未登録モデルを検知しレポートへ可視化）と、人手層（`weekly-research` の Claude/Anthropic 調査項目に料金改定有無の確認を追加）です。
- 同梱スキル: `anytime-dev-retro` のコスト分析観点に、呼び出し回数を優先するヒューリスティックを追加しました（`message_count` が高く `peak_context_tokens` が横ばいのセッションは、1 呼び出しあたりの削減よりも往復回数の削減を優先すべきという指針）。

### 修正

- `anytime-dev-retro` の manifest 版数を 15 へ bump しました。並行する 2 セッションが独立に 13→14 へ異なる内容で bump しており、マージ結果が再配備されない状態を解消しました。

### Trail Core (trail-core / trail-db / trail-server / trail-viewer)

- trail-core: ワークスペース名正規化ヘルパー `normalizeWorkspaceName` を追加し、モデル料金表を世代別解決化しました（fable 追加・opus/haiku の価格是正・未知モデルの WARN 可視化・synthetic 行の集計除外）。
- trail-db: Codex メッセージの uuid 衝突により大半の Codex セッションで messages が消えていた問題（および付随する `message_tool_calls` 削除漏れ・両経路の seq 不一致の是正）を修正しました。combined 集計にワークスペースフィルタと `workspaces` 一覧を追加しました（`trail-server` の `/api/trail/combined` クエリパラメータ追加を含む）。ワークスペース選択肢に非ワークスペース名（コミット先 repo・サブディレクトリ起動由来の平坦化名）が混入する問題を、期間内に活動があった repo への絞り込みと git ルート解決で修正しました（探索打ち切りの誤帰属修正・コミット絞り込み基準の統一を含む追加是正 2 件を含みます）。
- trail-viewer: 分析タブのトークンチャートに LOC モードを追加し、分析グラフにワークスペース切替を追加してリポジトリ別チャートを廃止しました。エージェント系列のブランド色喪失と、欠損率表示の誤断言を修正しました。

## [0.38.0] - 2026-07-19

### 追加

- 同梱スキル: レビュー書式に観点行を追加し、retro が観点昇格候補を検知するようにしました（P1/P2）。観点昇格の出口を定型化し、条文の効果測定を追加しました（P3/P4）。

### 変更

- `anytime-token-budget` を `anytime-dev-retro` へ統合し、チケット起票を追加しました。

### 修正

- `anytime-dev-retro` の manifest 版数を 13 へ bump し、更新済みスキルが再インストールされるようにしました。

### Trail Core (trail-core / trail-server / trail-viewer / memory-core)

- 受入台帳（`acceptance_records`）と見逃し率の集計・API を追加しました。
- Phase 6 S5: C4 Component Rollup の共有化・Bus Factor Score・Drift History Graph・Newly Active Code Detection を追加しました。
- レビュー指摘に観点キー `checklist_ref` を追加しました（memory-core）。
- 分析パネルの期間を日数入力＋1day/1week トグルへ変更し、データ 0 件でも円グラフを一定サイズで描画するようにしました。

### 変更

- 同梱スキル `anytime-token-budget` を `anytime-dev-retro` に統合しました。コストのセッション粒度分析（Opus 占有率・cache_read 二乗膨張・「高コスト×compact 未使用」のセッション衛生・週次トレンド）は dev-retro のコスト詳細として提供します。ふりかえりが改善提案へ昇格したシグナルは、提案書に加えてチケットを自動起票するようになりました（manifest bump で配布に反映。旧 `anytime-token-budget` の配置済みコピーは `oldNames` で掃除されます）。リアルタイムのトークン予算監視（Stop フック `token-budget.sh` → タブバー表示）は別機構のため変更ありません。

## [0.37.0] - 2026-07-17

### 追加

- Phase 6 Flight Review UI: ビューアに機体レビューの一覧・詳細表示、手動訂正、CSV エクスポートを追加しました。
- Rationale Audit UI: 監査ステータスと rationale 参照ビューを追加しました。

### Trail Core (trail-core / trail-server / trail-viewer)

- Flight Review 基盤: `flight_reviews` スキーマ、transcript をサーバー側で機械集計する Stop フックデブリーフ、User Feedback Logging（事後の「やり直し」検知）。
- チケット: 担当・ワークスペースを選択式フィールド化し、工数を分単位で記録、`labels` / `progress` を廃止（`assignee` を enum として厳密検証）。
- trail-server / trail-viewer / trail-core をまたぐ cross-review 修正（editing ラッチ・store 閉じ込め・serverUrl 追従・CSV 式注入・415 ガード・CHECK 制約の fail-open）。

## [0.36.0] - 2026-07-17

### 追加

- Phase 5 緊急プロトコル: Kill Switch・セーフポイント・非破壊ロールバックのコマンド、ビューアのフローティング Kill Switch ボタンと EmergencyPanel、緊急状態の取得・発動・解除・ロールバックの HTTP API を追加しました。
- ナレッジベース永続性: グラフ系破壊的書込の Pre-write Snapshot と Shrink Audit、縮小警告通知と復元コマンドを追加しました。
- サーバー不達時にエージェントフックが書き出す emergency spool の定期 drain を追加しました。
- 品質メトリクス: ビューアに MTTR / TCR カードを追加しました。
- ノード右クリックメニューに「Agent Note に出力」を追加しました（新設の WS コマンド / IPC イベント経由で Anytime Agent 拡張へ委譲）。

### 修正

- Kill Switch: 理由入力のキャンセルが記録なしの無言中断になるのを是正しました（FR-S5-5 / FR-S5-6）。
- `trail.db` が 2 GiB を超えると拡張が起動不能になる崖を除去しました（バックアップ・保存経路でファイル全体をメモリへ読み込まない）。
- trail-server / trail-viewer / trail-db にわたる相互レビュー指摘を是正しました。

### セキュリティ

- ローカル trail サーバーの永続書込 POST 全エンドポイントへ CSRF Content-Type ガードを拡張しました。

## [0.35.0] - 2026-07-16

### 変更

- 同梱スキル `anytime-dev-health` を `anytime-dev-retro` に改名し、ふりかえり（retrospective）に特化させた。環境・セットアップ監査は `anytime-dev-audit` として分離し、Anytime Agent 拡張側の同梱へ移管した。
- `anytime-dev-retro` にインシデントモード（事故の要件化）、プロンプト実測フィードバックループ（スキル発火の 2 窓比較・委任成績集計）、モデル別挙動プロファイルと委任記録のモデルタグ、メタ機構の健全性点検とメタ還流昇格（改訂が繰り返し効かない対象は還流機構側の改訂を提案）を追加した。
- 同梱スキル `anytime-token-budget` の本文を更新（manifest バンプで配布に反映）。
- スキルスクリプトの `.test.cjs` テストをパッケージの jest 実行に配線した（従来は未配線だった）。

### 修正

- 委任成績集計が日本語直後の採用/差し戻しマーカーを取りこぼしていた（JS の `\b` が日本語直後で不成立）。またモデル統計が短縮別名とフル ID にキー分裂しないようにした。

## [0.34.0] - 2026-07-14

### 追加

- 設計書追随チェックを追加しました。コードを変更したのに、それを記述している設計書に触れずにコミットされた箇所を検知し、Trail サイドバーの新しい「設計書追随」パネルに違反を表示します。コマンドで Problems パネルへ診断として送ることもできます（1 つの C4 要素が多数の設計書から記述されうるため、診断はファイル × 要素で束ねます）。
- チェックを `TrailDataServer` 経由の MCP ツール `check_alignment` として公開しました。エージェントから直接問い合わせできます。
- 同梱スキル `anytime-dev-health` にセットアップ監査モード（`references/setup-audit.md`）を追加しました。フックの配線・設定・同梱スキルの完全性など Claude Code 環境を診断します。

### 修正

- Trail 各ビューの日時をローカルタイムゾーンで表示するようにしました。WSL の Extension Host は `TZ=UTC` で動くため、`Date` のローカル getter が UTC 値を返していました。
- 同梱スキルの更新がユーザーへ届くようにしました。配置を `skills/manifest.json` の版数（記録先 `.claude/skills/.anytime-trail-skills.json`）でゲートし、`SKILL.md` を変更しても既存ワークスペースで preserve され続ける問題を解消しました。`anytime-reverse-codegraph` も他の同梱スキルと同じ配置経路に統一しました。

### 削除

- `vscode-common` から `installBundledSkills` を削除しました。`anytime-reverse-codegraph` の `SKILL.md` だけを配置し、差分があれば preserve し続ける旧経路（本リリースで直した恒久 stale の原因）だったためです。同スキルは他と同じ版数ゲート経路へ統一しました。

### Trail Core (trail-core / trail-db / trail-server / mcp-trail)

- 現在の作業ツリーにスコープした `CheckArchitecturalAlignment` ユースケースを追加し、ワークスペース C4 要素プロバイダと `SpecDocIndex` / `FileChangeResolver` による実データ配線を行いました。
- コミットのパスを git のクォート表記から復号してから比較するようにしました。非 ASCII パスが永久に不一致になる問題を解消します。
- `AlignmentApiHandler` を追加し、`TrailDataServer` 経由でチェックを提供します。

## [0.33.2] - 2026-07-13

### Trail Core (trail-core / trail-db)

- Supabase 同期の FK 違反を修正しました（参照整合ゲート・一過性 HTTP 失敗のリトライ・チャンク単位のエラー隔離）。

## [0.33.1] - 2026-07-12

### 変更

- 同梱スキル `anytime-review` を `anytime-trail-review` へ改名しました（trail の memory-core ingest 契約であることを名前で示すため）。旧 `.claude/skills/anytime-review/` は拡張の activate 時に自動削除されます。

## [0.33.0] - 2026-07-11

### 追加

- `anytime-review` スキル（memory-core ingest 対応のコードレビュー指摘書式。`review-finding-format` から改名）を同梱し、`.claude/skills/` へ自動配置するようにしました。

### Trail Core (memory-core)

- レビュー ingest のスキル参照を改名（`review-finding-format` → `anytime-review`）に追随。

## [0.32.2] - 2026-07-11

### 変更

- 同梱の anytime-dev-health スキルを更新: コストシグナルを直近30日ローリングウィンドウ化し、累積指標による偽陽性を是正。

## [0.32.1] - 2026-07-11

### 変更

- `anytime-cross-review` スキルの同梱を終了しました。配布元は Anytime Agent 拡張へ移行しています。既にワークスペースへ配置済みの `.claude/skills/anytime-cross-review/` は削除されませんが、以後の更新を受け取るには Anytime Agent 拡張をインストールしてください。

## [0.32.0] - 2026-07-09

### 追加

- `get_verification_status` MCP ツール: 検証台帳 (`verification.db`) を読み取り、どの検証コマンドが実行されたかを返す。保護領域パスガードと `busy_timeout` 付き。

### Trail Core (trail-core / trail-server / trail-viewer / agent-core)

- `agent-core`: worker エントリで `argv` 由来の `workspaceRoot` を検証し、`chmod` 失敗を警告する。
- `trail-viewer`: `flatMap` への単項コールバック直渡しを明示ラップへ変更 (CodeQL js/superfluous-trailing-arguments)。
- `trail-server`: 非 Promise への不要な `await` を除去 (Sonar S4123)。

## [0.31.2] - 2026-07-02

### Trail Core (trail-viewer)

- 脱React パリティ再監査: C4・シェル/パネル・logs/messages/memory・analytics ツールチップ・C4 ツールバー（i18n/a11y）・C4 canvas の動的 aria-label・codeGraph/evaluation/sessionList パネルの挙動/見た目回帰を復元、ローディング/空状態の表現を復元、指標カードの `?` ヘルプを円囲みアイコン化、可視ラベル・aria・variant を復元（Alert フォールバック色・Spinner aria）。

## [0.31.1] - 2026-06-30

### セキュリティ

- 同梱依存をセキュリティ更新: `ws` 8.20.1 → 8.21.0、`dompurify` 3.4.0 → 3.4.11。

### 変更

- 同梱の `anytime-dev-health` スキル: 意図的簡略化マーカー（`// SHORTCUT: … ceiling … upgrade`）の走査・台帳化を追加。

## [0.31.0] - 2026-06-27

### 変更

- ドキュメント: Stop フックスクリプトを `token-budget.sh` に変更（旧 `trail-token-budget.sh`）。当該フックは Anytime Agent 拡張が登録します。

### Trail Core (trail-viewer)

- C4: `classifyLayer` 配線による層注釈・可視化、Scatter / Code Graph ポップアップの vanilla 配線完成、要素ツリーの種別バッジを SVG アイコン化、C4 左パネルのコントロールを高さ上限付き 1 列へ集約（Ghost Edges / Hotspot / オーバーレイ凡例 / defectRisk・TC の重なり解消）、選択要素 詳細パネルの欠落セクション復元とフォント拡大、C4 層コンテナ自動シード（Phase 4）の撤去。

## [0.30.1] - 2026-06-24

### Trail Core (trail-viewer / memory-core)

- `trail-viewer`: resizable ポップアップの全画面化／リサイズ回帰を修正、combined チャートの ↗ ポップアップトリガを復元、ポップアップ右上アイコンの色をテーマ色に一致。
- `memory-core`: failed-items retry が `conversation_incremental` scope も拾うよう一般化、`spec_incremental` の partial 警告を解消（`reference` 型追加＋`related:` 専用 frontmatter のソフトスキップ）。

## [0.30.0] - 2026-06-23

### 追加

- `anytime-dev-health`・`anytime-cross-review`・`anytime-token-budget` スキルを同梱し、activate 時に `<workspace>/.claude/skills/` へ自動配置（`installStaticSkillDir` による version 差分上書き）。

### Trail Core (memory-core / doc-core / trail-server)

- `memory-core`: review ingest で `reviewer` / `severity_overall` を記録し、`linkAddresses` のコミット窓を `reviewed_at` アンカーに変更して review→対処ループの紐付けを解消（RC1）。
- `memory-core`: review session パーサが本文 2048 字切り詰めで後半 finding を脱落させ、明示 `重大度:` マーカーを無視していた問題を修正（全文パース＋マーカー優先）。
- `memory-core`: drift の合成 subject ID（`file:` / `package:` 等）を正準 entity へ写像し FK silent ドロップを解消（RC5）。
- `doc-core` / `trail-server`: doc-core ランナーを trail daemon 子プロセスへ配線し、embed の silent failure を止血（per-item 耐性化＋ステータス永続化）、embed 入力を 3000 字に切り詰め bge-m3 の context length 超過を回避（RC3）。

## [0.29.0] - 2026-06-22

### Trail Core (trail-viewer / mcp-trail / trail-server / chart-core)

- `mcp-trail`: discovery ツールを追加 — `get_important_files`・`get_code_dependencies`（既存 TrailDataServer の HTTP 解析をラップ）に加え `query_code_graph` / `find_code_path` / `get_cochange_partners`。
- `mcp-trail`: `query_code_graph` を検索専用に再設計（既定 depth=0・ノードサイズ順ランキング・detail モード）。誘導部分グラフとエッジ上限で結果膨張を抑制。
- `trail-viewer`: `ui-core` ベースの素 DOM へ全面移行（React/@mui を置換）。Trace/Prompts は vanilla→React ブリッジで島として存置。`@mui` / `@mui/x-charts` / `@emotion` 依存を除去。
- `trail-viewer`: 全チャートを `chart-core` Web Component（`<anytime-chart>`）へ移行。`AnytimeChartView` ラッパと円・積み上げ棒の spec 変換を追加。
- vanilla/chart 移行中に表面化した複数のリグレッションを修正（C4 レベルボタン、C4/Prompts 空表示、埋込時のポップアップ覆い、棒グラフ選択ハイライト、combined チャート系列）。

## [0.28.0] - 2026-06-20

### Trail Core (trail-core / trail-server / mcp-trail / memory-core)

- `doc-core` パッケージを新規追加。構造索引・FTS5 キーワード・embedding による意味検索を単一の `doc-core.db` に内包（日本語向け trigram トークナイザ）。
- `mcp-trail` に `search_docs` ツールを追加し、`doc-core.db` 横断検索を公開。
- `trail-server` daemon に `doc-core` を配線。ドキュメントルートを `lep.json` の `sources.docs.root` から取得するよう変更（旧 `DOC_CORE_DOCS_ROOT` env 廃止）。
- `memory-core` episode 要約の永続化漏れを修正（ollama INSERT に `summary` 列を追加）し、文書全体の spec 要約 `summarizeSpecDoc` を新設。

## [0.27.2] - 2026-06-13

### Trail Core (trail-core / trail-viewer)

- バンドルされた C4 ビューアが React 結合のキャンバスヘルパー（`useCanvasBase`・`MinimapCanvas`）を `graph-react-islands` から import するよう更新（graph-core の React peer 依存除去に追従）。

## [0.27.1] - 2026-06-13

### 修正

- TypeScript 6.0.3 へアップグレード（ビルドツールチェーン更新）。

### Trail Core (trail-core / trail-server / memory-core)

- daemon の dispose を SIGKILL エスカレーション化し、Extension Host クラッシュ時の daemon 孤児化を防止。
- `bug_history` スイープを event loop へ定期 yield し、大量データ時のブロッキングを緩和（perf）。
- `ChatBridge.dispose` の await 漏れを修正（S4822）。
- trail-core / memory-core の SonarCloud 指摘を解消。

## [0.27.0] - 2026-06-08

### 修正

- `VSCODE_NODE_TARGET` を 24.15.0 へ更新し、Node 24 ABI 向けの `better-sqlite3` を同梱。`prepare-native` の reuse をターゲット一致時のみに限定。

### Trail Core (trail-server / memory-core)

- trail-server: `computeImportance` の CodeQL tainted-format-string・log-injection を解消し、`openReadOnly` の未 await async attach を修正。
- memory-core: 埋め込み用正規表現を堅牢化（S5850 / S5868）し、embedding ヘルパに Stryker ミューテーションテストを追加。

## [0.26.0] - 2026-06-03

### 修正

- MCP コマンドハンドラを await し、トレースターミナルを再利用。

### Trail Core (trail-core / trail-server / trail-viewer)

- `lep.json`: primary analyzer (ReleaseResolver / CoverageImporter / BehaviorAnalyzer / CommitFilesBackfiller / SubagentTypeBackfiller / MessageCommitMatcher) を個別 toggle 可能に。
- trail-server: チャット初期化を直列化し、analyzer エラーの握りつぶしを停止。
- trail-core: コールグラフの循環・null エントリ・ゼロ除算・O(n^2) 集計を修正。
- trail-viewer: 非同期レース / ページネーション欠落 / フレームごとのキャンバスリセットを修正し、C4 / プロンプト取得を初回アクセスまで遅延。
- trail-db: `SyncService` でメッセージカットオフを SQL 側に押し込み。

## [0.25.0] - 2026-05-31

### 追加

- `lep.json` が存在しない場合、アクティベート時に既定値で自動生成する。
- `lep.json` のワークスペース設定を一気通貫で配線: `configPaths`・`defaultRepoName`・トレースディレクトリ注入により、データサーバー / デーモンを単一 git ルートから分離。

### 変更

- デーモンの HTTP サーバーを `configure()` から分離し、`lep.json workspace.excludeRoot` / `configPaths` をデーモンの `CodeGraphService` とデータサーバーへ貫通。

### 修正

- 本番パッケージング前に `dist` をクリーンし、古い成果物を VSIX から除外。
- trail フックの `TRAIL_HOME` をワークスペースルートに固定（`vscode-common`）。

### Trail Core (trail-core / trail-server / trail-db)

- `trail-server`: `/config` の lep ヘルパーと `workspace.configPaths` スキーマを追加。トレースディレクトリと既定リポジトリ名を注入し、表示を単一 git ルートから分離。
- `trail-db`: better-sqlite3 を開く前に `init()` で DB の親ディレクトリを作成。

## [0.24.0] - 2026-05-29

### 追加

- C4 モデルビューに L5 関数レベルグラフビューアを追加。コンポーネントを選択すると関数コールグラフを確認できる (新 C4 レベル5)。
- C5 コンポーネントスコープ: 関数グラフを container / system に加えて個別コンポーネント単位に絞り込めるよう対応。

### 変更

- 拡張ホストを trail-daemon アーキテクチャ (`DaemonClient` 経由の HTTP + IPC クライアント) へ移行。`extension.js` のバンドル TypeScript ゼロのマイルストーンを達成。

### 修正

- node バンドルでオプショナルなネイティブ依存を externalize し、解決失敗を回避。
- `ChatBridge` のリークを解消し、デーモンのエラーログを強化。

### Trail Core (trail-core / trail-server / memory-core / mcp-trail)

- trail-server: `/api/c4/function-graph` エンドポイントと、IPC 解析パイプラインを持つ trail-daemon ホスト (`AnalyzeAllRunnerClient` / `AnalyzeCommandClient`) を追加。`/services` `/analyze-utils` `/llm` `/github` `/config` サブパスを追加。
- trail-core: L5 関数グラフエンジン (`filterTrailGraphByElement`) と、`simple-icons` をバンドルから除外する生成済みサービスアイコンデータ。
- memory-core / mcp-trail: TypeScript 依存の export を `/pipeline` `/query` サブパスへ分離し、ルートバレルを TypeScript-free に維持。

## [0.23.2] - 2026-05-27

### 修正

- `analyze_current_code` が `current_code_graphs` とコミュニティを、解析対象ワークスペースと同じリポジトリに保存するよう修正（呼び出しごとの `repositories` 上書き）。従来は統計（解析対象ワークスペースに保存）とコードグラフ・コミュニティ（activate 時固定 repo に生成）が別プロジェクトにズレることがあった。

### セキュリティ

- `handleTraceFile` に解決済みパスの包含チェックを追加し、path injection (S2083) を多層防御。
- analyze 子プロセスの結果を `mkdtempSync` で作成した private ディレクトリに書き込み、insecure temporary file を解消。
- `parseGitHubRemote` を `indexOf` ベースに置換し、polynomial ReDoS を解消。

### ビルド

- 開発・ビルド成果物をパッケージから除外し、VSIX サイズを約40%削減。

### Trail Core (trail-core / trail-server / trail-db / memory-core)

- trail-server / trail-db / memory-core / trail-core 全体で認知的複雑度 (S3776) を削減。
- trail-db にカバレッジ向上テストを +181 追加（パッケージカバレッジ 77.5% → 80.6%）。
- SonarCloud 機械的安全修正（S4624 / S7735 / S7780 / S4325 ほか）多数。

## [0.23.1] - 2026-05-26

### 変更

- コード解析の重い TypeScript 解析を隔離した子プロセス（`analyze-child`）で実行するようにした。解析中のネイティブクラッシュで拡張ホストが巻き込まれなくなり、ホストは生存して 1 回リトライし、不透明な失敗ではなく構造化エラーを返す。
- パイプラインパネルで LEP の 4 ウェーブをすべて表示し、ウェーブ単位でグループ化。
- `analyze-exclude` / `excludeRoot` を開いている VS Code ワークスペースフォルダ（`lep.json` の `workspace.excludeRoot`）基準で解決。
- `tsconfig.json` の無い Python-only リポジトリの解析に対応。

### 修正

- 解析後に `model-updated` を通知し、C4 モデルビューを更新する。

### ビルド

- webpack マルチ config を逐次ビルド（`parallelism: 1`）してピーク負荷を下げ、Node 24 / WSL2 の非決定的 SIGSEGV を緩和。

### Trail Core (trail-core / trail-server)

- 重い TS 解析を子プロセスへ隔離（計算は子・永続化はホスト）しクラッシュ耐性化。
- flow / sequence 解析器が共有する言語非依存の CFG-IR を導入。
- 解析パイプラインに Python ファイル分類（ui / logic / excluded）を適用。
- Ollama 負荷スロットル: COOLING 中は会話スコープをスキップ。
- in-repo の built `.d.ts` 解決 import をソースノードへ救済。
- コードグラフの kind バッジをローカライズ（`c4.kind.*`）。

## [0.23.0] - 2026-05-24

### 変更

- trail-viewer: current C4 model が空のときにリポジトリ / リリースセレクタを表示
- `trail_repos` の embed の曖昧性を解消（`!repo_id`）

### Trail Core (trail-core / trail-server / trail-db / memory-core)

- `trail-core`: Python 多言語コードグラフ解析（tree-sitter-python、import / 継承 / 呼び出しエッジ、`PythonExportExtractor`、関数一覧 / ツリー、importance 算出）
- `trail-core`: Ollama サーマルスロットル（`OllamaThrottleGovernor`）— EWMA レイテンシ・エラー・連続稼働上限で検知し、バックグラウンド解析を直列化。`lep.json` に `throttle` セクション追加
- `trail-core`: リポジトリ正規化 — `repo_id` / `release_id` を導入し Supabase ミラーと同期

## [0.22.1] - 2026-05-21

### セキュリティ

- `trail-db` のセッションメタデータ解析（`sessionMeta`）の多項式 ReDoS を修正（S5852 / js/polynomial-redos）
- `trail-db` `GitStateService.getCommitsSince` の OS コマンドインジェクションを修正

### Trail Core (trail-core / trail-db / mcp-trail / memory-core / trail-server)

- `trail-core`: SonarCloud 指摘を解消（S3358/S2871/S4325/S7748/S6397/S3735 ほか）
- `trail-db`: SonarCloud 指摘を解消（S4325/S3358/S7718/S7776/S3863/S1854 ほか）
- `mcp-trail`: SonarCloud 指摘を解消（S1874/S7735/S4325/S7772/S2486/S4043）。sqlite/tools のカバレッジを改善（`searchMemory`/`read`/`write`/`client`/`dbPath`/`sqlJsUtil` を 100% に）
- `memory-core`: カバレッジを改善（ステートメント 85.6→92.1%・ブランチ 69.9→77.7%）
- `trail-server`: `TrailDataServer` WebSocket 統合テストを追加（ステートメント 52→57%）。LEP パイプライン（analyzers/ingesters）と server/analyze/runtime のカバレッジを改善
- `vscode-common`: `claudeHookSetup`/`installSkills` のカバレッジを改善（69→94% / 75→99%）

## [0.22.0] - 2026-05-20

### 追加

- **LEP (Layered Event Pipeline) — GitHub PR review 取り込み**: `GitHubPrReviewIngester` が GitHub PR レビューの finding を新たな `github_pr_review` ソースイベントとして取り込む。`FindingAnalyzer` が finding を解析して DB に書き込む
- **LEP — DORA メトリクス集計**: Layer 4 `DoraMetricsAggregator` が統合イベントストリームからデプロイ頻度・リードタイム・変更失敗率・MTTR を算出
- **LEP — クロスソース相関**: `CrossSourceCorrelator` がコミット・セッション・PR レビューを横断的に紐付け、`cross_source_correlations` を DB に書き込む。Trail viewer での関連シグナル表示を可能にする
- **`lep.json` 設定一本化**: `LepConfig` スキーマを全パイプライン設定をカバーするよう拡張。起動時に `config.json` を自動移行・リネーム。スケジュール / LLM / メモリ / `gitRoots` は `lep.json` に一本化

### 変更

- **LEP — ステージ enum と `memory` スコープスキップ**: パイプラインステージにメモリ処理が含まれない場合、memory スコープを失敗でなく `skipped` 表示するよう変更
- **LEP — LLM プリフライトヘルスチェック**: メモリ解析ステージ前に LLM 到達性チェックを実施。到達不能な analyzer は部分スキップとして報告し、残りを継続実行
- **`memory-core` 7 analyzer 分解**: モノリシックなメモリパイプラインを `lep.json` 配線で動作する 7 つの focused analyzer に分割

### 修正

- `LEP ingester → consumer` 初期化順序バグ: `LepOrchestrator` 起動順を修正し、`import_sessions` イベントが 0 件になる問題を解消
- `ollama-core` / `memory-core` split-brain: `resolveOllamaBaseUrl` が `lep.json` から単一の権威ある `baseUrl` を解決し、daemon と拡張間の設定分岐を排除

### セキュリティ

- `trail-server` の 13 件の HTTP 500 ハンドラでスタックトレース露出をサニタイズ
- `trail-server` / `vscode-trail-extension` で `fetch` 前にデーモン URL を検証
- `memory-core` のトレール添付一時ファイルに `mkdtempSync` を使用し TOCTOU 競合を排除
- spec/install/loader の 4 パスで TOCTOU ファイルシステム競合を解消
- `hono` / `mermaid` / `next-intl` / `ws` を更新し中程度 CVE 4 件をパッチ

### Trail Core (trail-core / trail-server / memory-core / trail-db)

- `trail-server`: `Config.ts`（`config.json` ローダー）を削除。デーモンと拡張を完全に `lep.json` に配線
- `trail-db`: 16 メソッドの認知的複雑度を 15 以下に削減（`SyncService.doSync/syncManualElements`・`ClaudeCodeBehaviorAnalyzer.analyze`・`communityCarryOver` resolve ヘルパー・`ExecFileGitService` numstat/namestatus ヘルパー）（S3776）
- `trail-db`: ステートメントカバレッジを 56% → 70% に向上。analytics・search・stats・セッション割り込みの特性テストを追加
- `trail-core`: 30+ 関数の認知的複雑度を 15 以下に削減（S3776）
- `trail-core`: 境界正規表現の範囲を厳密化し多項式 ReDoS を回避
- `trail-db`: `sessions.repo_name` を JSONL の `cwd` フィールドから導出するよう修正
- `memory-core`: E5 テストで `FIX_COMMITTED_AT` をフロントマター日付に固定

## [0.21.0] - 2026-05-17

### 追加

- `anytime-reverse-spec` スキルに chapters 9-11 を追加し、`evaluate=true` + Phase E1-E4 による生成済み spec の評価レポート出力に対応 (`mcp-trail` の新ツール `evaluate_reverse_spec` を活用)
- プロンプトポップアップを `markdown-core` の read-only viewer で Markdown 描画
- Trail Memory タブ: bug 因果情報を構造化パネル化 (旧グラフを置換)、bug-fix セッションへの遷移と "open in messages" アクション、Drift サブタブに `Fix Target` 列とフィルタ、Drift Type ヘルプツールチップ (11 定義一覧)、Reviews サブタブの UX 改善と session reviewer 表示
- Trail Commits 累積エリアチャート (回帰率モード) を追加
- Memory pipeline パネルに "memory backup" 実行を表示 (memory-core.db バックアップローテーション)
- `trail-server` が `repo` パラメータを code-graph および pipeline/refresh ルートまで伝播

### 変更

- 会話履歴 backfill のデフォルトウィンドウを 30 日に拡張。`config.json` の `backfillDays` を広げると自動で再 backfill を発火。`readMessagesSince` を session 単位でストリーミングし、長時間バックフィル中も heartbeat を発行
- Commits 累積チャートの右軸を回帰率 → 修正率 (Fix Ratio) に変更、ウィンドウ前のコミットを cumulative baseline に折り込み
- Memory pipeline 実行を (day, scope) で集約しスタックドチャート化
- `anytime-reverse-spec` テンプレートの 02 / 04 / 07 章構造、05 章 MCP サブカテゴリと節番号を評価用途向けに安定化
- `memory-core` の review finding parser が Sample 1/2/3 セッション形式を認識。backfill 進捗と total を `PipelineStatusWriter` へ転送

### 修正

- `memory-core` の `failed_items` を embedding 成功時にクリア
- `memory-core` の purge スクリプトを transaction で包み、有効な reason を使用
- `memory-core` の会話パイプラインを reload-safe 化 (途中での cursor advance を削除)
- `memory-core/spec` が `90.skill/` を spec 取り込みから除外、`caused_by` の root cause を具体的なエンティティに限定
- `trail-server` でドリフトイベント ID の percent-encoded path param をデコード
- `trail-viewer` の `CombinedDataReader` テストモックを現スキーマに整合

### 破壊的変更

- AI ノートパネルおよび `anytime-trail.openAiNote*` コマンドを削除しました。
  この機能は新規拡張 Anytime Agent (`anytime-trial.anytime-agent`) に
  `anytime-agent.openAiNote*` として移行しました。\
  既存ノート（`.anytime/notes/`）と `anytime-note` スキルはそのまま
  引き続き利用できます（データ移行は不要）。

### リファクタ

- `installBundledSkills` / `installTemplatedSkill` /
  `installStaticSkillDir` と関連テストを `vscode-trail-extension` から
  `@anytime-markdown/vscode-common` に抽出しました。Agent 拡張側で
  同じ skill-installer を再利用するためです。

### Trail Core (trail-core)

- バージョン同期のみ (ソース変更なし)

## [0.20.0] - 2026-05-16

### 追加

- VS Code コマンド `Anytime Trail: Analyze Code (Pick Tsconfig)` (`anytime-trail.analyzeCurrentCodePickTsconfig`) を追加。複数 `tsconfig.json` 環境で従来の QuickPick 選択フローを使いたい場合に呼び出す（コマンドパレットからのみ提供、ダッシュボードアイコンには未バインド）
- VS Code コマンド `Anytime Trail: Register MCP Server (.mcp.json を更新)` (`anytime-trail.registerMcpServer`) を追加。ワークスペースルートの `.mcp.json` に `mcpServers.mcp-trail` エントリを追加・更新（他 server 設定は保持）。`anytimeTrail.viewer.port` を反映した `TRAIL_SERVER_URL` env を含む。パース不能な JSON は `.bak.<timestamp>` に退避してから新規作成
- `seedAnalyzeExclude` の `DEFAULT_ANALYZE_EXCLUDE_CONTENT` を拡充。`.claude/` / `.changeset/` / `.github/` / `.config/` / `.playwright-mcp/` / `.serena/` / `.vscode/` / `__mocks__/` / `demos/` / `dist/` / `**/CHANGELOG.{ja,}.md` / `**/README.{ja,}.md` を初期除外に追加
- `loadConfig` の挙動変更: `config.json` 不在時に DEFAULT_CONFIG を**自動でディスクに書き出す**（拡張・daemon 共通）。書き込み失敗時は in-memory フォールバック
- **Breaking:** VS Code 設定 `anytimeTrail.analyzeAll.enabled` (boolean、既定 `false`) を追加。OFF のとき Pipelines ツリービューは非表示になり、AnalyzeAllRunner も構築されない（自動・手動・HTTP API いずれも no-op）。自動実行を継続したい場合は `true` に設定後リロードが必要
- `anytime-basic-design` skill のバンドル: 新ヘルパー `installStaticSkillDir` 経由で activate 時に自動インストール
- `anytime-note` skill をテンプレートとしてバンドル: 新ヘルパー `installTemplatedSkill` 経由でインストールし、agent notes は `<workspace>/.anytime/notes` に保存
- バンドルされた `anytime-reverse-*` skill ファミリーのリネーム（ディレクトリ・内容・インストールヘルパーを新名に整列）
- マルチリポジトリ対応の `code-graph`: `trail-server` の `/api/code-graph` 現在モード・query/explain/path ルート・pipeline/refresh パスで `repo`/`repoName` パラメータを尊重するように変更し、`CodeGraphService` のキャッシュをリポジトリ単位化
- `mcp-trail` に `list_community_nodes` read tool を追加

### 変更

- `Anytime Trail: Analyze Code` (ダッシュボードアイコン / コマンドパレット) で複数 `tsconfig.json` が見つかった場合の QuickPick を廃止し、ワークスペースルート優先で最浅 tsconfig を自動選択するように変更（HTTP / MCP と挙動を統一）。明示的に選びたい場合は新コマンド `Anytime Trail: Analyze Code (Pick Tsconfig)` を使用
- **Breaking:** `analyzeAll.runOnStart` の DEFAULT を `true` → `false`、`startupDelaySec` を `5` → `30` に変更。AnalyzeAll は明示的な opt-in 操作が前提
- **Breaking:** `TrailServerConfig` を簡素化。`scheduler.*` (periodicImport / memoryCore) と `memory.ingest` を削除し、`schemaVersion` を `1` にリセット。旧フィールドからの**マイグレーションは持たない**
- **Breaking:** memory-core 単位の pause/resume を AnalyzeAll パイプライン (importAll + memory-core runOnce) 単位に一本化
- **Breaking:** VS Code コマンド `anytime-trail.memory.{pause,resume,status}Ingest` を `anytime-trail.analyzeAll.{pause,resume,status}` にリネーム
- **Breaking:** HTTP API `/api/memory-core/{pause,resume,status}` を `/api/analyze-all/{pause,resume,status}` にリネーム
- **Breaking:** trail-server CLI サブコマンド `ingest {pause,resume,status}` を `analyze-all {pause,resume,status}` にリネーム
- AnalyzeAllRunner を新設。importAll → memory-core runOnce のオーケストレーション、pause/resume、ticks/lastRunAt/lastError の永続化を一元管理 (`<TRAIL_HOME>/analyze-all-runner.json`)

### 修正

- `anytime-reverse-spec` のフィーチャー一覧 summary でセル単位パイプエスケープが入らないよう修正
- activate 時に `anytime-note` skill が確実にインストールされるよう修正
- `pipeline-status.json` の reader / writer 整合を維持

### 削除

- **Breaking:** VS Code コマンド `Anytime Trail: Pause/Resume AnalyzeAll Pipeline` を削除（HTTP API / CLI で代替可能、`status` コマンドは残置）
- **Breaking:** VS Code コマンド `Anytime Trail: Analyze Release Code` を削除（MCP / HTTP では継続利用可能）
- **Breaking:** VS Code コマンド `Anytime Trail: Register MCP Server to Claude Code (mcp-trail)` と `buildClaudeMcpAddCommand` を削除（新コマンド `Register MCP Server` に統合）
- `createAnalyzeAllJob` / `createPeriodicImportJob` (AnalyzeAllRunner に置換)
- `TrailDataServer.setMemoryCoreService` (AnalyzeAllRunner が hosting する)
- trail-server / vscode-trail-extension の後方互換 shim を撤去

### セキュリティ

- 多項式バックトラッキング（ReDoS）対策として正規表現リテラルを強化
- webview message listener で origin 検証を追加

### Trail Core (trail-core)

- `DEFAULT_ANALYZE_EXCLUDE_CONTENT` を拡充
- **Breaking:** agent マッピングを `trail-core` から新パッケージ `agent-core` に移動
- 正規表現リテラルの ReDoS 対策を強化

## [0.19.0] - 2026-05-15

### 変更

- **Breaking:** ワークスペース設定フォルダを `.trail/` から `.anytime/` にリネーム。対象ファイルは `analyze-exclude` / `dead-code-ignore` / `commit-categories.json` / `tool-categories.json` / `skill-categories.json` / `anytime-history.json`。既存ワークスペースは手動で `.trail/` → `.anytime/` にリネームが必要
- **Breaking:** Trail DB と Claude Code ステータスファイル、trace 出力のデフォルト保存先を `.vscode/` から `.anytime/` に変更。設定 `anytimeTrail.database.storagePath` の空既定値、`anytimeTrail.claudeStatus.directory` のデフォルト値 (`.vscode/trail/agent-status` → `.anytime/trail/agent-status`) と trace 出力 (`.vscode/trace` → `.anytime/trace`) が影響。既存環境では設定上書きまたは手動移動が必要
- **Breaking:** memory-core.db のデフォルト保存先を `~/.claude/memory-core/memory-core.db` から `<workspaceRoot>/.anytime/db/memory-core.db` に変更。`MEMORY_CORE_DB_PATH` 環境変数は引き続き優先。既存 DB はユーザー側で手動コピー/移動が必要
- **Breaking:** `TRAIL_HOME` のデフォルトを `~/.claude/trail` から `<workspaceRoot>/.anytime/trail` に変更。`config.json` / `daemon.json` / `daemon.lock` / `memory-core-runner.json` / `pipeline-status.json` / `logs/` / `db/` すべてが新ディレクトリに移動。`TRAIL_HOME` 環境変数は引き続き優先。既存 `config.json` はユーザー側で手動コピーが必要
- **Breaking:** runtime artifact を TRAIL_HOME 配下に集約。`anytimeTrail.database.storagePath` 既定値を `.anytime/db` から `.anytime/trail/db` (`${TRAIL_HOME}/db`) に変更。memory-core.db / pipeline-status.json / trace 出力 / hook state (session-guard / git-state) すべてが `${TRAIL_HOME}/` 配下に集約。`.anytime-trail/metrics-thresholds.yaml` は `.anytime/metrics-thresholds.yaml` に統一
- `*_DB_PATH` 環境変数と未使用の `opts.dbPath` オーバーライドを撤去
- `DaemonClient` に `workspaceRoot` を明示的に渡し、ステータスファイル読み取りを writer のパス解決と共有

### 修正

- `pipeline-status.json` の reader を writer と整合
- VS Code 拡張から `sql.js` を撤去しネイティブ sqlite に統一（Phase 4）

### Trail Core (trail-core)

- `TRAIL_HOME` 集約 — 共有 `getTrailHome` で trail 関連ストレージを解決
- `trail-db` 既定 DB ディレクトリを `<cwd>/.anytime/trail` に変更、`.anytime` を `SNAPSHOT_SKIP_DIRS` に追加
- `mcp-trail` / `memory-core` / `trail-server` を `TRAIL_HOME` 既定に整列、memory-core のフォールバックを厳格化
- `saveCurrentGraph` の OOM 回避のため sql.js を WASM に切替

## [0.18.0] - 2026-05-08

### 修正

- `collectAllRelFilePaths` が CodeGraph node のファイル拡張子を `.ts`/`.tsx` に正しく復元するよう修正
- `CodeGraphService.runAnalyze` が `analyze-exclude` パターンを適用するよう修正
- importance analyzer が `analyze-exclude` パターンを適用するよう修正
- Extension webpack 設定に `extensionAlias` を追加し TypeScript パス解決を修正
- `noRecentChurn` の recent 窓を 90 日から 30 日に短縮
- TypeScript の `moduleResolution` を `bundler` に変更

### 変更

- `.trail/analyze-exclude` の解釈を `.gitignore` 互換に変更。`AnalyzePipeline` の `**/<pattern>/**` 自動ラップを撤去; `!` 否定や `/dist` 形式の root 固定パターンを直接記述可能に。`GraphDetector` も `ignore` インスタンスを受け取れるよう拡張
- `computeAndPersistImportance` が `analyze-exclude` の `Ignore` インスタンスを受け取り、全 SourceFile に除外規約を適用。`__tests__/` や `*.test.ts` 等のパターンが importance 解析にも一貫して効くようになった

### Trail Core (trail-core)

- `.trail/analyze-exclude` が `.gitignore` 互換に; `AnalyzeOptions.exclude` の型を `string[]` から `Ignore` に変更
- `analyze()` が `ts.Program` を `ImportanceAnalyzer` と共有するよう変更
- `mapFileToC4Elements` の絶対パスマッチング修正
- `ProjectAnalyzer.getSourceFiles` が `.d.ts` ファイルを除外するよう修正
- SQLite スキーマに ISO 8601 + Z CHECK 制約と統一されたインデックス命名を追加

## [0.17.0] - 2026-05-06

### 追加

- バックアップ間隔を日数で設定できる `backupIntervalDays` 設定
- `anytime-history.json` 列挙のリポジトリからコミットを取り込み
- 解析パイプラインへのデッドコード永続化統合
- `/api/c4/file-analysis`・`/api/c4/function-analysis` REST エンドポイント
- `mcp-trail` MCP サーバー（`TRAIL_WORKSPACE_PATH` 伝搬、`better-sqlite3` の bundle 外部化）
- `perf-report` 計測経路を追加（Phase B-1）

### 修正

- `C4Provider` 不在時にも手動追加 element を C4 モデルにマージ
- `analyzeExclude` の silent catch / TOCTOU / 初回除外漏れ / export 参照切れを修正
- リポジトリを意識したコミットアクティビティのインデックス化
- `tsc --noEmit` エラーを 37 件から 9 件に削減

### 変更

- スキルのインストール先を `~/.claude/` から `<workspace>/.claude/` に変更
- バンドル版 `anytime-reverse-engineer` スキルに `mcp-trail` 登録手順を追記
- `mcp-trail` bundle externals を `sql.js` に切替
- ファイル解析の importance を WebSocket push から DB 永続化に切替

### パフォーマンス

- 拡張バンドルへ `webpack-bundle-analyzer` を導入
- trail-db の SQL/perf 計測基盤を追加

### Trail Core (trail-core)

- デッドコード検出（`DeadCodeSignals`・`computeDeadCodeScore`・`parseDeadCodeIgnore`）
- TypeScriptAdapter での cyclomatic complexity、`file_analysis` / `function_analysis` テーブル
- `.trail/analyze-exclude` による解析フィルタの外部化
- `dead-code-score` MetricOverlay とカラーマッピング
- C4 ビューア向けサイズメトリクス（LOC / Files / Functions）オーバーレイ
- WSL UTC タイムゾーン修正、complexity 系 MetricOverlay リネーム
- `SERVICE_CATALOG` 隔離で mcp-trail bundle 86% 削減、`zod` を 4.3.6 に統一
- 未使用 `release_features` / `imported_files` / `c4_models` テーブル削除

## [0.16.0] - 2026-05-04

### 追加

- Claude セッションを git worktree 別に表示する Agent Mapping TreeView
- Agent Mapping パネルにコンテキストトークン使用量・今日のサマリー・フィルターアイコンを追加
- セッションツリーに AI セッションタイトルを表示
- `analyzeCurrentCode` 実行後に Trail Viewer を自動で開く
- activate 時に anytime-reverse-engineer スキルを自動インストール
- C4 シーケンス表示用 `/api/c4/sequence` エンドポイント
- `/api/c4/coverage` と `/api/code-graph` に release フィルタ対応
- `docsPath` 設定から Docs リポジトリエントリを自動生成

### 修正

- worktree とセッション両レベルで古いセッションをフィルタリング
- C4 importance スコアの表示・Trail Viewer への送信を修正
- コードグラフのリポジトリラベルをパスのベース名から導出

### 変更

- コマンドを `analyze` 動詞に統一（`analyzeCurrentCode`、`analyzeAll`）
- AI Note コマンド ID を `AiNote` プレフィックスに統一、ラベルを「AI Note / AI ノート」に統一
- 設定キーをサブセクションに整理
- `workspacePath` を C4 と CodeGraph 共通のトップレベル設定に昇格
- 削除: C4 モデルパネル・Memory パネル・`loadCoverage`・`regenerateCurrentCodeGraph`・`codeGraph.autoRefresh`・`codeGraph.outputDir`・`coverage.historyLimit`・`test.coverageCommand`・`test.e2eCommand`・Supabase/sync コマンド

### Trail Core (trail-core)

- Claude セッションと worktree のマッピング純粋関数 `agentMapping`
- C4 要素間コール連鎖を抽出する `SequenceAnalyzer`
- Bash `cwd` をワークスペースパスとして記録し worktree 検出を改善
- 修正: ドキュメント変更後も worktree マッピングを維持
- 修正: 別リポジトリのセッションが main に誤マッピングされる問題を解消
- 削除: CLI エントリポイントと CLI 専用トランスフォーム

## [0.15.0] - 2026-05-03

### 追加

- TrailDataServer 経由の F-cMap データ生成・表示
- L4 コード要素の関数一覧 API エンドポイント
- open-file WebSocket メッセージ型と dispatch 処理
- L4 ファイルを VS Code で開くコマンド配線（`onOpenFile`）
- Trace CodeLens と `runWithTrace` コマンド（M5 完了）

### 修正

- Trail ビューアで Trace タブが表示されない問題を修正

### 変更

- M1-M6 トレース実装のリファクタリング（重複削除・品質改善）

### Trail Core (trail-core)

- C4 グラフノードオーバーレイ用の F-cMap カラーマップ計算
- DSM L4 を C4 code 要素の集約に変更
- c4Mapper の重複ロジック削減

## [0.14.0] - 2026-05-02

### 追加

- `SyncService` を通じて `current_coverage` と `current_code_graphs` を Supabase に同期

### 変更

- `anytimeTrail.coverage.path` 設定を削除

### 修正

- Code Graph の読み込みを DB 初期化後に変更
- `regenerateReleaseCodeGraphs` コマンドでワークスペースフォルダー未設定時のガードを追加

### Trail Core (trail-core)

- リリース非依存のカバレッジスナップショット用 `current_coverage` テーブルと `LOC` メトリクスを追加
- CodeGraph の DB 永続化テーブルと永続化レイヤーを追加
- カバレッジ同期の NaN 値・コミュニティサマリー保持・Code Graph 初期化ガードを修正

## [0.13.0] - 2026-04-28

### 追加

- 拡張機能フローに Code Graph サービス統合と関連 HTTP/WS コマンド処理を追加

### Trail Core (trail-core)

- Code Graph パイプライン（detect/extract/build/cluster/layout/query/orchestrate）を追加
- Code Graph のリポジトリ範囲・除外パターン設定対応を追加

## [0.12.0] - 2026-04-26

### Trail Core (trail-core)

- `sessions` テーブルに `source` カラムを追加し、ログの出所を識別可能に

## [0.11.0] - 2026-04-26

### 修正

- `TrailDataServer` に `/api/trail/days/:date/tool-metrics` エンドポイントを追加

### Trail Viewer (trail-viewer)

- Session Timeline に Timing Breakdown チャート・ツール/スキルモード切り替え・TurnLaneChart を追加
- Error/CommitType バーチャートを横並び円グラフに変更
- DORA メトリクスを個別概要カードとして追加
- サブエージェントレーン（支配的ツールカラー）と動的タイムライン高さを追加
- Quality Metrics タブと旧チャート/カードコンポーネントを削除
- パフォーマンス: `getSessions` から重いクエリを除去

## [0.10.0] - 2026-04-25

### 追加

- `PostgresTrailStore` に `upsertCommitFiles` を実装し、テスト用フェイクも追加
- デプロイ頻度＋品質 API エンドポイント（`/api/deployment-frequency-quality`）を追加
- コミットファイルを Supabase `trail_commit_files` テーブルに同期

### 変更

- ターンベースの帰属でアシスタントコストをユーザープロンプト単位に集約
- Supabase に送信するメトリクス入力に tokens/LOC を追加

### 修正

- web-app リーダーの `leadTimeForChanges` を `leadTimePerLoc` / `tokensPerLoc` に置き換え
- LEAD ベースのトークン集計を範囲内のアシスタントメッセージのみに制限

### パフォーマンス

- 重い CTE + LEAD 集計を 2 本のシンプルな範囲スキャンに置き換え
- `match_confidence` フィルタを SQL 側に押し込む

### Trail Core (trail-core)

- Change Failure Rate を 168h タイムウィンドウ + ファイルオーバーラップ方式に刷新
- `leadTimePerLoc`（min/LOC）と `tokensPerLoc`（tokens/LOC）指標を追加
- スタック形式のリリース品質チャート用 `computeReleaseQualityTimeSeries` を追加
- プロンプト→コミット成功率を AI ファーストトライ成功率に置き換え
- 生産性指標クエリ用の DB インデックスを追加

## [0.9.1] - 2026-04-24

### 変更

- README をビジョンと現状提供機能の構成に再編成
- 拡張アイコンと Marketplace ロゴを `anytime-control-256` に刷新

### 修正

- `TrailDataServer` のパストラバーサル脆弱性を修正（パス処理を堅牢化）
- `PerAgentState` 初期化に不足していた `touchedFiles` フィールドを追加

### Trail Core (trail-core)

- コード変更なし（拡張機能のバージョンに揃える）

## [0.9.0] - 2026-04-23

### 追加

- `backupGenerations` VS Code 設定: 保持するバックアップ世代数を設定可能
- ManualGroups の永続化（Supabase・Web API・TrailDataServer・MCP）
- Trail Viewer にグループ描画・キーボードショートカット・`GroupLabelDialog` を追加
- Trail Viewer の C4 タブに `MinimapCanvas` を追加
- C4 モデル要素・関係管理 MCP サーバー（`list_relationships`・`GET /api/c4/manual-relationships`）

### Trail Core (trail-core)

- `ManualGroup` 型とサービスカタログアイコン（フレームワーク・ランタイム・言語・GitHub・VS Code・AI）を追加
- 動的インポート・再エクスポート・型インポートのエッジをメタデータ付きで抽出

## [0.8.0] - 2026-04-19

### 追加

- タブバーにリアルタイムのトークンバジェット監視インジケーターを追加
- 拡張機能アクティベート時に全 Claude Code フック（PostToolUse、Stop 等）を自動セットアップ
- セッション一覧とアナリティクスパネルにセッション ID コピーボタンを追加
- アナリティクスセッションテーブルとセッション一覧にエラー件数を表示
- セッション一覧にサブエージェント数を表示
- ビューアへ HTTP でデータを提供する `TrailDataServer` を追加
- `JsonlSessionReader`・`GitStateService`・`MetricsThresholdsLoader`・`SqliteSessionRepository` を実装
- DORA メトリクス用の品質メトリクス SQL・REST エンドポイント・リーダー実装を追加

### Trail Core (trail-core)

- DORA 4 メトリクス: デプロイ頻度・変更のリードタイム・プロンプト成功率・変更失敗率
- `computeQualityMetrics` オーケストレーターと `getQualityMetrics` ポート
- メッセージとコミットを事後的に紐付ける `BackfillMessageCommits` ユースケース

## [0.7.0] - 2026-04-18

### 追加

- Note treeview を追加（vscode-markdown-extension から移動）

### 変更

- `storagePath` を `database.storagePath` と `claudeStatus.directory` に分割
- `ClaudeStatusWatcher` を `vscode-common` へ移行

### 修正

- リセット時にステータスファイルから `sessionEdits` と `plannedEdits` をクリア

### Trail Core (trail-core)

- `trail_daily_costs` を廃止し `trail_daily_counts` を導入
- 同期を `anytime-markdown` リポジトリのみにフィルタ
- `getAllMessageToolCalls` のパラメータ化クエリを修正

## [0.6.0] - 2026-04-13

### 追加

- Trail Viewerボタン付きダッシュボードパネルを追加
- ダッシュボードパネルのi18nキーを追加
- C4解析とTrailインポートのステップをリポジトリ名付きでログ出力

### 変更

- "Import JSONL Logs"を"Refresh Trail Data"（リフレッシュアイコン）にリネーム
- "Analyze Workspace"を"Analyze Code"（`symbol-class`アイコン、互換性向上）にリネーム
- `c4Export` / `c4Import` コマンドを削除
- データベースパネルのTrail Viewerアイコンを削除

### 修正

- C4パネルのリポジトリセレクターで全リポジトリを表示するよう修正
- `trail_graphs` マイグレーション結果をディスクに永続化するよう修正

### Trail Core (trail-core)

- `IC4ModelStore` ポートと `fetchC4Model` サービスを導入
- リモート同期を完全洗い替え方式に変更
- `trail_graphs` を `current_graphs` / `release_graphs` に分割
- `daily_costs` のJST境界集計とサイレントエラーを修正

## [0.5.3] - 2026-04-12

### Trail Core (trail-core)

- `src/c4/coverage/` ソースファイルをバージョン管理から除外し CI ビルド失敗を引き起こしていた `.gitignore` パターンを修正

## [0.5.2] - 2026-04-12

### 追加

- `analyzeReleases`: git worktree ベースのリリースファイル・フィーチャー分析
- タスク同期を `release_files`/`release_features` 同期に置き換え
- `/api/trail/releases` エンドポイント追加
- リリースタグ解決のための `resolveReleases` 追加
- `saveTrailGraph` / `getTrailGraph` DB メソッド追加
- トレイルグラフ ID 一覧取得の `getTrailGraphIds` 追加
- インポート結果メッセージに `releasesAnalyzed` カウントを追加

### 変更

- `SyncService` から C4 モデル同期を削除（C4 データは `trail-viewer` が DB 経由で配信）
- `C4Panel` の `saveC4Model` 呼び出しを `getTrailGraphIds` に変更

### 修正

- `analyzeReleases` 実行前に古い worktree をクリーンアップするよう修正
- `importAll` の早期リターンに `releasesAnalyzed` を追加

### Trail Core (trail-core)

- ドメイン層（model, schema, engine, port, reader, usecase）を追加
- `releases`・`release_files`・`release_features`・`trail_graphs`・`release_coverage` テーブルを追加
- `session_costs`/`daily_costs` テーブルを追加し、バッチ処理によりインポート性能を改善

## [0.5.1] - 2026-04-11

### 追加

- Claude メモリファイル管理用 `AiMemoryProvider` による Memory ツリービューを追加
- Memory コマンドと NLS ラベルを追加

### 変更

- Trail アイコンを更新（camel_trail.png）
- Dashboard を 2 階層構造に変更
- DB 日時データを UTC ISO 8601 形式に統一
- コスト分類カラムを追加し、インポート時に分類を実行
- 最終インポート・最終同期をローカルタイムゾーン形式で表示

### 削除

- Git 機能（Changes・Graph・Timeline・SpecDocs パネル）を Anytime Git 拡張に分離

### 修正

- マイグレーション失敗時のエラーログを追加
- syncToSupabase コマンドの実装と同期エラーログを追加
- Trail Viewer のインポートおよび表示に関する複数バグを修正

### Trail Core (trail-core)

- ロケール対応の日時フォーマット用 `formatDate` ユーティリティ
- 日時表示をローカルタイムゾーンに統一

## [0.5.0] - 2026-04-09

### 追加

- リモート同期コマンドと Supabase 接続用 VS Code 設定
- Supabase CSP 設定

### Trail Core (trail-core)

- リモート DB 同期レイヤー（SQLite → Supabase/PostgreSQL）
- セッションコミット統計・コミット解決クエリ
- Analytics フィールド: `totalFilesChanged`・`totalAiAssistedCommits`・`totalSessionDurationMs`

## [0.4.0] - 2026-04-08

### 追加

- SQLite データベースによるトレイルデータ保存（sql.js、sql-asm.js）
- Dashboard パネル（手動 JSONL インポートボタン付き）
- JSONL インポート中のプログレス通知
- Prompts タブ（skills・settings.json 表示）
- Analytics タブ（コスト推定・ツール使用量統計）
- プロンプトファイル読み込み用 Prompts API エンドポイント

### 変更

- ビューア・インポートボタンを Dashboard タイトルバーに移動

### 修正

- JSONL ファイルの再帰的スキャン（サブエージェントセッション含む）
- セッション行の snake_case → camelCase 変換
- 互換性のため FTS5 を LIKE 検索に置換
- sql.js を `__non_webpack_require__` で dist/ から読み込み
- TrailDatabase の初期化をバックグラウンドで実行（アクティベーションブロック回避）
- フィルタドロップダウンで全ブランチ・モデルを保持
- フィルタ変更時の `searchSessions` 呼び出し

### Trail Core (trail-core)

- バージョン同期のみ（コード変更なし）

## [0.3.0] - 2026-04-07

### 追加

- カバレッジファイル監視（デバウンス付き `CoverageWatcher`）
- カバレッジスナップショット履歴永続化（`CoverageHistory`）
- C4 パネルでのカバレッジ読み込み・履歴・差分統合
- C4 ツリープロバイダー（C1-C4 レベルノード）
- ルートノードコンテキストメニューに C4 ビューア
- C4 ツリーのコンテキストメニュー・テストコマンド設定
- `runE2eTest` / `runCoverageTest` コマンド
- アクティベーション時の Claude Code スキル自動インストール
- スタンドアロン C4 ビューアの L1 編集 UI
- マニュアル要素マージ・編集ハンドラ
- モノレポ解析のシステム境界
- 解析プログレスオーバーレイ
- C4 グラフでのマーキー選択・ノードクリック/ダブルクリック

### 変更

- C4 ツールバーアイコンをコンテキストメニューに移動

### 修正

- `restoreSavedModel` での `projectRoot` 設定（カバレッジ読み込み）
- カバレッジ検出のディレクトリ監視（ファイル監視から変更）
- ワークスペース解析の tsconfig.json ピッカー
- analyze コマンドで常にビューアを開くように修正

### Trail Core (trail-core)

- CLI 出力の `--format c4` オプション追加

## [0.2.0] - 2026-04-05

### 追加

- C4 分析時のサーバー自動起動（ユーザー確認付き）
- 共有 TrailLogger ユーティリティ
- C4DataServer（HTTP + WebSocket）の実装
- スタンドアロンビューア（React エントリーポイント + webpack 構成）
- ブラウザでスタンドアロンビューアを自動起動
- C4 モデル永続化と自動読み込み
- C4 Model / DSM タブバー
- DSM キャンバスレンダラー（ヒットテスト付き）
- DSM コマンドとメニュー項目の登録

### 修正

- C4 ツリービューの空パネル登録
- 新規 WebSocket クライアントへの現在データ送信
- ブラウザ起動を初回のみに制限
- バウンダリをオプション扱いに変更

### 変更

- VS Code webview を削除しスタンドアロンビューアのみに変更
- コマンド登録を個別モジュールに分離
- 空 catch ブロックを TrailLogger 出力に置換
- 非ヌルアサーションをガード句に置換

### セキュリティ

- CORS ヘッダー、WebSocket origin チェック、メッセージ型ガードを追加

### テスト

- Jest 基盤セットアップと GitStatusParser テスト追加
- C4DataServer 型ガードテスト追加

### Trail Core (trail-core)

- CLI `--help` と `parseArgs` エクスポート
- EdgeExtractor の O(1) ルックアップ改善
- ReDoS 防止

## [0.1.0] - 2026-04-04

### 追加

- Mermaid C4 パースと graph-core 描画による C4 アーキテクチャ図ビューアパネル
- C4 モデル JSON エクスポートと Mermaid 依存関係エクスポート
- git graph コミット選択時の変更ファイルハイライト
- C4 ビューアでのノードクリックによるファイルオープン
- git リポジトリの自動オープンと C4 レベル切り替え

### 修正

- Mermaid エクスポートに .mmd 拡張子を使用
- C4 tsconfig リストから .vscode-test と .worktrees を除外
- C4 分析時の tsconfig.json 検索上限を 50 に拡大
- C4 ビューアのズーム関数に deltaY を直接渡す
- C4 ホイールズームの webview スクロールキャプチャを防止
- 拡張機能に typescript をバンドルしてモジュール未検出を解決
