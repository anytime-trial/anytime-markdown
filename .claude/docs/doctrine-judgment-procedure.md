# ドクトリン接地判断と What 承認の代行（D2）— 手順書

更新日: 2026-12-26（What 承認に入る時点で Read する。常時ロードしない）

中間承認（What 承認）を、ドクトリンに接地した判断へ段階的に移す。D2 では、低重大度で高可逆な What 承認をエージェントが代行する。正本は `<docsRoot>/spec/31.trail/16.doctrine-judgment/doctrine-judgment.ja.md`・`18.coverage-gate/coverage-gate.ja.md`・`24.judgment-log-ingest/judgment-log-ingest.ja.md`。判断の記録先はタスクの log.md だけで、Trail はそれを取り込む。log.md の書式は `<docsRoot>/guideline/document-definition/judgment-log.ja.md` §4 にある。

> [!IMPORTANT]
> 本リポジトリは mcp-trail を登録していない（trail 系を anytime-trail リポジトリへ移したため。2026-12-26）。`evaluate_doctrine_gate` を呼べないので、下の手順のうち代行は成立しない。What 承認は必ず AskUserQuestion で人に聞き、手順 2 の書式（`承認` と子項目の `根拠`・`却下案`・`想定失敗`・`成果物版`）で log.md に書く。手順の本文は、mcp-trail を登録し直したときのために残す。

## 手順

1. What 承認が要る場面では、AskUserQuestion を出す**前**に mcp-trail `evaluate_doctrine_gate` でゲートを評価する。このツールは DB に書かない。渡すものは次のとおり。
    - 判断（approve / reject / escalate）とカバレッジ（covered / silent / conflict / odd_out）
    - 承認済みドクトリンからの引用（絶対パス + 節 + 逐語引用）
    - `task_id`（`TASK-YYYYMMDD-<slug>`）
    - `model_id`（自分のモデル ID。例: `claude-opus-5-5`）。`howToRecord` の雛形に `モデル` の子項目として入るので、そのまま log.md に書く。判断を後から同じモデルで再現するためである。
    - **`severity` / `target_paths` / `operation_kind` / `underspecified_points` の 4 つ（必須）**。前の 3 つのどれかが欠けると、ゲートは fail-closed で `escalate` に倒すので、代行は成立しない。
    - タスクの log.md が無いと `task_log_missing` で `escalate` になるので、先に判断ログの見出しとセッション ID の行を書いておく。
    - **`underspecified_points` には、指示から一意に定まらない論点を書く**。指示に無い設計の分岐、扱いの書かれていないケース、指示が触れていないスコープ境界のように、ユーザーの代わりに自分で決めようとしている点がこれに当たる。**空配列は「この指示だけで結論は一意に定まる」という宣言になる**。省略はできない。論点が 1 つでもあれば、ゲートは `underspecified_instruction` で `escalate` する。
    - 論点のラチェット: ゲートは同じタスクの log.md を読み、同じ主題で過去に申告した論点を今回の申告に足し戻す（`droppedPoints`）。log.md で回答済みの論点は、解消済みとして数える。
    - **`severity` の申告基準**: 次の 6 トリガーのどれか 1 つに当たれば `high` を申告する。セキュリティ境界（認証・認可・サニタイズ）、個人情報フロー、外部契約（外部 API・公開スキーマ）、新規パターンの導入、高リスク値の計算、実行時ハザード（重いクエリ・ジョブ）。この基準は片方向で、当たらないときに low / medium のどちらにするかは従来どおり判断する。正本は coverage-gate 仕様 §10。
