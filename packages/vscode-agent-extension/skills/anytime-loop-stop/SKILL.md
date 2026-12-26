---
name: anytime-loop-stop
disable-model-invocation: true
description: 手動起動専用（`/anytime-loop-stop`。モデルは自動起動しない）。anytime-loop-start が自己確保した issue ループ（cron ジョブ）を停止する。「/anytime-loop-stop」「issue ループを止めて」「issue loop stop」「ループ停止」「tick を止めて」の指示で使用する。cron を削除するだけで、実行中の子セッション（委譲済みの issue 作業）は既定では止めない。
---

# anytime-loop-stop — issue ループの停止

更新日: 2026-12-23

`anytime-loop-start` は tick 自身が cron を自己確保する（同スキル §0 手順 4）ため、放置すると 20 分ごとに発火し続ける。
本スキルはその cron を止める。**ループの停止と issue 作業の中断は別物**であり、既定では前者だけを行う。

## 1. 手順

1. **停止対象の列挙**: `CronList` で `prompt` に `/anytime-loop-start` を含む recurring ジョブを全て拾う。
   - **複数見つかったら全て削除する**（`/loop` 併用等でループが多重化した状態。1 本だけ消すと tick が走り続け「止めたのに動く」に見える）。
   - 0 件なら「ループ未確保（停止対象なし）」と報告する。手順 2 の在庫確認は 0 件でも実施する（cron が消えても子セッションは生き残るため）。
2. **実行中の委譲の在庫確認**: 委譲マーカー（`anytime-loop-start` §0 の `<delegations>`。既定は `$(git rev-parse --path-format=absolute --git-common-dir)/anytime/issue-delegations`）の `*.json` を確認し、`pid` が生存中（判定式は `anytime-loop-start` §1 手順 1: `kill -0` かつ `/proc/<pid>/stat` の state が `Z` でない）のマーカーを列挙する。
3. **cron の削除**: 手順 1 の各 job を `CronDelete` する。
4. **報告**（1〜3 行）: 削除した job id（または「停止対象なし」）/ 実行中の子セッション（issue 番号・pid）の有無 / 再開方法（`/anytime-loop-start` を 1 回起動すれば自己確保で再開する）。

## 2. 実行中の子セッションを止めない理由（既定の振る舞い）

委譲済みの子セッションは `setsid` で切り離されており、cron を消しても走り続ける。既定でこれを kill しないのは:

- 子は issue 作業の途中であり、強制終了すると進捗コメントを残せないまま止まる（何が済んだか分からない issue が残る）。
- 子の結果は失われない。次にループを張った tick が `anytime-loop-start` §1 手順 1（死んだマーカーの検知）→ 手順 7（委譲検証）で実測から回収する。

したがって手順 4 では「ループは止めたが子セッションは走っている」ことを明示的に報告する。ユーザーがそれを許容できない場合のみ §3 へ進む。

## 3. 子セッションも止める（ユーザーの明示指示がある場合のみ）

「子セッションも止めて」「実行中の作業も中断して」等の明示指示があった場合に限り実施する。実行中プロセスの強制終了であり、**破壊的操作としてユーザー承認を得てから**行う（承認材料として、対象の issue 番号・pid・§2 の宙吊りリスクを提示する）。

1. `kill <pid>`（SIGTERM。SIGKILL は使わない。子に終了処理の余地を残す）。
2. 数秒待って `anytime-loop-start` §1 手順 1 の生存判定式で停止を確認する（`kill -0` はゾンビにも成功するため単独で使わない）。残っていれば、その旨を報告してユーザーの判断を仰ぐ（SIGKILL への昇格を独断で行わない）。
3. マーカーは削除しない。次にループを張った tick が死んだマーカーを検知し、`anytime-loop-start` §1 手順 7 で issue を人へ返す（`agent` を外し `needs-human` を付ける）。
4. 当該 issue のラベルと最新コメントを `gh issue view <番号> --json labels,comments` で確認し、`agent` が付いたままなら「宙吊り（次の tick が人へ返す）」として報告する。進捗コメントの代筆は行わない — 子が何をしたか実測できないため、推測を issue へ書かない。

## 4. 安全境界

- cron 削除（`CronDelete`）以外の状態変更をしない。issue のラベル編集・コメントはしない（ループ停止は issue の状態遷移ではない）。
- `CronDelete` の対象は `prompt` に `/anytime-loop-start` を含むジョブのみ。同一セッションで動く無関係な cron ジョブ（他スキルの loop 等）を巻き込まない。
- 子セッションの kill は §3 の明示指示 + 承認が揃った場合のみ。
