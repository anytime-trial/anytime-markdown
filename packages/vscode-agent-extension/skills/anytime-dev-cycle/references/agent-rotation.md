# サブエージェント回転 / 毎タスク compact-seed（anytime-dev-cycle reference）

更新日: 2026-12-22（旧 `anytime-agent-rotation` スキル本文を統合）

複数の段階タスクをサブエージェントに委譲して進めるとき、同一ワーカーを使い続けると文脈が肥大し
コストが二乗的に膨らむ。本 reference は **肥大を検知したら fresh エージェントへ回転**し、圧縮ステート
（`HandoffState`）で文脈を引き継ぐ運用手順を定める。判断ロジックは agent-core の純粋ヘルパに集約済み。
入口は `anytime-dev-cycle` の単発回転モード、または開発サイクル段4（実行手段の選択）である。

## 0. ヘルプ（`--help` / `help`）

指示に `--help` または `help` が含まれる場合は、**回転ループを開始せず以下のヘルプをそのまま表示して終了する**。

```text
サブエージェント回転 / 毎タスク compact-seed (anytime-dev-cycle)

■ 何をするか
  順序のある多段タスクをサブエージェントへ委譲して回す。肥大したワーカーを
  fresh へ「回転」させ、圧縮ステート(HandoffState)だけで文脈を引き継ぐ。

■ 起動
  anytime-dev-cycle の単発回転モード（「サブエージェント回転で」等の指示）で本 reference を読み込む
  例) サブエージェント回転で packages/<pkg> の脱 any を5ファイル、肥大したら切り替えて
      policy=always-fresh で各章を独立に要約して

■ policy (省略時 = タスクの独立性で判断。独立なら always-fresh を推奨)
  continue-while-cheap  (b) 肥大検知で回転。閾値未満は同一ワーカー継続(文脈保持)。
                            ステップ間に依存があり継続に実利があるとき。
  always-fresh          (c) 毎タスク必ず fresh 回転(threshold 無視)。
                            各タスクが独立・機械的なとき(継続の文脈税を回避)。

■ 主なヘルパ (@anytime-markdown/agent-core)
  shouldRotate(tokens, {threshold?, policy})  回転判定 (既定閾値 120_000)
  buildSeedPrompt(state, task)                圧縮 state(untrusted defang/再上限)+次タスク
  parseRunningState(raw)                      返却末尾の json フェンス抽出・型ガード検証
  buildReturnContract()                       返却契約の固定文

■ ループ概要 (詳細は本文「回転ループ手順」)
  初期化 → 起動 Agent(seed+契約) → 受領 parseRunningState
        → 終了判定 → shouldRotate で 継続(SendMessage) / 回転(新 Agent) → 繰り返し
  返却契約は taskStatus: "completed" | "abstained" を持つ。abstained は
  機械的に再委任せず親が abstainReason を評価(再委任/スキップ/エスカレーション)。

■ コスト指針 (詳細は「コスト注意」)
  - 独立・機械的タスクは always-fresh + バッチ化 + haiku が安い(policy が本丸)。
  - 継続は累積トランスクリプト再読で約28K/ステップの文脈税。
  - threshold 妥当値 ≈ 累積90〜100K。subagent_tokens が per-call の環境では自前合算。
  - 長時間/単一セッション(/goal)はメインも肥大→自動圧縮に備え、ループ状態を区切りごとに外部退避。

■ オプション
  --help / help   このヘルプを表示(ループは開始しない)
```

## いつ使うか

- 段階リスト（順序のあるサブタスク群）をサブエージェントに委譲して回すとき。
- 1 ワーカーで回し続けると文脈が肥大する見込みがあるとき。
- 各ステップが前ステップの成果（変更ファイル・進捗）に依存し、文脈の引き継ぎが必要なとき。

単発タスク・文脈引き継ぎ不要な並列タスクには使わない（その場合は素の `Agent` / `dispatching-parallel-agents`）。

## 層の責務（runtime 非依存の範囲）

| 層 | 実体 | runtime 依存 |
| --- | --- | --- |
| 頭脳（判断ロジック） | `@anytime-markdown/agent-core` の `handoff/rotation.ts` 純粋関数 | **非依存**（Claude / Codex / 別ランタイム共用の恒久資産） |
| オーケストレーション入口 | 本 reference 本文・`Agent` / `SendMessage` / `model=haiku` | **Claude 前提の参照実装**。Codex では別入口で同一ヘルパ・同一返却契約を使う |
| 永続化 | 既存 worker `POST /api/agent-status/summary`（任意アダプタ） | 文脈依存（拡張/Claude のみ。Codex/単体では省略可） |

「移植可能」なのは純粋ヘルパと返却契約スキーマだけ。スキル本文の手順は Claude 用であり、これ自体が
他ランタイムで動くわけではない。

