# 変更履歴

`@anytime-markdown/web-app` に対するすべての重要な変更をこのファイルに記録します。

フォーマットは [Keep a Changelog](https://keepachangelog.com/) に基づいています。

## [Unreleased]

## [0.62.4] - 2026-12-30

### 変更

- `next` を 16.5.3 へ更新し、Next.js の 2026 年 12 月のセキュリティリリースを取り込みました。

## [0.62.3] - 2026-12-28

### 削除

- トップページから Anytime Trail の「将来対応」欄を削除しました。

### 修正

- GitHub への保存で、ファイルを開いた後に入った他人のコミットを上書きする不具合を直しました。競合の確認画面を出し、上書きを選んだときだけ保存します。
- GitHub に接続した状態でファイルを選ばずに書いた文章が、再読み込みや別のタブを開いたときに消える不具合を直しました。
- GitHub と Google Drive への保存中に加えた編集が、未保存として扱われない不具合を直しました。
- GitHub へ保存した直後にファイルを開き直すと、古い内容が返る不具合を直しました。
- `a<b` のような文字があると、読み込み時に後ろの文章が消えることがあった不具合を直しました。`&lt;b&gt;` のように文字として書いたタグは、文字のまま残ります。
- 保存でコードブロックの中身が書き換わる不具合を直しました。`~~~` で囲んだブロック、内側に短い囲みを含むブロック、閉じていないブロックもコードとして扱います。中身に囲みの行があるブロックは、より長い囲みで保存します。
- 本文に元からあるゼロ幅の文字が、保存で消える不具合を直しました。
- コメントの中の `C:\new` のような `\` と `n` の並びが、開き直すと改行に変わる不具合を直しました。

## [0.62.2] - 2026-12-27

### 変更

- エディタの右クリックの「画面クリア」は、消す前に確認します。

### 修正

- スラッシュコマンドで `/markdownAll` と入力すると、全機能テンプレートが候補に出ます。ウェルカムの文書が案内していましたが、候補に出ませんでした。
- 紙面の Markdown の紹介欄に「ドキュメントの読み込みに失敗しました」と表示される不具合を直しました。同梱のテンプレートを表示します。
- 改行が CRLF の文書で、空行やコードブロックの行に `\` だけの行が表示される不具合を直しました。貼り付けた文字に CR が残る点も直しました。
- エディタで文書を開いたときに、画像の注釈と GIF の設定を読み込んでいなかった不具合を直しました。
- 数式と PlantUML のプレビューを、スクリーンリーダーで扱えるようにしました。数式に名前が付き、PlantUML の読み込みを許可するボタンを操作できます。閲覧専用では、枠からはみ出したプレビューをキーボードでスクロールできます。

## [0.62.1] - 2026-12-26

### 修正

- 本番サイトの `/trail` が <https://trail.anytime-trial.com/> へ転送されず、404 を返していた不具合を直しました。

## [0.62.0] - 2026-12-26

### 追加

- 紙面の Trail の節に、Anytime Trail のビューアの埋め込みを戻しました。表示するのは <https://trail.anytime-trial.com/> です。ビューア、Marketplace、GitHub リポジトリへのボタンも置きました。末尾にもビューアへのリンクがあります。
- `/trail` と `/en/trail` は <https://trail.anytime-trial.com/> へ転送します。

## [0.61.0] - 2026-12-26

### 削除

- 次の画面を削除しました。これらの URL は 404 を返します。
  - Trail ビューア（`/trail`）
  - トレースビューア（`/report/trace`）
  - グラフエディタ（`/graph`）
  - 共起ネットワーク（`/cooccurrence`）
  - 系図（`/diagram`）。Markdown エディタの系図フェンスのプレビューは引き続き使えます。
  - データベースビューア（`/database`）
  - スプレッドシートエディタ（`/sheet`）
- Trail ビューアとトレースビューアが使っていた API を削除しました。対象は `/api/trail`、`/api/trace`、`/api/c4`、`/api/code-graph`、`/api/docs-index`、`/api/defect-risk`、`/api/hotspot`、`/api/temporal-coupling` です。
- press ページから、Trail ビューアの埋め込みと、フッターの `/trail` へのリンクを削除しました。Trail の記事は、Marketplace へリンクします。
- 次の環境変数は使わなくなりました。`NEXT_PUBLIC_SHOW_GRAPH`、`NEXT_PUBLIC_SHOW_DIAGRAM`、`NEXT_PUBLIC_SHOW_SHEET`、`NEXT_PUBLIC_SHOW_UNLIMITED`、`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`。

### 変更

- アーキテクチャのページから、別リポジトリへ移したか削除した Trail・Agent・Database・トレースのパッケージを除きました。3 つの拡張の名前は図に残ります。
- プライバシーのページから、Trail ビューアだけが使っていたバックエンドサービスの記述を除きました。
- press ページの Agent のリンク先を、`anytime-agent` リポジトリに変えました。

### CI/CD

- VS Code 拡張の Marketplace への公開を、個人用アクセストークンから Trusted Publishing（OIDC）に変えました。

## [0.60.0] - 2026-12-26

### 変更

- press ページの写真枠を、新聞の図版の形にしました。細い罫の枠の下に、通しの図番号と写真説明を置きます。Agent のスクリーンショットは網点の印刷写真として見せます。

### 削除

- Trail ビューアのカードと品質指標の API（`/api/trail/quality-metrics`）から、タスク完了率（`taskCompletionRate`）を削除しました。
- アーキテクチャのページの図から、廃止した `tickets-core` と `.tickets/*.md` を削除しました。

### セキュリティ

- 画面モック（screenmock）の枠の中で、通常のリンク以外の要素（イメージマップ、SVG のリンク）からも外部のページへ移動できないようにしました。

## [0.59.0] - 2026-12-22

### 削除

- チケットボードのページ `/tickets` と、専用の API（`/api/tickets`・`/api/github/tickets`）を削除しました。
- C4 図の要素・関係・グループを追加・編集する操作と、その API（`/api/c4/manual-*`）を削除しました。C4 図はコードの解析結果だけを表示します。

## [0.58.3] - 2026-12-21

### セキュリティ

- SSRF 対策で、接続時の IP アドレスを検査するようにしました。DNS rebinding を防ぎます。
- 画像の配信で SVG 内のスクリプトが動かないようにし、文書中の画像リンクの解決を直しました。
- C4 手動編集 API の書き込みに、サーバー側の認証を必須にしました。
- GitHub Contents プロキシを、ほかの GitHub API へ誘導できないようにしました。
- レポート本文のリンクで、先頭に C0 制御文字を置いた `javascript:` を止めるようにしました。
- JSON-LD の内容に含まれる `</script>` で、要素が途中で閉じないようにしました。

### 修正

- Basic 認証の資格情報を最初のコロンで分けるようにしました。`:` を含むパスワードも使えます。
- 文書とレポートの一覧が 1,000 件で打ち切られないようにしました。
- CloudFront からの取得に失敗したとき、S3 から読むようにしました。
- フォルダの上書きとアップロードで、文書と配置が失われないようにしました。アップロードするフォルダ内の隠しファイルは送りません。
- プレイリストの作成が途中で失敗したとき（追加中の通信エラーを含む）、作りかけを残さないようにしました。
- 圧縮応答の中断と cancel を、本文とソケットへ伝えるようにしました。
- Mermaid の解説文の波括弧を、ICU メッセージ向けにエスケープするようにしました。

## [0.58.2] - 2026-12-19

### 変更

- `/architecture` の構成図から Ollama の項目を外しました。

## [0.58.1] - 2026-12-19

### 変更

- アーキテクチャ図から、廃止した `review-agent` を外した。

## [0.58.0] - 2026-11-30

### 追加

- `/docs/edit` で、ファイル単体を既存フォルダまたはルートへアップロードできるようにした（複数選択可・許可した拡張子のみ）。

### 修正

- `/docs/edit` でルート直下へアップロードした Markdown がファイル一覧に出ず、カテゴリへ配置できなかった。

### 変更

- CI: これまで実行されていなかった 13 パッケージのテストを `coverage-remaining` で実行するようにし、CI で実行されないテストを検出するゲートの見落としを塞いだ。
- CI: パス変換のテストを Windows runner でも実行するようにした。
- CI: SonarCloud の `projectVersion` に直近のリリースコミットのバージョンを渡し、新規コードの基準点がリリースごとに進むようにした。

### セキュリティ

- `next` を 16.4.6、`@serwist/next` と `serwist` を 9.5.15 へ更新し、公開済みアドバイザリを解消した。
- `npm audit`（moderate）を解消するため、`hono` 4.13.23・`@hono/node-server` 2.1.11・`qs` 6.17.1・`typescript-eslint` 8.74.0・`eslint-plugin-sonarjs` 4.2.3 へ更新した。`glob`（14.0.6）と `minimatch`（11.0.9。配下の `brace-expansion` は 5.1.2）は overrides で強制した。

## [0.57.1] - 2026-10-25

### 変更

- ランディングページの開発プロセス図にテスト実施の指針を重ねた。自動テストの範囲を先に定義し、検証で定義した範囲をすべて実施し、受け入れ試験を 2 段（① 自動テストの内容確認 ② ユーザーテスト）に分けた。不合格やテストの不足は設計書へ戻す。
- 図の `aria-label` を短くし、詳しい説明は `figcaption` を `aria-describedby` で結ぶようにした。

## [0.57.0] - 2026-10-25

### 追加

- テスト実施状況ページ（`/test-status`）を追加し、ランディングページの奥付からリンクした。全パッケージのユニットテストの実行結果と、テスト実施の指針が定めるテスト手段ごとの実施状況を表示する。データは `npm run data:test-status`（各パッケージの jest `--json` を収集し、CI での実行有無は `ci.yml` から判定）が生成してコミットする静的スナップショットで、表示時に外部通信はしない。実行日時と対象コミットを画面に出し、スナップショットの更新漏れに気づけるようにした。時間切れ・起動失敗・jest 設定なしのパッケージは「実行できなかった」として数え、通過扱いにしない。

### セキュリティ

- `next` を 16.4.3（SVG を扱う Image Optimization API での未認証リモートコード実行）、`dompurify` を 3.4.17、`zod` を 4.6.7 へ更新した（`@serwist/build` が脆弱な 4.6.5 を要求するため overrides でも固定）。overrides で固定している間接依存も `undici` 7.30.1、`body-parser` 2.4.0、`fast-uri` 3.1.9、`ip-address` 10.7.5、`serialize-javascript` 7.1.4 へ更新した。

## [0.56.4] - 2026-10-11

### 変更

- CI: Daily Build Check の axe アクセシビリティ ratchet（`e2e/a11y.spec.ts`）を chromium だけで走らせる。基線 `a11y-baseline.json` は chromium の走査結果に固定された値で、firefox / webkit は別の違反（`select-name` / `aria-prohibited-attr`）を報告し、2026-09-29 以降 daily を赤くし続けていた。build ジョブの timeout を 30 分から 45 分へ上げ、e2e 途中で cancel されないようにした。いずれもリグレッションテストで固定している。

## [0.56.3] - 2026-10-11

### セキュリティ

- `npm audit` で指摘された依存を更新しました: `prosemirror-view` 1.42.6（貼り付け XSS）、`handlebars` 4.7.10、`proxy-addr` 2.0.8、`source-map-js` 1.2.2、`sharp` 0.35.5、`dompurify` 3.4.16。

## [0.56.2] - 2026-10-03

### 変更

- SonarCloud 指摘に対する内部リファクタリング（挙動の変更なし）。アクセシビリティの ratchet を小さな関数へ分割し、NextAuth の `jwt` コールバックの return を 1 か所にまとめ、待たない promise に `void` を明示した。markdown-editor 1.26.1 と graph-core 1.3.3 を取り込む。

## [0.56.1] - 2026-09-29

### 修正

- エディタの `professional` プリセットで見出しが monospace で描画される不具合を修正した（markdown-editor 1.25.2 の取り込み）。

### セキュリティ

- `markdown-it` を 14.3.2 へ更新した（GHSA-253c-mchw-3w2r: `linkify: true` の二次時間経路で大きな入力がイベントループを止める）。

## [0.56.0] - 2026-09-29

### 変更

- press ページの開発プロセス図に、各ループを担うスキル名を記載した。ループ A の見出し下に `anytime-dev-cycle`、ループ C の見出し下に `anytime-dev-retro`、「本番リリース」工程に `production-release` を表示する。ループ C を「健全性・インシデント」から「ふりかえり」へ改名し、ループ A の承認工程を「要件書 / 設計書の承認（人）」へ改めた。図のラベルも新しい名称に追随する。

### 修正

- ランディングページの開発プロセス節の Anytime Agent アイコンを、拡張の現行アイコンへ揃えた。拡張側のアイコン差し替え後も旧画像を参照し続けていた。画像は 24px 表示の DPR 2 相当である 48px で配信する。

### セキュリティ

- overrides の `ip-address` を 10.4.0 から 10.7.2 へ更新し、`undici` 7.30.0 を追加して、CI の audit ゲートで検出された moderate 勧告（GHSA-rpw4-54j3-4h4q / GHSA-2vr4-cq9g-pvrc / GHSA-3wwx-pv8p-q78v）を解消した。どちらも間接依存で、`ip-address` は `express-rate-limit` 経由、`undici` は `wrangler` / `miniflare` 経由。low の esbuild は引き続きゲートに含めない。

## [0.55.0] - 2026-09-28

### 追加

- a11y ゲートを開発サイクルへ組み込んだ。eslint-plugin-jsx-a11y の静的検査を `**/*.tsx` に配線し、E2E では @axe-core/playwright で主要 13 ページを WCAG 2.x A/AA で走査して `e2e/a11y-baseline.json` と ratchet で判定する（増加のみ禁止。`A11Y_UPDATE_BASELINE=1` で基線を縮め、`A11Y_BASELINE_SEED=1` で新ページを取り込む）。

### 変更

- axe 基線の既存違反 92 ノードを 0 にした。press の朱と薄墨をコントラスト 5.2:1 以上へ調整（色相は維持）、MarkdownGuide のトピック一覧のリンクを MUI Link の配色に通し、エディタ本文と graph-viewer のアイコンボタンに aria-label を付けた。
- 読込状態を data-state / aria-busy で同期した（MarkdownViewer / EditBody / GitHubRepoBrowser / TicketsRepoDialog / エディタ読込）。
- グラフの canvas に role=img と aria-label を付けた。

### セキュリティ

- 他者・外部由来の本文（S3 記事の SSR HTML と対話ビューアの本文）に信頼境界属性 `data-untrusted-content` を付与した。境界は本文ノードに限り、ツールバー等の一次者 UI を含めない。

## [0.54.1] - 2026-09-23

### セキュリティ

- mermaid を 11.15.0 から 11.17.2 へ更新した。
- CI と日次ビルドの `npm audit` の閾値を critical から moderate へ上げた。critical 閾値では hono・mermaid・qs などの moderate が素通りしていた。あわせて検出中の 6 件（hono・mermaid・@humanfs/node・qs・postcss-selector-parser）を解消した。残る low の esbuild（Windows の開発サーバ限定、修正版は破壊的更新）はゲートに含めない。

## [0.54.0] - 2026-09-22

### 追加

- `/timeline` のボタン群に「知見」を足し、押すとその場の表示が切り替わるようにした。従来 知見はフィルタの外の常設セクションにあり、同じ内容がフィルタの効く場所と効かない場所の両方に並ぶため、どちらが今の絞り込み結果なのか読み手が判断できなかった。「すべて」は両トラック、「Claude Code」「モデル」はリリースの絞り込み、「知見」は知見の経緯だけを出す。`KindFilter` / `KIND_FILTERS` は `TrackFilter` / `TRACK_FILTERS` へ改名した（「すべて」が「リリース全種別」を指していた頃の名前で、知見が加わった後は種別では言い表せない）。

### 変更

- 知見をテーマの中で新しい順に並べた。同じページのリリース年表が新しい順なので向きが逆になっていた。成果物 `insights.json` の昇順は変えない（再生成で同じ並びになることが目的のデータで、データセットのテストが昇順と突き合わせている）。向きを決めるのは `buildThemeTracks` だけになる。収録範囲は並びが逆でも「古い〜新しい」で出し、段階表示（1 トラック 20 件）は頭から最近の 20 件を出して遡るのが明示操作になった。

### 修正

- 切り替えで他方のトラックの状態が捨てられるのを直した。`{showRelease && ...}` の条件描画はトラックを DOM から消すため、知見側の 4 つの state（カテゴリ絞り込み・テーマの開閉・段階表示）とリリースカードの開閉が切り替えのたびに既定へ戻る一方、親が持つ「影響度 高のみ」だけは生き残り、「スイッチは覚えているのに開いたものは全部忘れる」非対称ができていた。両トラックを常に描き `hidden` で隠す方式へ変えた（`hidden` はアクセシビリティツリーからも外れる）。
- 表示条件を全数マップ `TRACK_VISIBILITY` で決めるようにした。`track !== 'insight'` の否定形は `TrackFilter` へ値を足すとリリース側が既定で真へ倒れ、型検査にもテストにも現れないまま「条件に合うリリースがありません」という実態と違う案内が出る。

## [0.53.0] - 2026-09-22

### 追加

- `/timeline` に知見の経緯トラックを追加した。リリース年表は同じ調査レポートから「リリース」だけを拾っており、リリースに紐づかない知見（運用手法・技術動向・新語彙・エコシステムの変化）はどこにも時系列として残っていなかった。日次 132 本・週次 25 本の全 157 本から 1,011 件を抽出し、正規化して 994 件をテーマ 29 種に束ね、同じページの第 2 トラックとして載せる。リリース年表と同じ派生パイプライン（raw JSON を人が抽出 → スクリプトが決定論的に正規化 → ページが import）に揃えた。実行時にレポート本文を読む案は却下した（docsRoot は web-app と別リポジトリで、本番ランタイムから到達できない）。テーマは固定辞書の id に限り、辞書に無い id は正規化が例外で落とすため、誤字が 1 件だけのテーマを黙って作ることはない。
- リリース年表に 2026-08-08〜09-19 の CLI 44 版（2.1.225〜2.1.278）と 2 モデルを追補した。日次技術調査が 2026-08-07、週次が 2026-08-01 で止まっており、年表は v2.1.224 で途切れていた。年表の欠落は「そのリリースが無かった」ようにしか見えないため、レポート再開を待たず一次情報（公式 changelog と Anthropic のアナウンス）から直接追補した。

### 変更

- リリース年表の一覧を新しい順（上ほど最近）に並べた。従来は最新リリースを見るのに 144 件ぶんスクロールする必要があった。並べ替えは表示側（`groupByMonthDescending`）で行い、生成物 `releases.json` の昇順は変えない（再生成で決まる決定論的な成果物で、`releaseTimelineDataset` のテストが昇順の正規化結果と突き合わせている）。件数バー（`ReleaseCadence`）も昇順のまま残した。横棒グラフは左から右へ時間が流れる読み方が既定のため。

### 修正

- 知見 ID のスラッグ衝突で別の知見が統合されるのを直した。`insightId` は `title.replace(/[^a-z0-9]+/g, '-')` で非 ASCII を落とすため、日本語タイトルの ID は先頭の英字語だけになっていた。同じ日に出た別々の知見がどちらも `2026-04-26-claude-md` になり、`mergeEntries` が警告なしに 1 件へ畳んでいた。実測で 12 個の ID が 15 件の別タイトルを巻き込み、タイトルと要約が別の事実を述べるエントリが公開データに入っていた。README と `mergeEntries` が宣言している統合条件（同じ日・同じタイトル）に合わせて統合キーをタイトル全文へ分離し、表示 ID には常にハッシュを付けた。

## [0.52.0] - 2026-09-21

### 追加

- 系図の画面（`/[locale]/diagram`）を追加した。`diagram-core` / `diagram-viewer` を使う `*.diagram.json` のビューアと編集画面で、`NEXT_PUBLIC_SHOW_DIAGRAM=1` のときだけ Colophon のフッターから辿れる。画面は内部ツールとして `robots: index=false` を宣言しており、旗が無いと「検索には出さないが本番のフッターからは誰でも辿れる」という食い違いを隠す手段が無くなるため、兄弟の画面と同じ形で出し分ける。

### 変更

- report 記事の本文をサーバ側で描画するようにした。本文は `next/dynamic` の `ssr: false` で読み込む vanilla ビューアが描画しており、サーバの返す HTML にはスピナーしか含まれていなかった（本番実測で `/report/<slug>` の可視テキストは 183 文字・`h2` は 0 個で、sitemap 235 URL のうち 199 本＝85% が実質的に空ページ）。既存依存の `marked` で本文 Markdown をサーバ側で HTML 化し（パッケージの追加なし）、対話ビューアが立ち上がるまでの表示として出す。ローカル本番ビルドでの実測は 183 → 10,571 文字、`h2` 0 → 12、リンク 0 → 17。生 HTML は要素化せずエスケープし、`href` / `src` は http・https・mailto と相対のみ許可する（サーバに DOM が無く DOMPurify を動かせないため、サニタイズ対象の木を作らない側で閉じた）。
- 表示に使っていなかった本文 Markdown を RSC ペイロードから外した（記事 1 本で数十 KB）。

### 修正

- SSR 経路が画像の相対パスを解決していなかったのを直した。クライアント取得経路と同じ `transformMarkdownImageUrls` を通す。サーバ HTML の `<img src>` だけが記事 URL 基準で解決されて 404 になり、hydration 後は正しい URL へ差し替わるためブラウザからは気づけなかった。
- URL の空白除去をやめ、ブラウザが位置を問わず無視する tab / LF / CR だけを落として残りは percent-encode する。全空白を落とす実装は `/report/a b` を `/report/ab` へ静かに化けさせていた。
- 本文取得の `catch` がエラーを完全に捨てていたのを直した。静的本文がある画面では失敗が warning 止まりになるため、握り潰すと「本文は出ているが対話ビューアへ一度も昇格していない」状態が痕跡なく恒久化する。キー・経路・stack を添えて出力する。

## [0.51.1] - 2026-09-13

### 修正

- super-linear にバックトラックしていた文字トリム（Sonar S8786）を共通ヘルパー `trimChars` へ置き換えた（共起グラフのエクスポート名、docs の画像 URL、リリースタイムラインの id、Web インポートプロキシのベース URL）。2 文字以上を渡すと例外を投げるので、呼び違いが無言の no-op にならない。
- ノートグラフのフロントマター解析で `to:` / `type:` 行の値境界を `\S` で固定した。
- モーダルダイアログのキーハンドラを `role="dialog"` の paper から `role="presentation"` のバックドロップへ移した。非対話ロールが JSX のキーハンドラを持つ状態（Sonar S6847）を解消しつつ、内側のハンドラが先に ESC を受け取る React の伝播順を保つ。

### Bundled Packages (tickets-core / cms-core)

- `slugifyTitle` のハイフン除去を `/^-+|-+$/g` から走査へ置き換え、チケットのフロントマター配列パーサの要素境界を `\S` で固定した。
- Google Drive の base64url エンコードで、末尾 `=` の除去を `/=+$/` から走査へ置き換えた。

### セキュリティ

- `next` 16.2.12 → 16.3.5。未認証 RCE 2 件（Windows ホストのサーバ、および AVIF 使用時の Image Optimization API。修正版 >= 16.3.3）と、それに紐づく `npm audit` の critical 5 件を解消した。
- `sharp` 0.35.3 → 0.35.4（libheif の脆弱性）、`@xmldom/xmldom` 0.9.10 → 0.9.12、`browserslist` をルートの overrides で 4.28.9 に固定した。patch 更新で直る high 3 件。

## [0.51.0] - 2026-09-05

### 追加

- 検索メタデータをロケールごとに出し分けるようにした。共通 layout の `metadata` 定数を `generateMetadata` へ切り替え、title / description / OpenGraph と JSON-LD の `description`・`inLanguage` が要求ロケールに追従する（従来は日本語ページでも英語メタデータを返していた）。未対応ロケールは `toLocale` で既定へ丸める。
- Press ランディングページ: `meta.title` / `meta.description` を press の i18n リソースへ移設し、トップページが日本語検索クエリに対して日本語メタデータを返すようにした。

### 削除

- `SITE_DESCRIPTION`: ja/en マップ `SITE_DESCRIPTIONS` へ全参照が移り、後方互換エイリアスが参照ゼロのデッドコードになっていたため削除した。

## [0.50.0] - 2026-09-01

### 追加

- `/architecture`: 外部サービス層へ S3・Google Drive を追加し、画面への導線をヘッダへ移した。
- `/architecture`: ノードへブランド・技術アイコンを付与した。ブランドマーク 14 種は simple-icons（CC0-1.0）から必要分のみを生成モジュールへ取り込み（パッケージ全体はバンドルしない）、`currentColor` の `aria-hidden` 装飾として描く。ブランドカラーを使わないため GitHub・Ollama のような暗色マークもダークモードで沈まない。simple-icons からマークが削除された Amazon S3・VS Code は、デザインシステム §8 が既定とする MUI の意味アイコンで代替する。
- Press ランディングページ: GITHUB · トレンドの直下へ街道マップ（travel.anytime-trial.com）の紹介欄を追加した。左は本番サイトの live iframe プレビュー（inert・sandbox 付き）、右は説明と「アプリを開く」CTA。プレビュー先ドメインを CSP の `frame-src` へ追加し、middleware のリグレッションテストで保護している。

### 変更

- `THIRD-PARTY-NOTICES.md` の生成が、各パッケージの `src` 配下の `*.generated.ts` にある `// vendored-from: <pkg>@<version> (<license>) <url>` マーカーを走査するようになった。生成ソースへ取り込んだコード（simple-icons）が、同梱物のライセンス表記から黙って抜け落ちなくなる。

## [0.49.0] - 2026-08-25

### 追加

- システム構成図画面 `/architecture` を追加。anytime-markdown ワークスペースの構成を宣言的モデル（`architectureModel.ts`）からレイヤー帯とフローコネクタで描画する（ja/en 対応）。

### 変更

- Press ページの colophon から `/architecture` へのリンクを追加。

## [0.48.1] - 2026-08-20

### 変更

- Anytime Control の画像を Anytime Trail 拡張と共通のアイコンデザインへ差し替えた。

## [0.48.0] - 2026-08-17

### 追加

- `/timeline` に Claude Code リリース年表ページを追加した。リリースカードとリリース間隔グラフは、`scripts/build-release-timeline.ts` が月次の raw データから生成する正規化済み `releases.json` を読む。ルートは sitemap と robots に登録済み。
- `releases.json` と生成元の raw データの乖離をテストで検知するようにした。

### 変更

- press の Dispatch 欄の年表リンク名称を「Claude Code リリース年表」にした。

### 修正

- マージ前レビューの warn 7 件と、年表コンポーネントのアクセシビリティの穴を塞いだ。

## [0.47.1] - 2026-08-11

### 修正

- GitHub チケット API ルートと `githubAuth` のマージ前レビュー指摘へ対処し、高複雑度関数を分割した。挙動は変えていない。

## [0.47.0] - 2026-08-09

### 変更

- 解析系 API を Trail DB の改名へ追随させた。C4（model / DSM / releases / coverage / complexity / call-hierarchy / file-analysis）・code-graph（query / explain）・hotspot・defect-risk・temporal-coupling・docs-index・Trail の品質指標ルートが、`activity.db` の `activity_` 接頭辞付きテーブルを参照する。
- Trail ビューアのページも同じ改名に追随した。

## [0.46.1] - 2026-08-08

### 変更

- C4 のファイル / 関数解析 API がリリース単位の解析を参照しないようにした。`current` 以外のタグは Supabase への往復より前に空を返すため、廃止済みテーブルのために egress を消費しない。

## [0.46.0] - 2026-08-04

### 追加

- ランディングのロードマップに未掲載だった要件 3 件（実行時呼び出しの追跡・判断品質の自己診断・設計境界と実装構造のドリフト検知）を追加しました。
- 未カバーだった Route Handler と描画エンジンにテストを追加しました。

### 変更

- ロードマップの実装状況を 2026-08-03 時点の実測へ突合しました。
- SonarCloud の coverage 計測スコープを実態へ整合させ、収集されないテストを CI で検出するようにしました。

### 削除

- ランディングのニュース欄 2 件と、それ専用の API（`/api/news`・`/api/news/wsj`）を削除しました。

## [0.45.0] - 2026-08-03

### 追加

- 記法別のロングテール LP を `/markdown` 配下に新設した。
- `/markdown` にサーバー描画の解説・使い方・FAQ を追加した。

### 変更

- ロケールを URL で決定するようにし、英語ページを `/en` 配下へ分離した。
- サイト名とタイトル書式を単一の正へ集約した。
- `robots.txt` と sitemap の公開ルートを 1 つのソースから導出するようにした。

### 修正

- SEO メタデータの不備を修正し、記事のインデックス経路を通した（hreflang が全ロケール `/` を指す・sitemap が page の無いルートを掲載する・canonical が 1 ページ目に固定される）。
- `[locale]` 配下のソフト 404（存在しないルートで HTTP 200 を返す）を解消した。
- ミドルウェアの matcher 除外漏れで 404 になっていた public アセット（`/icon.svg`・`/images/**`）を戻した。
- 解説セクションに `h1` を置き、モーダル表示中に背景がスクロールするのを止めた。
- `press` 系 API の取得失敗を 200 で隠さず 503 で返すようにした。
- `GUARDIAN_API_KEY` の未設定を上流障害として報告しないようにした。
- チケットの `extras` の未知キーが API / RPC 経由で消える問題を修正した。

## [0.44.0] - 2026-08-01

### 変更

- 改名後のエディタパッケージ（`markdown-editor` / `markdown-rich-editor`）と、その新しい subpath 公開面へ追従させた。
- graph-viewer の vanilla UI 部品を `@anytime-markdown/ui-core` へ移行した。

### 削除

- `/mindmap` ページと `mindmap-viewer` パッケージ、およびその配線を削除した。

### 修正

- cooccurrence ページの mount がテーマ・ロケールの stale 値に固まる競合を修正した。
- 絞り込みスライダーの刻みが、可動域が狭いとき 0 になるのを直した。
- 高 DPI で OZ の canvas が右パネルを覆うはみ出しを修正した。

## [0.43.0] - 2026-07-30

### 変更

- チケット画面を `TicketsGateway` 注入へ移行した。データ経路を同抽象へ切り出し、`useTickets` は gateway を受け取る形にした。

### 修正

- press ランディングのプロセス節がスマホ幅でも 2 カラムのままになるのを直した。バリアントの基底宣言をメディアクエリより後ろに書いていたため、同一詳細度で後勝ちし、狭幅の畳み込みが打ち消されていた。

### テスト

- 共起ビューアのパネル高さ配分を実ブラウザで検査する回帰テストを追加した。レスポンシブ検証が幅以外の `@media` で fail-open しないようにした。

## [0.42.0] - 2026-07-22

### 追加

- 共起ネットワークを閲覧できる `/cooccurrence` ページを追加しました。テーマとロケールをライブ反映します（既存の `/graph` は変更していません）。
- ランディングページ（press）の Dispatch 節に `/cooccurrence` へのリンクを追加しました。`/graph`・`/mindmap` と同じ `NEXT_PUBLIC_SHOW_GRAPH` フラグで出し分けます。
- ランディングページの開発プロセス節に、エージェント・VS Code 3 拡張・設計書・プロダクトの関係を示す隊商モチーフの関係図を追加しました。
- チケット詳細・コメント本文中の GitHub `.md`/`.markdown` blob リンクを、Markdown エディタのレビューモード（`/markdown?gh=...&mode=review`）で開くようにしました。未接続時は OAuth サインインへ誘導し、復帰後に自動で再開します。

### 変更

- press: ウィンドウ枠のトラフィックライト配色定数を `constants.ts` へ切り出し、コンポーネント間の重複定義を解消しました。

### 修正

- `fetchFileContent` が GitHub API の非 2xx レスポンスを空文字列として握りつぶしていた問題を修正し、呼び出し元へエラーを伝播して snackbar 表示するようにしました。
- 共起ネットワークの編集: 全クラスタ選択時に未所属語が図から消える問題、完了・失敗した Worker が終了されずスレッドが蓄積する問題、中断した Promise が pending のまま放置される問題、レイアウト失敗とユーザーの明示的中断が区別できない問題、新規作成時に既存ファイルを無確認で切り詰めていた問題を修正しました。

### セキュリティ

- `dompurify` を 3.4.11 から 3.4.12 へ更新し、`npm audit fix` による `js-yaml` / `linkify-it` / `brace-expansion` / `fast-uri` / `body-parser` の更新を適用しました。

## [0.41.0] - 2026-07-19

### 追加

- チケット: 正本ストアの `TicketProvider` 抽象と 2 実装（GitHub Contents / GitHub Issues）を追加しました。呼び出し側は新ルート `/api/tickets` 経由で抽象を使い、version 契約と `TICKETS_PROVIDER` 切替に対応します。
- CI/CD: 自律受入基盤を追加しました。S1 受入ファーム（E2E・視覚回帰・flaky 隔離・台帳記録）、S2 人手枠の機械前処理（IME 合成・印刷 PDF 画素比較・VLM 前処理）、S3 リスクルーティングエンジン（決定論スコア・経路振り分け・受入チケット自動起票・Level Gate）、S4 ローカルカナリア（sandbox tick + vsix Extension Host スモーク）。
- CI/CD: post-commit hook と LINE 片方向 webhook によるチケット返却通知を追加しました。

### 修正

- Supabase egress 削減 第 1 段（TTL キャッシュ・取得行の絞り込み・全期間クランプ）を実施し、超過によるサービス制限に対処しました。
- チケット: 管理対象外 issue のガード・重複 id の巻き戻し・provider キー・dead code 削除を対処しました。
- tickets-viewer: ダークモードで面の昇格が反転していた問題と、モバイルで横スクロールが発生する問題を是正しました。

## [0.40.0] - 2026-07-17

### 変更

- チケット作成 API が `workspace` フィールドを受け取り、`labels` を廃止しました。`assignee` は enum として厳密検証します（`tickets-core` と整合）。
- ランディングページ（press）ナビゲーション: 「Today's News」アンカーを `/tickets` ページへのリンクに差し替えました。

## [0.39.0] - 2026-07-17

### 追加

- `/tickets` ページ: GitHub Contents API 経由で Git チケットリポジトリを操作するチケット管理 UI を追加しました。一覧・作成（担当を agent / user から選択）と、2 段階確認 + sha 楽観ロックによる削除に対応します。
- quality-metrics API が MTTR と TCR（チケットベース）の入力を供給するようになりました。

### 変更

- `transpilePackages` に `section-lock-core` を追加しました（埋め込みエディタのセクションロック対応）。

### 修正

- quality-metrics ルートの `emptyMetrics` に MTTR / TCR を追随させました（メトリクス追加後のリグレッション）。

## [0.38.0] - 2026-07-16

### 追加

- ランディングページに開発プロセスの簡略フロー図セクションを追加（ステップ間の矢印は装飾扱いとし支援技術から隠蔽）。
- ランディングのロードマップ節に項目ごとの実装状況を表示。
- 認証環境変数の実行時バリデーションと認証エラーページを追加。設定不備のデプロイが汎用の「Server error」ではなく読める形で失敗するようにした。

### 変更

- プライバシーポリシー・サービスポリシーをエディタの現行機能に追随させ、外部サービス（Google Drive・GitHub・ログイン・リンクプレビュー・Web ページ取り込み・PlantUML）と実際のブラウザストレージ利用を機能ごとに明記した。
- ランディングの Agent マッピングのスクリーンショットを更新。

### 修正

- ロードマップの「partial」状況ラベルをダークモードでも区別できるようにした。

## [0.37.1] - 2026-07-13

### セキュリティ

- SSRF ガードを初回 URL だけでなくリダイレクトの各ホップに適用するようにしました（CodeQL critical）。`/api/ogp`・`/api/rss`・`/api/trace/file` でリダイレクト追従による遮断ホストへの到達ができなくなります。

### 変更

- アサーションがなく実質何も検証していなかったテストに検証を追加しました。

## [0.37.0] - 2026-07-11

### 追加

- GitHub で開いたときに限りノート網を表示（閲覧専用）。

### 修正

- ノート網の取得失敗を可視化し、tree 解決時にスラッシュを含むブランチ名へ対応（pre-merge レビュー対処）。

## [0.36.0] - 2026-07-11

### 追加

- Google Drive の `?state=` ディープリンクからエディタを起動し、破棄確認ダイアログを追加。
- Google Drive への新規保存を追加。
- OAuth スコープを `repo` に拡大し、プライベートリポジトリを選択可能に。
- Google スコープに `drive.install` を追加。
- 「開く」メニューに「GitHub から開く」項目を追加。

### 変更

- Explorer パネルを廃止し、GitHub 導線をダイアログへ集約。
- NEXT_PUBLIC_ENABLE_GITHUB を廃止し、GitHub 連携を常時有効化。
- Drive の本文読み込みを loadDriveFileIntoEditor へ抽出。

### 修正

- GitHubRepoBrowser の遅延応答が新しいツリーを上書きする不具合を防止。
- 「GitHub に接続しました」がエディタ表示のたびに出る不具合を修正。
- GitHub ログイン検出が Google サインインを誤検知する不具合を修正。
- 旧スコープの残存トークンを検出し再サインインを促すよう修正。
- Drive の開く導線における3件の不具合を修正。

## [0.35.0] - 2026-07-09

### 追加

- Google Picker から Google Drive 上の Markdown を開いて編集し、保存時に競合を検出する。
- `/api/drive/content` 読み書きプロキシと Google Picker ローダ。
- GitHub 保存時のコミットメッセージ入力、および任意のドキュメントソースからの GitHub コミット。
- Google provider への `drive.file` スコープ追加とリフレッシュトークン更新。トークン期限判定・更新レスポンス解析の純粋ヘルパを含む。

### 変更

- GitHub コミットレスポンスを `as` アサーションではなく型ガードで絞り込むよう変更。

### CI/CD

- `verification.db` 検証台帳: `run-verified` ラッパーが検証コマンドを記録し、`generate-test-report` が提出用テスト結果書を生成する。
- スキル参照実在性 lint (`check-skill-refs.mjs`) を `check-skills` ジョブへ連結。
- 構造化簡略化マーカーの `SHORTCUT:` ゲート (`check-shortcut-markers.mjs`)。

## [0.34.1] - 2026-07-02

### 変更

- `/docs` 表示を、report ページと同一の読み取り専用 view 要素（`<anytime-markdown-view>`）で描画するよう統一。

### 修正

- `/api/ogp`・`/api/rss` が使うサーバー側 SSRF ガード（`assertSafeUrl`）と OGP パーサ（`parseOgpHtml`）を、markdown-editor 内部からの deep import（dead code として削除済み）ではなく web-app 内に保持するよう移設し、本番ビルドを復旧。

## [0.34.0] - 2026-06-30

### 変更

- レポート本文を wide measure＋大きめコンテナで広く表示。
- wide レポートレイアウトに伴う MarkdownViewer の調整。

## [0.33.1] - 2026-06-27

### 修正

- Web ページ取り込みが Content Security Policy でブロックされていた問題を修正。プロキシのオリジン（`NEXT_PUBLIC_WEB_IMPORT_PROXY_URL`）を `connect-src` に追加し、ブラウザから mcp-cms-remote の `/fetch` プロキシへ接続できるようにした。

### 変更

- CI/CD: e2e のビジュアルリグレッションテストを Chromium 限定にした（Firefox/WebKit は Linux+Chromium 基準画像を除外）。

## [0.33.0] - 2026-06-27

### 追加

- ブラウザエディタでの Web ページ取り込み: mcp-cms-remote の `/fetch` プロキシ経由で取得し Markdown 化。新規作成は `.md` としてダウンロード。`NEXT_PUBLIC_WEB_IMPORT_PROXY_URL` 設定時に有効。

### 変更

- CI/CD: mcp-cms-remote デプロイワークフローが `WEB_IMPORT_ALLOW_ORIGIN`（リポジトリ変数）を Cloudflare Workers デプロイへ渡し、`/fetch` の CORS 許可リストを制御。

## [0.32.0] - 2026-06-27

### 追加

- ランディングページに Anytime Agent 拡張のセクションを追加。
- Markdown の説明欄に Chrome 拡張のインストールリンクを追加。

### 変更

- ランディングページの Agent セクションのビジュアルを実スクリーンショットに差し替え。

### 削除

- ランディングページから Anytime Trail スキル説明セクションを削除し、Agent セクションの Ollama 連携項目を削除。

## [0.31.3] - 2026-06-24

### 修正

- MV3 のリモートホストコード違反を解消（`widgets.js` の注入を consumer へ委譲）。

## [0.31.2] - 2026-06-23

### 修正

- 狭い表示幅で幅広テーブルを横スクロールできるようにする markdown エディタの修正（table wrapper の描画）を取り込み。

## [0.31.1] - 2026-06-22

### 修正

- ホスト側で `ui-core` の `--am-color-*` テーマ変数を注入（`applyTrailThemeVars`）し、vanilla 化した trail viewer にライト/ダークテーマを反映。`@anytime-markdown/ui-core` を `transpilePackages` に追加。

## [0.31.0] - 2026-06-20

### 追加

- `chart-core` を Next.js の `transpilePackages` に追加し、web-app 上で `anytime-chart` フェンス（折れ線/棒/面/円/散布図/複合/左右2軸）の描画に対応。

### 変更

- markdown-editor / markdown-rich-editor / graph-core の最新変更（anytime-chart 表タブ、本文幅切替 UI、型付きノート関連付け）を取り込み。

## [0.30.0] - 2026-06-17

### 追加

- プライバシーポリシーをエディタ用 `/privacy` と新設 `/privacy/services`（GitHub 連携・Supabase・press/report 外部連携・アナリティクスを対象）に分離。両者の相互リンク、ランディングフッターのリンク、sitemap エントリを追加。

### 変更

- next-intl のメッセージ構築を単一源（`i18n/messages.ts`）に一元化し、サーバー設定とクライアント provider の双方が参照する形にして名前空間ドリフトを防止。
- 狭幅でもグローバルナビをハンバーガーに畳まず常時アイコン表示に。

### 修正

- クライアント側 i18n に `PrivacyServices` 名前空間が欠落し、`/privacy`・`/privacy/services` でランタイム `MISSING_MESSAGE` になる回帰を修正。

## [0.29.0] - 2026-06-13

### 追加

- `/report` ドキュメント表示向けに read-only 最小 Web Component（`anytime-markdown-view`）経路を追加。

### 変更

- markdown レンダリングを `anytime-markdown-view` Web Component 経由に切替。
- ランディング / VS Code ページのロゴを camel ブランディングに変更。

## [0.28.1] - 2026-06-13

### 変更

- TypeScript を 6.0.3 へアップグレード。
- SonarCloud 指摘を解消（S2004 / S6478 / S4325）。
- vendored tsconfig の `paths` を `alias.cjs` 由来へ同期し `next build` を安定化。
- CI (Sonar): SQLite DDL の PL/SQL 誤検知を避けるため `.sql` ファイルを解析対象から除外。
- Docker: npm global を user 配下へ移し CLI の自動更新を可能化。

### 修正

- C4 モデル route で unknown 型の DB 値を安全に文字列化するよう修正（SonarCloud S6551）。
- CI: daily-build の markdown-core テスト参照をパッケージ改名後の `viewer`/`rich` へ更新（回帰修正）。

## [0.28.0] - 2026-06-12

### 変更

- React-free 化したエディタコア（markdown-editor / markdown-rich-editor）と vanilla 版 spreadsheet viewer を取り込み。
- `next-env.d.ts` を Next 生成の types パスへ同期。
- ローカル Docker イメージに `jq` を追加。

### 修正

- エディタ設定の言語切替が反映されない問題を修正（locale 連動キーで remount）。
- footnote e2e を現行 vanilla セレクタへ更新。
- perf-baseline の TrailViewer タブ待機を 30s へ延長。

## [0.27.4] - 2026-06-08

### 変更

- エディタコアの MUI 非依存テーマシーム（`ThemeModeContext` / `ui/GlobalStyle`）へ追随。
- `@playwright/test` を 1.58.2 → 1.60.0 へ更新し、ビジュアルリグレッションの基準を再整備。

### 修正

- database ページで `themeMode` を `DatabaseEditor` へ受け渡すよう修正。

## [0.27.3] - 2026-06-03

### 変更

- フレームワーク非依存の `@anytime-markdown/markdown-engine` パッケージを Turbopack / webpack の alias 経由で配線。
- `Providers` で共有の `applyEditorThemeCssVars` インジェクタを採用し、インラインのテーマ CSS 変数ロジックを削除。

## [0.27.2] - 2026-05-31

### 変更

- vendored Tiptap v3.20.0 エディタコア（`@anytime-markdown/markdown-editor` / `markdown-rich-editor`）を採用。Web エディタは `@tiptap/*` npm パッケージに依存しなくなった。
- 分離したリッチコードブロッククラスタ向けに `RichMarkdownEditorPage` を配線。
- SonarCloud S1874 非推奨 API の移行と S3358 ネスト三項演算子の修正。機能変更なし。

## [0.27.1] - 2026-05-27

### 変更

- SonarCloud S1874 非推奨 API の移行と S3358 ネスト三項演算子の修正。機能変更なし。

## [0.27.0] - 2026-05-24

### 追加

- per-repo コードグラフ選択を viewer に配線（リポジトリ正規化 Phase G）
- ランディングフッターに mindmap viewer へのリンクを追加
- graph-embed デバッグページ（Web Component）を追加し、minimap / 折りたたみ / ノード移動のトグルを有効化

### 変更

- trail API ルートが `repo_id` / `release_id` を解決するよう変更
- `graph-embed` パッケージを `mindmap-viewer` にリネーム、npm scope を `@anytime-trial` に変更

### 修正

- `trail_repos` の embed の曖昧性を解消（`!repo_id`、`vscode-trail-extension` と共通の回帰修正）

## [0.26.5] - 2026-05-21

### 変更

- `web-app` 全体の SonarCloud 指摘を解消（S6478 コンポーネント定義・S3358 ネスト三項演算子・S4624・S7776 ほか）
- `trace-core`: `parse/callTree`・`parse/loader` の SonarCloud 指摘を解消（S7772/S7786/S7755）

## [0.26.4] - 2026-05-20

### 変更

- `/api/c4/hotspot` ルートをリファクタリング: コミット・ツール呼び出し集計処理をヘルパー関数に抽出し認知的複雑度を削減 (S3776)
- `/api/c4/call-hierarchy` ルートをリファクタリング: `validateParams`/`findTargetNode` ヘルパーを抽出 (S3776)
- API ルート（`trail`、`weather`、`spotify`、`c4`、`news/wsj`、`github-trending`、`press-*`、`oembed`、`ogp`）および lib ユーティリティ（`reportUtils`、`supabase-env`、`api-helpers`、`reportClient`）のユニットテストカバレッジを拡充

### 修正

- HTTPS 環境で `NEXT_LOCALE` Cookie に `Secure` 属性を付与するよう修正

### セキュリティ

- Supabase RLS 権限分離: `anon` ロールを `SELECT` 専用に制限し、書き込みをすべて `service_role` 経由に変更
- `hono`、`mermaid`、`next-intl`、`ws` をバンプし moderate CVE 4 件を修正

## [0.26.3] - 2026-05-17

### 変更

- バージョンアップのみ (0.26.2 から機能変更なし)

## [0.26.2] - 2026-05-16

### 変更

- `@anytime-markdown/graph-core` を `devDependencies` に移動（ビルド時のみ利用）
- 未使用の `@anytime-markdown/spreadsheet-core` 依存を削除

## [0.26.1] - 2026-05-08

### 修正

- Auth.js に `trustHost: true` を追加し、Netlify 上での「server configuration」エラーを解消（Vercel/Cloudflare 以外の環境では自動信頼検知が効かない）
- `/api/c4/complexity` を `get_complexity_tool_summary` Supabase RPC に切り替え、OOM 起因の 502 を解消（`tool_calls` JSON に `old_string`/`content` などの大容量フィールドが含まれ Netlify 関数のメモリを枯渇させていた）
- `get_complexity_tool_summary` Postgres 関数をスキーマに追加（ツール名とファイルパスのみを DB 側で展開して返す）

## [0.26.0] - 2026-05-08

### 追加

- `/database` ルート: ブラウザ上で `SqlJsAdapter` を使った SQLite ファイル閲覧画面を追加

### 修正

- defect-risk・hotspot overlay が web-app でも正しく動作するよう修正
- Masthead で SSR/CSR 時刻ズレによるハイドレーションエラーを修正
- `/api/c4/complexity` の Supabase クエリをページネーション化してレスポンスサイズ超過を回避
- Materialized View の refresh 関数を `SECURITY DEFINER` 化し、初回は非 CONCURRENT 実行に変更

### セキュリティ

- `file_analysis` / `function_analysis` などの Supabase テーブルに RLS ポリシーを追加

## [0.25.0] - 2026-05-06

### 追加

- C4 Model ビューアにドキュメントリンクポップアップを追加
- file / function analysis の Supabase 同期と REST ルートを追加

### 修正

- markdown ポップアップの背景色を他のポップアップに統一

### セキュリティ

- CodeQL 検出の remote-property-injection / log-injection を修正

### パフォーマンス

- `/trail` の `next/dynamic` に loading Skeleton を追加（CLS 対策）
- `analyze` スクリプトを Turbopack `experimental-analyze` に切替
- Trail viewer のパフォーマンス計測ベースライン用ツールを追加

### 変更

- prefetch 効果計測用 Playwright spec を追加

## [0.24.0] - 2026-05-04

### 追加

- C4 要素間シーケンス表示用 `/api/c4/sequence` ルートを追加
- `/api/c4/coverage`・`/api/code-graph` に release フィルタ対応
- `/api/c4/model` から `featureMatrix` を返却
- `/api/docs-index` に `repo` パラメータ対応を追加

### 修正

- `/api/c4/coverage` が `repo` クエリパラメータを受け取るよう修正
- 不要な型アサーションを削除（Sonar S4325）
- 配列インデックスキーを安定した複合キーに置換（Sonar S6479）
- リテラルパターンの `replace` を `replaceAll` に置換（Sonar S7781）

### 変更

- trail/search・temporal-coupling・docs-index API ハンドラからヘルパーを抽出（Sonar S3776）
- `window.localStorage` を `globalThis.localStorage` に置換（Sonar S7764）

## [0.23.0] - 2026-05-03

### 追加

- Trace Viewer ページと API ルート（`/report/trace/[file]`）
- `trace-core` と `trace-viewer` パッケージ依存を追加

## [0.22.0] - 2026-05-02

### 変更

- Press ページのスキルセクションに anytime-note 機能の詳細説明を追加
- Press ページのセクション見出しを変更（行動 → メッセージ、メッセージ → モデル）
- Activity・Messages・Model タブの説明を実際の機能内容に合わせて更新
- Press ページに将来対応ロードマップセクションを追加（未来像コンセプト）

## [0.21.0] - 2026-04-28

### 追加

- Press ページの視覚表現を拡張（パララックス caravan、oasis 表示タイミング、seasonal vignette 調整）

### 変更

- 重複削減と保守性向上のため Press 向け共通ユーティリティをリファクタリング

### 修正

- Press ページのレスポンシブ崩れ・表示回帰を修正（ブレークポイント、アイコンサイズ、ダークモード camel 表示）
- WSJ RSS 解析の文字列処理を見直し、Sonar のエスケープ推奨に対応
- docs-index の frontmatter 解析を強化し、正規表現バックトラッキング Hotspot を回避

## [0.20.1] - 2026-04-26

### 修正

- Press ページの WSJ ニュース記事を最大3件に制限
- ≤880px 時に最新レポートセクションを縦積みに変更
- Anytime Trail タイトルを全幅トップに配置し、埋め込みとリストを横並びに
- ビューポート幅に関係なく briefing の verdict を description の下に配置
- briefing モバイルレイアウトのブレークポイントを 600px から 880px に拡張
- モバイル時の 2〜3列目トレンドカラムに上部パディングを追加
- ≤880px 時にニュースセクションヘッダーを縦積みに変更
- モバイル briefing 番号カラムを 56px から 24px に縮小
- モバイル briefing のカラム間隔を 18px から 10px に縮小
- モバイル briefing リストの行間をNewspaper スタイルに合わせて詰める
- ≤600px 時に shipped バッジを description の下に移動
- Press dispatch セクションから №/DISPATCH ラベルと filed タイムスタンプを削除
- ≤560px 時に縦積みされる docs カテゴリカラム間に上マージンを追加
- SVG sun サークルおよび camel パスを固定サイズ CSS 要素に置換し、狭いビューポートでの潰れを防止
- `.caravan svg` セレクタが広すぎて camel SVG が 0px に潰れる問題を修正

## [0.20.0] - 2026-04-26

### 追加

- Masthead に水墨画風 seasonal vignette を追加（決定論的日次シードで毎日変化）
- Masthead エディション行に二十四節気を表示
- Masthead エディション日付に和風月名を表示（JA ロケール）
- Masthead エディション日付の日・年を漢数字に変換（JA ロケール）
- 漢数字変換に大字（壱弐参肆伍陸漆捌玖拾）を使用
- Masthead に十二支の刻を表示（朝刊から変更、JA ロケール）
- Press ページに GitHub トレンドセクション（日次・週次・月次トップ5）を追加
- Press ページに最新の日次・週次レポートセクションを追加
- CMS レイアウトデータを使用した Docs セクションを Press ページに追加
- Masthead ナビに `#news` アンカーリンクを追加
- Masthead のエディション日付を動的化（常に今日の日付を表示）

### 変更

- ニュースソースを The Guardian API に戻した
- `PressDocsSection` をコロフォン形式のフラットリストにリデザイン
- Press ページのセクション順を変更
- `/docs/edit` を復元し、ミドルウェアのリダイレクト先を `/docs/view` に更新

### 修正

- `docs/view` パンくずリストのリンク先をホームに修正
- Press レポートのカテゴリフィルタを `includes` マッチに修正
- `pressDocs` リンクのフォントを `font-body` に変更（他セクションと統一）
- `pressDocs` アイテムのフォントサイズを `fs-body`（16px）に拡大
- ニュースセクション見出しを「本日のニュース」/「Today's News」に変更
- newsfront セクションアンカーに `scroll-margin-top` を追加

## [0.19.0] - 2026-04-26

### 追加

- `LandingHeader` にテーマトグルボタンを追加

### 変更

- `LandingHeader` のロケール `ToggleButtonGroup` をコンパクトなトグルボタンに変更
- `/docs`・`/docs/view`・`/docs/edit`・`/report`・`/report/[slug]`・`/privacy` から `SiteFooter` を削除

## [0.18.0] - 2026-04-25

### 追加

- ランディングページ（Press）をトップルート（`/`）に昇格し、`/press` → `/` にリダイレクト
- Press ページ構成: Masthead、Headline、Dispatch、Briefing（Trail Viewer + Markdown Viewer 埋め込み）、PullQuote、Ticker、CtaStrip、Colophon
- `next/font` 遊明朝風フォント（Yuji Boku）でルビ付きの日本語ヘッドラインタイトル
- Masthead にロケールトグル（EN / JA）を追加
- スクロール連動プログレスルールインジケーターを追加
- Headline aside メタ情報に web-app バージョンを動的表示
- Press ページ用の robots・sitemap エントリを追加
- フォント統合: Bodoni Moda、Shippori Mincho、Yuji Boku、JetBrains Mono

### 変更

- `/press` をトップページに昇格し、全 Press レイアウトをトップで提供
- Anytime Trail LP の利点テキストを「構造可視化 / 動作可視化 / 品質可視化」フレームで刷新

## [0.17.0] - 2026-04-24

### 追加

- SSRF ガードと RSS 発見用 `rawHtml` レスポンスを備えた `/api/ogp` ルートを追加
- Twitter 埋め込み用の `/api/oembed` ルートを追加
- `fetchRss` プロバイダ実装付きの `/api/rss` ルートを追加
- Web クライアント向けに `EmbedProvidersBoundary` 経由で埋め込みプロバイダを注入
- CSP `frame-src` に埋め込みプロバイダドメイン（YouTube / Figma / Spotify / Twitter / Drawio）を追加
- ブラウザタブのファビコンをブランドロゴに変更

### 変更

- 埋め込み / OGP サムネイル表示のため CSP `img-src` ですべての HTTPS 画像を許可
- セキュリティ修正のため Next.js を 16.2.3 → 16.2.4 に更新

### 修正

- ESLint の import-sort 警告と非ヌルアサーションを修正

## [0.16.0] - 2026-04-23

### 追加

- `/graph` ページに `LandingHeader` を追加
- スプレッドシートエディタ用 `/sheet` ページを追加（`NEXT_PUBLIC_SHOW_SHEET` フィーチャーフラグ）
- テーマ対応スクロールバースタイルを追加（ダーク: amber / ライト: ink）

### 変更

- ランディングヘッダーのロゴを Anytime Trail ワードマークに変更
- MUI テーマパレットを拡張: `data-theme` 属性・sumi-e 見出しボーダー
- `/sheet` ページを `InMemoryWorkbookAdapter` に切り替え
- テストファイルの TypeScript エラー 73 件を解消

## [0.15.2] - 2026-04-19

### 追加

- ランディングページの Trail Viewer 埋め込み直下に Trail Viewer CTA リンクボタンを追加
- ランディングページの Markdown Preview 直下に Markdown Editor CTA リンクボタンを追加
- `/markdown` エディタページに `LandingHeader` を追加

### 変更

- Trail・Markdown セクションのコンテナ幅を `md` に統一（"Why Camel" セクションに合わせる）
- Markdown Preview の高さを Trail Viewer 埋め込みに合わせる（`clamp(320px, 40vh, 550px)`）
- Markdown Preview セクション上部の余白を縮小
- Markdown エディタのツールバーからホームアイコンを削除（LandingHeader で代替）

### 修正

- GA4 データ収集のため CSP `connect-src` に `region1.google-analytics.com` を追加
- SEO メタデータ改善: `/trail`・`/report` を sitemap に追加、description を英語のみに統一、`openGraph.url` を設定
- SEO description に「ハーネスエンジニアリング」キーワードを追加

## [0.15.1] - 2026-04-19

### 変更

- Hero 背景画像を PNG から WebP に変換し、`next/image` を使用してパフォーマンスを改善

## [0.15.0] - 2026-04-19

### 追加

- ランディングページのライト／ダークモード Hero にラクダをテーマにした背景画像を追加
- ランディングページに「Why Camel?」セクションを追加
- Spotify・YouTube プレイリストページを追加（`/spotify`、`/playlist`）
- Spotify・YouTube API ルートを追加（`/api/spotify/*`、`/api/youtube/*`）
- DORA メトリクス可視化のための品質メトリクス API ルートを追加（`/api/trail/quality-metrics`）
- Spotify ライブラリ（`src/lib/spotify.ts`）と YouTube ライブラリ（`src/lib/youtube.ts`）を追加

### 変更

- ライトモード Hero オーバーレイを強化してテキストの視認性を改善
- VS Code ページ（`VsCodeBody`）のレイアウトとコンテンツを更新

## [0.14.1] - 2026-04-18

### 追加

- ランディングページの trail3 セクション直下にインタラクティブな TrailViewer（600px）を埋め込み
- ランディングページの trail4 セクション直下にブラウザフレーム付き TrailViewer を埋め込み
- ランディングページの MarkdownViewer を macOS 風ウィンドウ枠でラップ

### 変更

- MarkdownViewer の高さを動的計算から固定 500px に変更

## [0.14.0] - 2026-04-18

### 追加

- ランディングページの Trail セクションに AI エージェント監視フレーミングを追加
- ランディングページのセクションタイトルに拡張機能アイコンを表示
- Markdown 機能に「インスタント 3 モード切り替え」を追加

### 変更

- ランディングページのセクション順を変更 — Trail 先頭、Markdown 後続
- ナビゲーション項目の順序変更 — Analytics / Report / Docs / Graph
- オンラインエディタリンクをヘッダーへ移動（ヒーロー/CTA から削除）
- Trail 機能の説明を改訂: Code Mapping、Real-time Visualization、Traceability、Visual AI Briefing
- Markdown 機能の利点を並び替え — プレビュー → 自動ロック → 3 モード
- ヒーロー説明文を AI フレーミングを含む単一の流れに整理

## [0.13.0] - 2026-04-13

### 追加

- 共有 `IC4ModelStore` によるマルチリポジトリC4モデルサポートを追加
- SQLiteからリリースDSMを提供する `/api/c4/dsm` エンドポイントを追加

### 変更

- `TrailViewer` を `useTrailDataSource` HTTPパスで統合
- `C4Viewer` を `useC4DataSource` で統合
- 未使用の `/c4model` ページとレガシー `/api/c4model` ルートを削除
- DSMパイプラインから `c4Matrix` を削除

### 修正

- `/api/c4/*` ルートの動的レンダリングを強制するよう修正
- APIルートで `NEXT_PUBLIC_` Supabase環境変数へのフォールバックを追加
- C4タブをリリース読み込み完了後に表示するよう修正（`c4Model` 依存を解消）
- `TrailViewerCore` に常に `c4` propを渡すよう修正（拡張機能との動作統一）
- 解析後にDSMビルドをトリガーし、クエリを `/api/c4/dsm` に渡すよう修正
- フェッチ失敗または204レスポンス時にC4/DSM/Coverageの状態をリセット
- `/api/c4/dsm?release=current` でSQLiteの `current_graphs` にフォールバック

## [0.12.4] - 2026-04-12

### 修正

- `trail-core/src/c4/coverage/` ソースファイルをバージョン管理から除外し CI ビルド失敗を引き起こしていた `.gitignore` パターンを修正

## [0.12.3] - 2026-04-12

### 追加

- `/api/c4model` エンドポイントを使用した trail viewer ページへの C4 タブ追加
- ヘッダーナビの日本語翻訳を追加
- `TrailViewerCore` へのリリースデータ受け渡しを追加

### 変更

- ヘッダーナビから C4 Model リンクを削除し、Trail を Analytics にリネーム

## [0.12.2] - 2026-04-11

### 変更

- useCanvasInteraction・GraphEditor・GraphCanvas・useDataMapping の認知的複雑度を低減（SonarCloud S3776）
- SonarCloud 修正: Number.parseInt を使用（S7773）、replaceAll を使用（S7781）、ソートに localeCompare を使用（S2871）、オプショナルチェイン（S6582）、重複ドラッグカーソル分岐を統合（S1871）、不要な代入削除（S1854）

## [0.12.1] - 2026-04-09

### 追加

- ランディングページヘッダーに Trail ナビゲーションリンクを追加

## [0.12.0] - 2026-04-08

### 追加

- Trail API ルート（`/api/trail/*`）セッションデータ用
- `/trail` ページ（Claude Code 会話トレース表示）

### 修正

- trail-viewer 統合時の Turbopack ビルドエラー

## [0.11.0] - 2026-04-07

### 追加

- E2E カバレッジ収集（V8 → Istanbul レポーター）
- `/api/c4model` エンドポイント（GitHub ドキュメントリポジトリから c4-model.json を取得）
- `/api/docs/github-content` エンドポイント（GitHub ソースのドキュメント表示）
- C4 Viewer のドキュメントリンクを GitHub ではなく `/docs/view` で表示

### 変更

- `/modeling` ルートを `/c4model` にリネーム
- `DOCS_GITHUB_REPO` / `NEXT_PUBLIC_DOCS_GITHUB_REPO` をサーバーサイドの単一環境変数に統合

### 修正

- SonarCloud 指摘事項（S1854, S6557, S4624, S6481, S3358, S6582）
- ペースト時の HTML サニタイズ（セキュリティ）
- C4DataServer HTTP エンドポイントのレート制限

## [0.10.1] - 2026-04-05

### 追加

- ランディングページをツインプロダクト（md / md2）レイアウトに再構成
- md2 のスキルベース指示説明を追加
- エディタツールバーにホームロゴリンクを追加

### 修正

- 初期データ取得時の 204 No Content ハンドリング

### 変更

- C4 ビューアの共有コンポーネントを graph-core パッケージに抽出
- web-app のリモートデータソースを削除しスタンドアロンビューアのみに変更

### アクセシビリティ

- DSM/Graph キャンバスにキーボードナビゲーションと ARIA を追加
- コントラスト比を WCAG AA 4.5:1 に修正
- 分割バーにキーボードリサイズと ARIA を追加
- ボタンに aria-pressed、接続ステータスに aria-live を追加

## [0.10.0] - 2026-04-04

### 追加

- C4 アーキテクチャ図ビューアとグラフ可視化を備えたモデリングページ
- graph-core による C4 モデル描画用 C4Viewer コンポーネント
- Cytoscape.js 統合: デモ、エディタ、ビューアページとハブナビゲーション
- グラフエディタツールバーに .graph ファイルインポート
- /modeling ページ用 LandingHeader コンポーネント
- /modeling 初期表示時のデフォルト C4 ダイアグラム読み込み

### 変更

- /trail ルートを /modeling にリネーム

### 修正

- ロゴ画像パスを /help/ から /images/ に更新
- ロケール固有の .md が見つからない場合に非ロケール版にフォールバック
- web-app 全体の ESLint 警告を解消
- refs によるビューポート/ディスパッチで C4 ホイールズームを安定化

## [0.9.3] - 2026-04-01

### 修正

- Turbopack の動的インポート解決失敗によるランディングページのクラッシュ（Something went wrong）を修正
- LocaleProvider でサーバー/クライアント間のロケール不一致による React 19 ハイドレーションミスマッチを修正

## [0.9.2] - 2026-04-01

### 変更

- Next.js 15.5.14 → 16.1.7 にアップグレード（Turbopack がデフォルトバンドラー）
- Turbopack 用 .md ファイルローダー設定を追加
- next.config.ts から非推奨の eslint 設定を削除
- GraphEditor にパスハイライト、ノードフィルタ、フィルタパネルを統合
- useDataMapping フックと DetailPanel コンポーネントを追加

### セキュリティ

- CVE-2026-27980 対応で next を 16.1.7 にアップグレード
- SNYK-JS-AUTHCORE-13744119 対応で @auth/core 0.41.1 オーバーライドを追加
- 画像ダウンロード時のパス走査防止を追加

## [0.9.1] - 2026-03-30

### 変更
- レイアウトの余白調整と未使用ナビゲーションの削除

## [0.9.0] - 2026-03-29

### 追加
- Cloudflare Pages ビルドサポート（ビルド時 ESLint スキップ）

### 変更
- CI: ジョブタイムアウトを 30 分から 45 分に延長
- CI: daily-build.yml の actions/setup-node を v5 → v6 に統一
- CI: develop push の tsc/ESLint を復元

## [0.8.5] - 2026-03-28

### 変更
- ヘルプファイルのテンプレートアセット名を更新
- CI: Node.js 22 → 24 LTS へアップグレード、actions/setup-node v5 → v6
- CI: Netlify デプロイチェックジョブと `netlify.toml` を追加

### 修正
- npm audit fix: brace-expansion および path-to-regexp の脆弱性を解消

## [0.8.4] - 2026-03-28

### 追加
- レポートブログページ: S3 からの Markdown 取得・表示（一覧・詳細ページ）
- `MarkdownViewer` コンポーネント: フロントマター解析・パンくずリスト対応
- ナビゲーションにレポートリンクを常時表示、Graph/Report リンクは環境変数でトグル
- S3 クライアント初期化を `cms-core` を使用するようリファクタ

### 修正
- テーマプロバイダの SSR ハイドレーションミスマッチを解消
- 複数コンポーネントの SonarCloud 指摘修正（GraphCanvas、PropertyPanel、ToolBar、graphStorage 等）

### セキュリティ
- handlebars を 4.7.9 に更新（CVE-2026-33916 対応）

## [0.8.3] - 2026-03-27

### 修正
- MCP: tsx 互換性のためトップレベル await を async main でラップ

## [0.8.2] - 2026-03-25

### 修正
- Next.js バージョン不一致の防止

## [0.8.1] - 2026-03-25

### 変更
- Next.js を 15.5.14 に更新（セキュリティ修正）
- @modelcontextprotocol/sdk を 1.27.1 に更新（セキュリティ修正）

### 修正
- Next.js 15.5.14 互換性のためのテスト型エラーを修正

## [0.8.0] - 2026-03-25

### 追加
- MCP Server: 7つのツールを備えた `mcp-markdown` パッケージ（read/write、outline、section、sanitize、diff）

### 変更
- `editor-core` パッケージを `markdown-core` に名称変更

## [0.7.7] - 2026-03-23

### 変更
- CI: publish ジョブで CI ジョブの VSIX アーティファクトを再利用（重複ビルドの排除）
- CI: publish 時に VSIX を添付した GitHub Release を自動作成
- CI: ローカルと CI で一貫した Node.js バージョンのため `.node-version` ファイルを使用
- CI: 一貫した改行コードのため `.gitattributes` を追加（`eol=lf`）
- CI: デイリービルドのスケジュールを JST 5:00 に変更

## [0.7.6] - 2026-03-22

### 追加
- /docs/view ページにドキュメントタイトル付きパンくずナビゲーションを追加
- next-auth v5 (Auth.js) への移行と型安全なセッション処理

### 修正
- Web サイトのアクセシビリティ: コントラスト比、アイコンの aria-hidden、InlineEditField のキーボードサポート
- デッドコードの削除（LandingPage/LandingBody）、デバッグ用 console.warn の削除、globalThis の使用箇所を修正
- CTA ボタンを共有 VsCodeCtaButtons コンポーネントに抽出
- Hero 見出し構造の簡素化（span 子要素を持つ単一の h1）

## [0.7.5] - 2026-03-22

### 変更
- ランディングページのヒーローテキストを「AI と協力して」に変更
- VS Code ランディングページの Benefits セクションにワイド画面向け maxWidth 制約を追加

### 修正
- VS Code ランディングページで二重スクロールバーが表示される問題を修正

## [0.7.4] - 2026-03-22

### 修正
- middleware.ts の config.matcher で String.raw を使用すると Next.js ビルドが失敗する問題を修正
- SiteFooter から VS Code リンクが消失していた問題を修正
- e2e テストのランディングページ待機ロケーターを修正

## [0.7.3] - 2026-03-22

### 追加
- VS Code 拡張機能のランディングページ（/vscode）を追加（効果・機能一覧・Marketplace リンク）
- トップページと VS Code ページの相互ナビゲーションリンク
- プライバシーポリシーをエディタ機能に特化した内容に更新
- /docs/edit ページを本番環境で非表示にする NEXT_PUBLIC_ENABLE_DOCS_EDIT フラグ

### 変更
- ランディングページのヒーローセクションからエディタを開くボタンを削除
- docs/view のブロック要素を左寄せに変更
- フッターの VS Code リンクを Marketplace から /vscode ページに変更
- SonarQube 残存 CODE_SMELL を追加修正（S2681, S6479, S3358, S6478, S4624 等）

### 修正
- ファイルリスト言語バッジの英語版判定を .en.md サフィックスに修正
- commentHelpers の String.raw バッククォート競合を修正
- Firefox CI e2e テストに GPU 無効化と xvfb-run を追加

## [0.7.2] - 2026-03-22

### 変更
- TypeScript ターゲットを ES2023 にアップグレードし findLast 等のモダン API を使用 (S7750)
- SonarQube 残存 CODE_SMELL を追加修正

### 修正
- docs アップロード UI でファイル名の表示が正しく動作しない問題を修正
- Firefox CI e2e テストのクラッシュを解消

## [0.7.1] - 2026-03-22

### 追加
- /docs/view: ロケール対応言語切替（.ja.md/.en.md を自動検出、フォルダキー対応）
- /docs/edit: フォルダ D&D 改善（全ファイル展開ではなくフォルダ名 1 つで表示）
- /docs/edit: フォルダアップロード時の上書き確認ダイアログ
- /docs/edit: フォルダ一覧表示に言語バッジ（JA/EN）

## [0.7.0] - 2026-03-21

### 追加
- /screenshot スラッシュコマンド（Web 版のみ）
- ランディングページ: Markdown ドキュメント表示、フォントサイズ切替アイコン
- CMS ファイル一覧に日英 md ペアの JA/EN バッジ表示

### 変更
- ランディングページ: feature cards セクション削除、Markdown 表示に置換

## [0.6.4] - 2026-03-20

### 追加
- CI にバンドルサイズレポートを追加（daily-build + PR）

### 変更
- ExplorerPanel を小コンポーネント・フックに分割

### 修正
- E2E テストを UI 変更に追従（設定パネル、Edit ボタンセレクタ）
- ローカル E2E テストにリトライを追加（Firefox フレーキー対策）

## [0.6.3] - 2026-03-20

### セキュリティ
- sonarcloud ジョブに permissions を追加（最小権限原則、CodeQL CWE-275）

### 変更
- publish ワークフローに SonarCloud スキャン・coverage 連携を追加
- e2e テストを expect ベース待機に変更（CI フレーキーテスト解消）

## [0.6.2] - 2026-03-20

### 変更
- SonarCloud CRITICAL 23件を解消: Cognitive Complexity 超過の関数をヘルパー関数・サブコンポーネントに分割
- lint warning 36件を解消（未使用 import 削除、non-null assertion 除去、console.log → warn）
- サイト URL を `www.anytime-trial.com` に変更
- GitHub ユーザー名を `anytime-trial` に変更

### 修正
- SonarCloud BUG: `error.tsx` の関数名 `Error` → `ErrorPage`（予約語衝突回避）
- flatted Prototype Pollution 脆弱性を修正（npm audit fix）

### セキュリティ
- GitHub Actions の permissions をワークフローレベルからジョブレベルに移動（最小権限原則）

## [0.6.1] - 2026-03-20

### 変更
- GitHub ユーザー名を `kiyotaka-ueda` から `anytime-trial` に変更

## [0.6.0] - 2026-03-19

### 変更
- GitHub API ユーティリティを集約、ExplorerPanel を分割

### 修正
- GitHub エクスプローラのファイル選択で無限ループする問題を修正
- Service Worker の navigationPreload 警告を修正

### セキュリティ
- overwriteImage/saveClipboardImage のパストラバーサル脆弱性を修正（ディレクトリ境界チェック）

## [0.5.0] - 2026-03-15

### 追加
- defaultContent の英語版を作成し言語に応じて使い分け
- ランディングページにテーブル編集・数式・GitHub連携の機能カードを追加
- defaultContent に HTML ブロックのサンプルを追加

### 変更
- README.md を英語に翻訳

## [0.4.1] - 2026-03-12

### 追加
- ファイルハンドルの永続化（IndexedDB）によりリロード後も上書き保存とファイル名表示を維持
- ドラッグ&ドロップ時に FileSystemFileHandle を取得し直接上書き保存に対応
- ファイルドラッグ時のエディタ領域の背景色変更による視覚フィードバック

## [0.4.0] - 2026-03-11

### 追加
- WCAG2.2 AA 監査レポートとフルコードレビューレポート
- CHANGELOG（markdown-core、web-app）

### 変更
- package.json の依存バージョンを exact 固定に変更
- aria-label の英語固定を i18n 対応
- global-error.tsx のダークモード対応

### 修正
- 外部通信に AbortController タイムアウトを追加
- useLayoutEditor の useEffect にキャンセル処理を追加
- 未使用変数・import を 21 件削除

### セキュリティ
- tar パッケージの Symlink Path Traversal 脆弱性を修正

## [0.3.0] - 2026-03-10

### 追加
- SEO 改善: OG 画像動的生成、Twitter Card、JSON-LD 構造化データ、各ページ個別 meta

## [0.2.8] - 2026-03-09

### 修正
- Netlify CDN キャッシュにより API レスポンスが同一データを返す問題を修正

## [0.2.7] - 2026-03-08

### 修正
- /api/docs/content の本番環境キャッシュ問題を修正（force-dynamic 追加）
- Dockerfile の重複・不要な記述を整理（Playwright ブラウザインストールを node ユーザーで実行）

## [0.2.6] - 2026-03-08

### 修正
- /docs/view ページの本番環境キャッシュ問題を修正（force-dynamic 追加）

## [0.2.5] - 2026-03-08

### 追加
- devcontainer に GitHub MCP サーバー自動設定を追加

### 修正
- /docs/view で別ドキュメントが表示されるキャッシュ問題を修正（Next.js Data Cache 無効化、Vary ヘッダー追加）
- /docs ページのサーバーキャッシュを無効化（revalidate → force-dynamic）
- _layout.json を CDN キャッシュではなく S3 から直接取得するよう変更
- /privacy ページの言語切替が反映されない問題を修正（クライアントコンポーネントに分離）

## [0.2.1] - 2026-03-08

### 追加
- 毎日のビルドチェックと週次キャッシュクリーンアップの CI ワークフローを追加

### 修正
- ドキュメント削除後に一覧が更新されない問題を修正
- ドキュメント一覧 API の Next.js サーバー側キャッシュを無効化
- ドキュメント API のキャッシュ制御を改善（Cache-Control ヘッダー追加）

### セキュリティ
- HSTS ヘッダーをセキュリティヘッダーに追加

## [0.2.0] - 2026-03-08

### 追加
- /docs ページを GitHub Docs 風カテゴリレイアウトにリデザイン
- カテゴリ内アイテムのラベル編集・ツールチップ表示・ドラッグ並べ替え機能
- URL リンクアイテムのカテゴリ追加機能（外部URL・相対パス対応）
- /privacy ページに LandingHeader を追加
- readonly モードを追加（環境変数で表示制御）

### 変更
- レイアウトデータ構造を LayoutCard から LayoutCategory に変更
- AWS 環境変数に ANYTIME_ プレフィックスを追加
- ヘッダーロゴクリックでトップページに遷移するように変更

### 修正
- docs/view で異なるドキュメントの内容が表示される問題を修正（localStorage キャッシュ競合）
- HMR 時のローディングフラッシュを防止
- blockquote 空行・リスト/テーブル内ハードブレイクのラウンドトリップ修正

## [0.0.8] - 2026-03-01

### 追加
- ランディングページを `/` に新設（Hero、Features、エディタプレビュー、Footer）
- エディタを `/markdown` ルートに移動
- ランディングページの EN/JA 言語切替
- フッターに VS Code Marketplace リンクを追加

### 変更
- PWA の start_url を `/markdown` に変更

## [0.0.7] - 2026-03-01

### 追加
- nonce ベースの CSP を middleware で実装し、script-src から unsafe-inline を除去
- Playwright による E2E テスト
- OpenGraph メタデータ

### セキュリティ
- HTML サニタイズ設定を許可リスト方式に変更
- CSP の script-src から unsafe-inline を除去し nonce ベースに移行

## [0.0.5] - 2026-02-28

### 追加
- ランディングページのモバイル対応
- ブラウザ/OS の言語設定による初回言語自動検出

## [0.0.4] - 2026-02-28

### 追加
- web-app テストスイートを追加

## [0.0.3] - 2026-02-27

### 変更
- GitHub Actions の公開トリガーをタグ push から master マージに変更

## [0.0.2] - 2026-02-26

### 追加
- GitHub Actions による Marketplace 自動公開ワークフロー