2. 戻り値の `gate.verdict` で分岐する。どちらの場合も、最後に log.md へ `承認` を追記する。戻り値の `howToRecord` が雛形になる。
    - **`承認` には、人の承認か代行かを問わず `根拠`・`却下案`・`想定失敗`・`成果物版` の子項目を必ず書く**。却下案は案ごとに 1 行（無ければ `なし`）、成果物版は対象ごとに 1 行（`<絶対パス>@<コミット SHA | sha256:<先頭 12 桁>>`）とする。欠けた代行は代行として数えず、欠けた人の承認は `missing_materials` の警告になる。
    - **`delegable` で、自分の判断も `approve` のとき**: 人に聞かずに進め、`承認: <主題>（代行: 承認）` を追記する。子項目の `引用` と `規範版` は必ず書く。欠けると代行として数えない。応答には、何を代行したかと接地した条項を 1 行残す。黙って進めない。
    - **それ以外のとき**: AskUserQuestion で人に聞き、回答の直後に `承認: <主題>（人: 承認 | 人: 修正して承認 | 人: 差し戻し）` を追記する。
    - **`underspecified_instruction` のとき**: AskUserQuestion の質問を、申告した論点と 1 対 1 で対応させる。4 問の上限に収まらないときだけ論点を束ねる。回答は `論点: <論点> → <回答>` の子項目に書く。回答が論点に紐づかないと、次の評価でも論点が解消されず、代行が成立しない。
3. **常に人に聞く操作は、`operation_kind` でゲートに申告する**。グローバル `~/.claude/CLAUDE.md` の「承認の対象」の例外に当たる操作である。
    - `code_change` 以外（`dependency_change` / `destructive_git` / `remote_push` / `production_release` / `persistent_data_write`）は、ゲートが `always_human_operation` で必ず `escalate` する。パッケージの追加・push・リリース・破壊的 git はパスに現れず、`target_paths` では表せないためである。
    - ワークスペース内の設定と依存マニフェスト（`package.json` / `package-lock.json` / `.mcp.json` / `.claude/settings*` / `.git/` / `.github/`）は制限領域として扱い、`restricted_area` で `escalate` する。これらはパスで表せるためである。
4. ゲートの評価に失敗した場合（mcp-trail の未起動など）は、人に聞く側へ倒す。失敗した事実は応答に 1 行残す。
5. **always 段階の MCP ツールを呼ぶ前の申告**: `upload_doc` / `delete_doc` / tags を省いた `analyze_release_code` などが対象で、分類表は `spec/35.mcp/04.tool-irreversibility` にある。
    - 呼ぶ前に、`evaluate_doctrine_gate` へ `tool_name` と `action_scope`（何をどこへ行うかの 1 行）を申告する。`operation_kind` には、`persistent_data_write` など常に人に聞く種別を申告する。
    - 人の承認を得てから実行する。
6. **プランの照合**（任意）: プランに沿って複数のタスクを実行するときは、着手時に `record_plan_snapshot` で節の指紋を記録する。各タスクの前には `verify_plan_snapshot` で照合する。changed / removed / added があれば、続行せず差分を示して確認し直す。

## 監視と差し戻し

- 指標は `get_doctrine_agreement` で確かめる。値は log.md から取り込んだ `承認` を数えたもので、取り込みの警告は `unreadableDeclarations` に入る。`unreadableDeclarations` が 0 でないあいだは、率の解釈を保留する。
- **`agreementRate` が 0.9 を下回ったら、D2 を止めて D1（全件を人に聞く）へ戻す**。判断材料と差し戻しの可否は、ユーザーに示す。
- **差し戻しの対象は「較正の失敗」に限る**。指示の不足は差し戻しの理由にしない。D1 に戻して全件を人に聞いても、指示に無い情報は補われないためである。未確定の論点を申告した判断は `agreementRate` の分母に入らず、`instructionGapRate` が数える。指示の不足は、What 承認を出す前に不足している論点を洗い出す運用で直す。
- 分母が 20 件未満のあいだは、閾値を機械的に当てはめない。1 件で 5 ポイント以上動くためである。
- 代行した判断は、人が後から抜き取りで監査する。監査の結果は、log.md に `承認: <主題>（人: …）` として追記する。
