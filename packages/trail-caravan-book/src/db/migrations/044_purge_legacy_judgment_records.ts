import type { CaravanDbConnection } from '../connection/types';
import { ensureJudgmentLogSourceColumns } from './043_judgment_log_entries';

/**
 * 044: MCP の record_* ツールが書いた既存の判断記録を消す（spec 31.trail/24 §4.1・§4.2 の (b)。
 * ユーザー決定 doctrine judgment #143）。以後、導出先は log.md から導出した行だけを持つ。
 *
 * ## 登録の条件（まだ runner.ts の MIGRATIONS に入れていない）
 * **拡張の新版を Marketplace へリリースした後に登録し、当てる前に caravan-book.db を退避する。**
 * mcp-trail は main チェックアウトのソースから起動するため、登録した migration はマージ直後に
 * 既存 DB へ適用される。リリース前の旧拡張は MCP で行を書き足すので、先に消しても書き足される。
 * 消した行は戻せない（log.md に無い判断 #1〜#143 は再現できない）。
 *
 * ## 消すもの（いずれも出所の列が NULL＝log.md 由来でない行）
 * - caravan_doctrine_point_resolutions（論点の回答）。消す判断に属する回答も、出所によらず消す
 * - caravan_doctrine_judgments（判断）
 * - caravan_instruction_sessions（指示とセッションの対応）・caravan_instructions（指示）
 * - caravan_drift_events の人が付けた解決（MCP resolve_drift・HTTP の解決経路）。行は消さず、
 *   resolved_at / resolution_note / resolution_kind を未解決に戻す。機械の自動解決
 *   （resolution_note が `auto:` で始まる）は残す
 * - caravan_review_findings の手動リンク（MCP link_review_to_commit）。現在の対処コミットへの
 *   有効な addresses 辺が確信度 EXTRACTED（手動）のものを未対処に戻し、その辺を消す。
 *   自動リンク（linkAddresses。INFERRED）は残す。未対処に戻した指摘は、次の自動リンクで
 *   条件を満たせば結び直される
 *
 * 消さないもの: caravan_flight_reviews の手動訂正（§4.1 の対象外）、caravan_plan_snapshots の
 * instruction_id（指示が消えると参照先の無い値になるが、プラン指紋は範囲外のため触らない）。
 *
 * テーブルが無ければその手順を飛ばす。出所の列が無ければ（043 の後に旧 DDL で作られたテーブル）
 * 先に足すので、そのテーブルの行はすべて消える。削除は 1 トランザクションで行い、途中で失敗したら
 * ROLLBACK して throw する（記帳されず、次回起動で再試行される）。再適用しても失敗しない。
 */
export function applyDestructivePurgeLegacyJudgmentRecords(conn: CaravanDbConnection): void {
  conn.execMany('BEGIN');
  try {
    ensureJudgmentLogSourceColumns(conn);
    const present = existingTables(conn);
    for (const sql of purgeStatements(present)) conn.execMany(sql);
    conn.execMany('COMMIT');
  } catch (err) {
    // SQLite が先に巻き戻していると ROLLBACK 自体が投げる。原因は元の例外なので、そちらを投げる
    try {
      conn.execMany('ROLLBACK');
    } catch (rollbackErr) {
      const reason = rollbackErr instanceof Error ? (rollbackErr.stack ?? rollbackErr.message) : String(rollbackErr);
      // migration は logger を受け取らない（runner と同じく console へ出す）
      console.error(`[${new Date().toISOString()}] [ERROR] trail-caravan-book: migration 044 rollback failed: ${reason}`);
    }
    throw err;
  }
}

