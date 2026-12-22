/**
 * `pipeline-status.json` に記録する 6 scope (analyzer→scope は 1:N、code→2)。
 *
 * 重い依存 (sql.js / better-sqlite3) を一切持たない軽量モジュール。
 * index から static import してよい (openCaravanDbSession 経由だと遅延 require 対象の
 * 重いモジュールを eager load してしまうため、scope 定義のみここに分離する)。
 */
export const PIPELINE_SCOPES = [
  'code_incremental',
  'code_reconciliation',
  'bug_history_incremental',
  'review_incremental',
  'drift_detection',
  'judgment_log_incremental',
] as const;

/** `PIPELINE_SCOPES` のいずれか。台帳へ skip を書くときの scope 名もこの集合に閉じる。 */
export type PipelineScope = (typeof PIPELINE_SCOPES)[number];

/**
 * 取り込み自体を廃止した scope。既存 DB の `caravan_pipeline_state` には行が残るため、
 * 停止状態のまま残っていても「今の応答が不完全」と申告しないよう除外する。
 */
export const RETIRED_PIPELINE_SCOPES: readonly string[] = [
  'conversation_backfill',
  'conversation_incremental',
  'conversation_failed_items_retry',
  'embedding_backfill',
  'review_finding_extraction',
  'spec_incremental',
];