`@anytime-markdown/agent-core` は、リポジトリ内に `packages/agent-core` があるプロジェクトでだけ使える
（プリフライトの `agent-core` で分かる）。無い場合は、呼び出しごとのトークンを手で合算し、タスク数の上限で回転する。

## ヘルパ API（agent-core）

```ts
import {
  shouldRotate, buildSeedPrompt, parseRunningState, buildReturnContract,
  DEFAULT_ROTATION_THRESHOLD, // = 120_000
} from '@anytime-markdown/agent-core';
import type { RotationPolicy, HandoffState } from '@anytime-markdown/agent-core';
```

- `shouldRotate(subagentTokens, { threshold?, policy })` — 回転すべきか。
- `buildSeedPrompt(state, task)` — 圧縮ステート（untrusted として defang・再上限）＋次タスクを fresh prompt に組成。
- `parseRunningState(raw)` — 返却テキスト末尾の ```json フェンスを抽出・検証し `{ ok } | { error }`。
- `buildReturnContract()` — subagent prompt 末尾に付す返却契約の固定文。

## ポリシー選択

| policy | 用途 | 回転条件 |
| --- | --- | --- |
| `continue-while-cheap` | (b) サブエージェント回転 | `subagentTokens >= (threshold ?? 120_000)` で回転。それ未満は同一ワーカー継続 |
| `always-fresh` | (c) 毎タスク compact-seed | threshold を無視して**毎タスク必ず回転** |

- **各タスクが独立（前ステップの探索結果を引き継ぐ実利が薄い）→ `always-fresh` を第一候補にする**。
- ステップ間に依存があり、ワーカーが積み上げた理解を fresh が再導出すると高くつく → `continue-while-cheap`。

> [!IMPORTANT]
> **policy 選択は threshold より効く。まず「継続に文脈引き継ぎの実利があるか」を判断する。**
> 小さな型修正を 5 ファイルに行った例では、独立タスクで `continue-while-cheap`
> を選んだ結果、継続（`SendMessage`）が fresh より**約 28K トークン/ステップ余計**にかかった
> （同規模 16 any: 継続 83K vs fresh 51〜60K）。継続は**累積トランスクリプト全体を毎回読み直す**
> ため入力が膨らむ。**独立・機械的な作業は `always-fresh`（＋下記バッチ化）の方が安い**。回転＝
> compact-seed の利点（full 会話を捨て `HandoffState` だけ渡す）は fresh のときに最大化される。
>
> さらに独立タスクでは、**回転以前に「サブエージェントへ分けるべきか」を疑う**。1 ファイル＝1 タスクに
> 細分すると `Agent` 呼び出しの**基底床（≈37K/回）を回数分払う**。小さく独立した単位は **2〜3 件を 1
> ワーカーにバッチ**して呼び出し回数を減らす方が安い（実測の 5 呼び出し＝床だけで ≈185K）。回転の
> 粒度より総呼び出し回数を優先する。

## 回転ループ手順

1. **初期化**: `state` = 初期 `HandoffState`（`goal`=タスク概要, `branch`=現在ブランチ, 配列は空・total=0, `narrative`=null）。`tasks` = 段階リスト。`policy` と `threshold` を決める。
2. **起動**: `agentId = Agent(buildSeedPrompt(state, tasks[0]) + buildReturnContract(), model=haiku, effort=low)`（`model` と `effort` は `model-effort.md` の表から選ぶ）。中断規則（`.claude/skills/anytime-dev-cycle/references/stopping-rules-playbook.md`。委譲先を問わない共通資産）の該当セクションを prompt に同梱し、タスク固有の中断条件があれば足す。
3. **受領**: `parsed = parseRunningState(返却テキスト)`。
   - `ok`（`taskStatus` 省略 or `"completed"`）→ `state` 更新（永続化アダプタ有効なら worker upsert）。
   - `ok` かつ `taskStatus: "abstained"` → **同タスクを別ワーカーへ機械的に再委任しない**（無評価の再委任は too-late の再生産）。`abstainReason` を親が評価し、(a) 前提を修正して再委任 / (b) タスクをスキップして続行 / (c) ユーザーへエスカレーション のいずれかを明示的に選ぶ。判断と理由をログに残す。
   - `error` → `SendMessage(agentId, "返却契約どおり末尾に ```json ブロックだけを出力して")` を **1 回だけ** 再要求。なお `error` なら **`state` を据置し警告ログを出して続行**（silent にしない・A9）。
4. **終了判定**: 残タスク無し or 親予算到達 → 終了。
5. **継続 / 回転**: `shouldRotate(返却 subagent_tokens, { threshold, policy })`。
   - `false` → `SendMessage(agentId, 次タスク)`（同一ワーカー継続・文脈保持）。
   - `true` → `agentId` 破棄 → `Agent(buildSeedPrompt(state, 次タスク) + buildReturnContract(), model=haiku, effort=low)`（fresh 回転）。
6. 3 へ戻る。

## subagent_tokens の前提とフォールバック（A6）

- 手順5 の `subagent_tokens` は **同一 agentId の累積使用量** を前提とする。直近 1 呼び出し値だと肥大検知が
  遅れ、回転が手遅れになる。
- 累積が取れない / 値が取れない環境では、`policy: always-fresh` または **タスク数上限**（例: N ステップごとに
  強制回転）を併用してフォールバックする。`shouldRotate` は無効トークン（null/NaN/負数/Infinity）を
  `continue-while-cheap` で `false` 扱いするため、トークンに依存しない上限を別に持つこと。
- Claude Code の `Agent`/`SendMessage` が返す `subagent_tokens` は**累積でなく
  呼び出し単位**だった（task1=91K → 継続 task2=87K と減少）。この場合の現実的なフォールバックは
  **オーケストレータ側で per-call 値を自前合算して `shouldRotate` に渡す**こと。手で駆動する参照実装
  （対話）でも、各 resume の `subagent_tokens` を足し込んで累積として扱う。

## 返却契約（指示＋検証で代替）

Workflow の schema 強制が無いため、`buildReturnContract()` の固定文で「結果の後に末尾 ```json ブロックを
1 つだけ・後続文章なし」を指示し、`parseRunningState` が検証する。検証失敗は手順3 で 1 回だけ再要求し、
2 回目も不正なら `state` 据置＋警告ログで続行する。state は前 subagent 由来の untrusted data として
`buildSeedPrompt` が defang・サイズ再上限するため、悪意ある fence 脱出・命令混入・巨大配列は無害化される。