function purgeStatements(present: ReadonlySet<string>): string[] {
  const statements: string[] = [];
  if (present.has('caravan_doctrine_point_resolutions')) {
    const ofLegacyJudgment = present.has('caravan_doctrine_judgments')
      ? ` OR judgment_id IN (SELECT id FROM caravan_doctrine_judgments WHERE source_path IS NULL)`
      : '';
    statements.push(`DELETE FROM caravan_doctrine_point_resolutions WHERE source_path IS NULL${ofLegacyJudgment}`);
  }
  if (present.has('caravan_doctrine_judgments')) {
    statements.push(`DELETE FROM caravan_doctrine_judgments WHERE source_path IS NULL`);
  }
  if (present.has('caravan_instruction_sessions')) {
    statements.push(`DELETE FROM caravan_instruction_sessions WHERE source_path IS NULL`);
  }
  if (present.has('caravan_instructions')) {
    statements.push(`DELETE FROM caravan_instructions WHERE source_path IS NULL`);
  }
  if (present.has('caravan_drift_events')) {
    statements.push(`UPDATE caravan_drift_events
         SET resolved_at = NULL, resolution_note = '', resolution_kind = NULL
       WHERE resolved_at IS NOT NULL
         AND resolution_source_path IS NULL
         AND substr(resolution_note, 1, 5) != 'auto:'`);
  }
  if (present.has('caravan_review_findings')) {
    statements.push(...manualReviewLinkStatements());
  }
  return statements;
}

/**
 * 手動リンクの判定: 指摘の現在の対処コミット（addressed_commit_sha）への addresses 辺が有効
 * （valid_to IS NULL）で、確信度が EXTRACTED のもの。linkReviewToCommit は辺を 1.0 / EXTRACTED で
 * 作り（自動リンクの同じ辺があれば EXTRACTED へ上げ）、linkAddresses は 0.7 / INFERRED で作る。
 * addressed_signals_json では見分けない（手動の付け替えは前の自動リンクの値を残すため）。
 *
 * SHORTCUT: 手動の付け替えで閉じられた前の自動リンクの辺（valid_to 付き）は開き直さない.
 * ceiling: 未対処に戻した指摘の履歴に閉じた辺が残り、同じコミットへの自動リンクは INSERT OR IGNORE で
 * 辺を作り直さない（指摘の addressed_* は入る）. upgrade: 辺の有無で対処を数える読み手が出たら、
 * 閉じた辺の valid_to を戻す手順を足す.
 */
function manualReviewLinkStatements(): string[] {
  return [
    `DROP TABLE IF EXISTS temp.mig044_manual_links`,
    `CREATE TEMP TABLE mig044_manual_links (finding_id TEXT NOT NULL, edge_id TEXT NOT NULL)`,
    `INSERT INTO temp.mig044_manual_links (finding_id, edge_id)
       SELECT f.id, e.id
         FROM caravan_review_findings f
         JOIN caravan_entities c ON c.type = 'Commit' AND c.canonical_name = f.addressed_commit_sha
         JOIN caravan_edges e ON e.subject_entity_id = c.id
                             AND e.object_entity_id = f.finding_entity_id
                             AND e.predicate = 'addresses'
                             AND e.source_type = 'review'
                             AND e.source_ref = 'review_finding#' || f.id
                             AND e.confidence_label = 'EXTRACTED'
                             AND e.valid_to IS NULL
        WHERE f.addressed_commit_sha IS NOT NULL
          AND f.addressed_source_path IS NULL`,
    `UPDATE caravan_review_findings
        SET addressed_commit_sha = NULL, addressed_at = NULL, addressed_signals_json = NULL
      WHERE id IN (SELECT finding_id FROM temp.mig044_manual_links)`,
    `DELETE FROM caravan_edge_invalidations WHERE edge_id IN (SELECT edge_id FROM temp.mig044_manual_links)`,
    `UPDATE caravan_edge_invalidations SET superseding_edge_id = NULL
      WHERE superseding_edge_id IN (SELECT edge_id FROM temp.mig044_manual_links)`,
    `DELETE FROM caravan_edges WHERE id IN (SELECT edge_id FROM temp.mig044_manual_links)`,
    `DROP TABLE temp.mig044_manual_links`,
  ];
}

const PURGE_TABLES = [
  'caravan_doctrine_point_resolutions',
  'caravan_doctrine_judgments',
  'caravan_instruction_sessions',
  'caravan_instructions',
  'caravan_drift_events',
  'caravan_review_findings',
] as const;

function existingTables(conn: CaravanDbConnection): ReadonlySet<string> {
  const placeholders = PURGE_TABLES.map(() => '?').join(', ');
  const rows = conn.exec(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${placeholders})`,
    [...PURGE_TABLES],
  );
  return new Set((rows[0]?.values ?? []).map((r) => String(r[0])));
}
