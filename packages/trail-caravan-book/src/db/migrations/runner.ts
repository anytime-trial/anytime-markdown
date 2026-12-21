import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CaravanDbConnection } from '../connection/types';
import { applyTablePrefix, applyTablePrefixFts } from './023_table_prefix';
import { applyFtsIdentifierTokens } from './030_fts_identifier_tokens';
import { applyReviewTrust } from './037_review_trust';
import { applyCommunitySummaryGeneratedBy } from './038_community_summary_generated_by';
import { applyDriftResolutionKind } from './039_drift_resolution_kind';
import { applyJudgmentLogEntries } from './043_judgment_log_entries';
import { applyJudgmentLogSources } from './045_judgment_log_sources';
import { applyJudgmentMaterials } from './046_judgment_materials';

interface MigrationDef {
  readonly version: number;
  /** SQL ファイル移行。apply とどちらか一方を必ず持つ。 */
  readonly file?: string;
  /** code 移行（存在ガード等、SQL だけで書けない冪等化が要る場合）。 */
  readonly apply?: (conn: CaravanDbConnection) => void;
  /** true なら FTS5 が無い SQLite ビルド (sql.js 既定 WASM 等) では skip する。 */
  readonly requiresFts5?: boolean;
}

const MIGRATIONS: MigrationDef[] = [
  { version: 1, file: '001_initial.sql' },
  { version: 2, file: '002_phase2.sql' },
  { version: 3, file: '003_phase2_5.sql' },
  { version: 4, file: '004_pipeline_scope.sql' },
  { version: 5, file: '005_phase2_7_doc_session.sql' },
  { version: 6, file: '006_review_pipeline_scope.sql' },
  { version: 7, file: '007_phase2_7_agent.sql' },
  { version: 8, file: '008_phase3.sql' },
  { version: 9, file: '009_phase4.sql' },
  { version: 10, file: '010_pipeline_heartbeat.sql' },
  { version: 11, file: '011_failed_items_retry_scope.sql' },
  { version: 12, file: '012_function_entity_lifecycle.sql' },
  { version: 13, file: '013_rag_fts.sql', requiresFts5: true },
  { version: 14, file: '014_spec_doc_reference_type.sql' },
  { version: 15, file: '015_checklist_ref.sql' },
  { version: 16, file: '016_review_workspace.sql' },
  { version: 17, file: '017_pipeline_run_ledger.sql' },
  { version: 18, file: '018_pipeline_run_logs.sql' },
  { version: 19, file: '019_pipeline_run_logs_source.sql' },
  { version: 20, file: '020_workspace_scope.sql' },
  { version: 21, file: '021_review_body_backfill_scope.sql' },
  { version: 22, file: '022_review_finding_extracted_by.sql' },
  { version: 23, apply: applyTablePrefix },
  { version: 24, apply: applyTablePrefixFts, requiresFts5: true },
  { version: 25, file: '025_defines_predicate.sql' },
  { version: 26, file: '026_entity_layout.sql' },
  { version: 27, file: '027_entity_layout_degree.sql' },
  { version: 28, file: '028_community_summaries.sql' },
  { version: 29, file: '029_code_edge_predicates.sql' },
  { version: 30, apply: applyFtsIdentifierTokens, requiresFts5: true },
  { version: 31, file: '031_search_events.sql' },
  { version: 32, file: '032_search_event_source.sql' },
  { version: 33, file: '033_review_finding_target_inferred_by.sql' },
  { version: 34, file: '034_review_finding_addressed_signals.sql' },
  { version: 35, file: '035_pipeline_run_skipped.sql' },
  { version: 36, file: '036_review_finding_category_inferred_by.sql' },
  { version: 37, apply: applyReviewTrust },
  { version: 38, apply: applyCommunitySummaryGeneratedBy },
  { version: 39, apply: applyDriftResolutionKind },
  { version: 40, file: '040_drop_search_events.sql' },
  // 41・42 は欠番のまま 43 を先に登録している（下の「未登録の migration」参照）。runner は適用済みの
  // 版の集合で判定し、最大版や連番を見ないので、後から 41・42 を配列の 40 と 43 の間へ入れれば、
  // 43 を当てた既存 DB にも 41 → 42 が当たる。43 は 41・42 が触るテーブルに依存しない。
  { version: 43, apply: applyJudgmentLogEntries },
  // 45 は 44（未登録）を飛ばして先に登録する。44 は後から 43 と 45 の間へ入れる（45 は 44 が触る行に依存しない）
  { version: 45, apply: applyJudgmentLogSources },
  // 46 は列の追加だけ（44 が消す行にも依存しない）
  { version: 46, apply: applyJudgmentMaterials },
]
// 未登録の migration（ファイルはあるが、まだ MIGRATIONS に入れない）:
//   41: 041_drop_spec_sources.ts の applyDestructiveDropSpecSources（設計書のテーブルと派生行の削除）
//   42: 042_rebuild_contentless_fts.ts の applyRebuildContentlessFts（requiresFts5: true。041 で消したノードを FTS から外す）
//   44: 044_purge_legacy_judgment_records.ts の applyDestructivePurgeLegacyJudgmentRecords（MCP が書いた
//       判断・指示・論点の回答と、人が付けた drift の解決・レビューの手動リンクの削除。spec 31.trail/24 §4.1）
// 理由: mcp-trail は main チェックアウトのソースから起動するため、登録した migration はマージ直後に
// 既存 DB へ適用される。リリース前の旧拡張は設計書の取り込みで caravan_spec_documents を読むので、
// 先に消すと取り込みが失敗し、assertOk(runSpec) の throw でドリフト検出まで止まる。
// 44 も同じ理由（リリース前の旧拡張が MCP で行を書き足す）で、加えて当てる前に caravan-book.db を退避する。
// 登録条件: 拡張の新版を Marketplace へリリースした後に、41 → 42 → 44 の順で登録する。41・42 は配列の
// 40 と 43 の間、44 は 43 と 45 の間に置く（登録時は __tests__/runnerUnregistered.test.ts を書き換えること）。