返却契約は **abstention 出口**を持つ:
`taskStatus: "completed" | "abstained"`（省略時 completed・後方互換）と `abstainReason`。
不能・前提欠落・指示と実コードの矛盾を観測したワーカーは、完了を装わず・作業を続けず
`abstained` ＋理由で返す（契約文が明示する）。`parseRunningState` は `abstained` の空理由を
error として弾き、理由は `capString` で再上限する。ハンドリングは手順3 参照。

## 永続化アダプタ（任意）

Claude/拡張文脈では受領した `state` を既存 worker 経路（用途(a) と同一）へ upsert でき、後で読み戻せる:

- **書き込み（退避）**: `POST <workerBaseUrl>/api/agent-status/summary` に `Authorization: Bearer <token>`。`summary`(=`HandoffState` の JSON) と `handoff_at` が `agent_sessions`（`session_id` 主キー）に保存される。
- **読み戻し（復元）**: `AgentStatusClient` で当該 `session_id` の `summary` を取得 → `parseRunningState` 相当の検証を通して `HandoffState` に戻し、ループ手順3 から再開する。
- ヘルパは永続化を一切知らない。アダプタ無しでも（Codex/単体）ループは成立する。

> [!NOTE]
> **agent 拡張（vscode-agent-extension）があると開放される機能**。上記 worker は agent 拡張が fork して常駐させる（`AgentStatusWorkerHost`）。拡張がある環境では、この任意アダプタが以下を実体化する:
> - **跨 compact / 跨セッションの復元**: `summary` が DB に永続化されるため、`/compact` 後や別セッションからでも `HandoffState` を読み戻して再開できる（下記「メイン文脈の圧縮への備え」の復元元）。
> - **多セッション管理**: `agent_sessions` が `session_id` 主キーで、複数の回転ループ/引き継ぎを並行追跡。
> - **可視化**: 拡張の agent ツリー UI がセッション/ブランチ/worktree と `handoff_at` を表示。
> - **自動掃除**: `sessionRetentionDays`（既定7）で `updated_at` 期限超の行を prune。
>
> これらは**任意アダプタが拡張文脈で開放する機能**であって、ヘルパ（頭脳）の契約ではない。**runtime 非依存は純粋ヘルパ層に限る（A8）**ため、拡張前提の機能はこの節に閉じ込め、`shouldRotate`/`buildSeedPrompt`/`parseRunningState` 等には持ち込まない。拡張が無くても（Codex/単体）回転そのものは動く。

## コスト注意（threshold 調整の根拠）

- **`SendMessage` 継続はモデルと effort を保つ**。起動時に `Agent` へ渡した値のまま再開するため、モデルを理由に
  回転させない。継続か回転かは、文脈の要否と累積トークンだけで決める。
