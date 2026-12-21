import { entityId } from '../../canonical/entityId';
import type { CaravanDbConnection } from '../../db/connection/types';

/** 判断ログの取り込みの警告・失敗を積む caravan_failed_items.scope（FR-JL-5）。 */
export const JUDGMENT_LOG_FAILED_SCOPE = 'judgment_log';

/** 導出先のうち、他所（FlightRecordDatabase・mcp-trail）が作るため無いことがあるテーブル。 */
export const EXTERNAL_TARGET_TABLES = [
  'caravan_instructions',
  'caravan_instruction_sessions',
  'caravan_doctrine_judgments',
  'caravan_doctrine_point_resolutions',
  'caravan_flight_reviews',
] as const;
export type ExternalTargetTable = (typeof EXTERNAL_TARGET_TABLES)[number];

export function existingTables(db: CaravanDbConnection): ReadonlySet<string> {
  const rows = db.exec(`SELECT name FROM sqlite_master WHERE type = 'table'`);
  return new Set((rows[0]?.values ?? []).map((r) => String(r[0])));
}

/** `addresses` 辺の ID（linkReviewToCommit / linkAddresses と同じ組み立て）。 */
export function addressesEdgeId(commitSha: string, findingEntityId: string): string {
  return entityId('edge', `addresses:${entityId('Commit', commitSha)}:${findingEntityId}`);
}

/**
 * 1 つの log.md から導出した行を消す・戻す（FR-JL-2 のファイル単位の置き換えの前半）。
 * 呼び出し側のトランザクションの中で呼ぶ。throw はそのまま上げる（ロールバックさせるため）。
 *
 * 副作用: caravan-book.db の項目表・指示・セッション・判断・論点の回答の行の DELETE と、
 * drift・指摘・振り返りの行のうちこのファイルが入れた列の巻き戻し（UPDATE）、警告の DELETE。
 */
export function clearJudgmentLogDerivedRows(
  db: CaravanDbConnection,
  sourcePath: string,
  tables: ReadonlySet<string>,
  now: string,
): void {
  db.run(`DELETE FROM caravan_judgment_log_entries WHERE source_path = ?`, [sourcePath]);
  if (tables.has('caravan_doctrine_point_resolutions')) {
    db.run(`DELETE FROM caravan_doctrine_point_resolutions WHERE source_path = ?`, [sourcePath]);
    if (tables.has('caravan_doctrine_judgments')) {
      // FK の CASCADE は接続が foreign_keys=OFF だと効かないので、親を消す前に子を明示的に消す
      db.run(
        `DELETE FROM caravan_doctrine_point_resolutions
          WHERE judgment_id IN (SELECT id FROM caravan_doctrine_judgments WHERE source_path = ?)`,
        [sourcePath],
      );
    }
  }
  for (const table of ['caravan_doctrine_judgments', 'caravan_instruction_sessions', 'caravan_instructions']) {
    if (tables.has(table)) db.run(`DELETE FROM ${table} WHERE source_path = ?`, [sourcePath]);
  }
  resetDriftResolutions(db, sourcePath);
  resetReviewAddresses(db, sourcePath);
  if (tables.has('caravan_flight_reviews')) resetFlightCorrections(db, sourcePath, now);
  db.run(
    `DELETE FROM caravan_failed_items
      WHERE scope = ? AND substr(item_key, 1, length(?) + 1) = ? || '#'`,
    [JUDGMENT_LOG_FAILED_SCOPE, sourcePath, sourcePath],
  );
}

/**
 * このファイルが入れた drift の解決を未解決へ戻す。
 *
 * ドリフト検出は人手の解決（resolution_note が `auto:` で始まらない）を開き直さないが、自動解決の行は
 * 開き直し（resolved_at = NULL）と再度の自動解決をする。そのとき resolution_source_path だけが残る
 * （検出はこの列を知らない）。その行の解決はもうこのファイルのものではないので、出所だけを外し、
 * 解決には触れない。
 */
function resetDriftResolutions(db: CaravanDbConnection, sourcePath: string): void {
  db.run(
    `UPDATE caravan_drift_events SET resolution_source_path = NULL
      WHERE resolution_source_path = ? AND (resolved_at IS NULL OR resolution_note LIKE 'auto:%')`,
    [sourcePath],
  );
  db.run(
    `UPDATE caravan_drift_events
        SET resolved_at = NULL, resolution_note = '', resolution_kind = NULL, resolution_source_path = NULL
      WHERE resolution_source_path = ?`,
    [sourcePath],
  );
}

/**
 * このファイルが入れた指摘の対処を外し、作った `addresses` 辺（EXTRACTED）を消す。
 *
 * 未対処へ戻すだけで、自動リンクの再計算はしない。次の review の取り込み（linkAddresses）が
 * addressed_at IS NULL の指摘として照合し直し、合えば辺を INFERRED で作り直す。
 */
function resetReviewAddresses(db: CaravanDbConnection, sourcePath: string): void {
  const rows = db.exec(
    `SELECT id, addressed_commit_sha, finding_entity_id FROM caravan_review_findings WHERE addressed_source_path = ?`,
    [sourcePath],
  );
  for (const r of rows[0]?.values ?? []) {
    const [findingId, sha, findingEntityId] = [String(r[0]), r[1], String(r[2])];
    if (typeof sha === 'string') {
      const edgeId = addressesEdgeId(sha, findingEntityId);
      db.run(`DELETE FROM caravan_edge_invalidations WHERE edge_id = ?`, [edgeId]);
      db.run(`UPDATE caravan_edge_invalidations SET superseding_edge_id = NULL WHERE superseding_edge_id = ?`, [edgeId]);
      db.run(
        `DELETE FROM caravan_edges WHERE id = ? AND source_ref = ? AND confidence_label = 'EXTRACTED'`,
        [edgeId, `review_finding#${findingId}`],
      );
    }
    db.run(
      `UPDATE caravan_review_findings
          SET addressed_commit_sha = NULL, addressed_at = NULL, addressed_signals_json = NULL,
              addressed_source_path = NULL
        WHERE id = ?`,
      [findingId],
    );
  }
}

/**
 * このファイルが入れた振り返りの手動訂正を、機械集計の状態へ戻す。
 *
 * 訂正の前の自己評価（outcome_source='self'）は上書き済みで復元できない。自己評価は Stop フックで
 * 1 回だけ入るので、戻す先は機械集計の既定（outcome='unknown'・tags '[]'・notes ''）にする。
 * 同じ訂正が log.md に残っていれば、同じトランザクションで入れ直されるので結果は変わらない。
 * 変わるのは訂正を消した（ファイルを書き換えた・消した）ときだけ。
 * SHORTCUT: 訂正前の自己評価を退避しない. ceiling: 訂正を消すと自己評価ではなく unknown に戻る.
 * upgrade: 訂正を取り消す運用が出てきたら、訂正前の outcome 系列を退避する列を足す.
 */
function resetFlightCorrections(db: CaravanDbConnection, sourcePath: string, now: string): void {
  db.run(
    `UPDATE caravan_flight_reviews
        SET outcome = 'unknown', outcome_source = 'machine', tags = '[]', notes = '',
            correction_source_path = NULL, updated_at = ?
      WHERE correction_source_path = ?`,
    [now, sourcePath],
  );
}