/**
 * 適用済みになるはずの migration 件数 `[FTS5 非対応環境, FTS5 対応環境]`。
 * FTS5 非対応環境では `requiresFts5` の migration が適用されないため 2 値を持つ。
 * テスト側が件数をハードコードすると migration 追加のたびに期待値が陳腐化するため公開する。
 */
export const EXPECTED_MIGRATION_COUNTS: readonly [number, number] = [
  MIGRATIONS.filter((migration) => !migration.requiresFts5).length,
  MIGRATIONS.length,
];

let cachedFts5: WeakMap<CaravanDbConnection, boolean> | null = null;

export function hasFts5(conn: CaravanDbConnection): boolean {
  cachedFts5 ??= new WeakMap();
  const cached = cachedFts5.get(conn);
  if (cached !== undefined) return cached;
  let supported = false;
  try {
    conn.execMany(
      `CREATE VIRTUAL TABLE temp.__fts5_probe USING fts5(content); DROP TABLE temp.__fts5_probe`,
    );
    supported = true;
  } catch (_error) {
    supported = false;
  }
  cachedFts5.set(conn, supported);
  return supported;
}

export function runMigrations(conn: CaravanDbConnection): void {
  conn.execMany(`CREATE TABLE IF NOT EXISTS _migrations (
    version    INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  ) STRICT`);

  const result = conn.exec('SELECT version FROM _migrations');
  const applied = new Set<number>((result[0]?.values ?? []).map((r) => Number(r[0])));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    if (migration.requiresFts5 && !hasFts5(conn)) {
      const ts = new Date().toISOString();
      const migrationLabel = migration.file ?? `v${migration.version}`;
      // eslint-disable-next-line no-console
      console.log(
        `[${ts}] [WARN] trail-caravan-book: migration ${migrationLabel} skipped (SQLite build lacks FTS5)`,
      );
      continue;
    }
    if (migration.apply) {
      migration.apply(conn);
    } else if (migration.file) {
      const sqlPath = path.join(__dirname, migration.file);
      const sql = fs.readFileSync(sqlPath, 'utf8');
      conn.execMany(sql);
    } else {
      throw new Error(
        `trail-caravan-book: migration v${migration.version} has neither file nor apply`,
      );
    }
    conn.run(
      `INSERT INTO _migrations (version, applied_at) VALUES (?, ?)`,
      [migration.version, new Date().toISOString()],
    );
  }
}