- サブエージェント基底 ≈ **37K トークンの床**。回転＝haiku で安いが 37K を再払いする。
- **継続の文脈税**: 継続 resume は累積トランスクリプトを読み直すため、ステップが進むほど 1 回あたりの
  入力が膨らむ（実測 ≈ **28K/ステップ**）。継続が得なのは累積税が回転の床（≈37K）を下回る間だけ。
- **モデル階層化**: 単純置換が多いタスクは skill 既定どおり `model=haiku` で十分。設計判断を伴う重い
  ファイルだけ `sonnet`/`opus` に上げる。実測では機械的な脱 any を全 `sonnet` で回し過剰だった
  （複雑度でモデルを分けるべき）。

### threshold の妥当値（実測ベース）

- 損益分岐 ≈ **回転の床（37K）＋ fresh 1 本分（≈55K）≒ 90〜100K（累積）**。これを超えると、継続の
  読み直し税が回転コストを上回る。
- 既定 `DEFAULT_ROTATION_THRESHOLD = 120,000` は **やや高め＝回転が 1 歩遅れる**。継続を使うワークロード
  では **90〜100K** に下げると 1 ステップ早く回って僅かに安い。引数 `threshold` で上書きする。
- **per-call 信号での代替判定**: Claude Code の `subagent_tokens` は累積でなく**呼び出し単位**で返る（下記
  「累積前提とフォールバック」参照）。その場合は「継続 resume の呼出コストが fresh 基準（≈55K）＋床
  （37K）≒ **90K を超えたら回す**」と読み替える。
- ただし **threshold は二次的なつまみ**。総コストを最も左右するのは policy 選択（独立タスクなら
  `always-fresh`）とバッチ化であり、continue を選んだ時点で文脈税は閾値調整では消せない。

## メイン文脈の圧縮への備え（長時間ループ）

回転（rotation）が捨てるのは**サブエージェント層**の肥大だけ。**オーケストレータ（メイン session）自身**は
ループ反復ごとに各ワーカーの圧縮返却・判断ログ・ツール結果を溜め続けるため、回転だけでは止血できない。

**Claude は `/compact` を自分では起動できない**。圧縮が起きるのは、文脈が上限に近づいたときの自動圧縮か、
ユーザーが `/compact` を打ったときだけで、時期を選べない。いつ圧縮されても再開できるよう、次の時点で
毎回ループ制御状態を退避する。

- **回数**: 5〜8 タスクごと
- **チェックポイント**: バッチ/フェーズの区切り（次フェーズ開始前）
- **回転と同時**: `shouldRotate` が `true` を返したとき

ユーザーが付いている長時間ループでは、フェーズの区切りで `/compact` の実行を提案してよい。

### 退避するもの（ループ制御状態の外部化）

圧縮は会話の詳細を落とすため、退避していないループ制御は失われて再開できなくなる。退避対象:

- 現在の `HandoffState`（直近ワーカーの返却＝次 seed の素）
- 残タスクリストと現在位置
- 累積 subagent_tokens カウンタ（per-call 合算値・A6）
- `policy` / `threshold`

退避先は永続化アダプタ（worker `POST /summary`・上記「永続化アダプタ」）か、無ければプランファイル等の
外部ファイル。圧縮後は、まず `anytime-dev-cycle` スキルを起動し直し（スキル本文も先頭しか残らない）、次に
**復元経路**で退避した状態を読み戻して**ループ手順3 から再開**する: agent 拡張がある環境なら
`AgentStatusClient` で `session_id` の `summary` を取得（拡張が無ければ退避ファイルを読む）→ `HandoffState` に戻す。
これはサブエージェントの compact-seed（`buildSeedPrompt`）と同じ「圧縮ステートで継続」を**メイン session 自身に
適用**したもので、用途(a)/(b)/(c) が同一 `HandoffState` を共有する設計の帰結。
退避したら必ず読み戻す（復元しなければ退避の意味が無い）。

## 受入条件

- [ ] 引数に `--help` / `help` が含まれる場合は §0 のヘルプを表示して終了する（回転ループは開始しない）。
- [ ] 回転判定は `shouldRotate` のみで行う（手順内で閾値を直書きしない）。
- [ ] `taskStatus: "abstained"` の返却は機械的に再委任せず、`abstainReason` を評価して再委任/スキップ/エスカレーションを明示的に選ぶ。
- [ ] 返却 JSON が **2 回目も不正なら state 据置＋警告ログで続行**（クラッシュ・silent skip いずれも禁止）。
- [ ] `subagent_tokens` 累積が取れない環境では `always-fresh` かタスク数上限のフォールバックを明示。
- [ ] 長時間ループ（特に `/goal` 等の単一セッション）では、退避の条件（回数/チェックポイント/回転）を満たすたびにループ制御状態（`HandoffState`/残タスク/累積トークン/`policy`）を外部化する。
