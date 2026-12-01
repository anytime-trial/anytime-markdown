import type { CaravanDbConnection } from '../connection/types';

/**
 * 039: ずれの解消の区分 caravan_drift_events.resolution_kind（mcp-trail 提案 K8・FR-50）。
 *
 * `fixed` は是正した、`accepted_deviation` は意図的な逸脱として受け入れた、を表す。区別しないと、
 * 規範からの逸脱を認めた記録と直した記録が同じ「解消済み」に混ざり、後から逸脱の一覧を作れない。
 *
 * NULL は「区分不明」。既存の解消済み行と自動解決（`auto:` で始まる note）の行はこれに当たる。
 * 区分は解消済みの行にしか付かない（CHECK）。NULL 許容の純追加で、既存行はそのまま残る。
 * 追加の前に列の有無を確かめるので、SQL ファイルでなく code 移行にしている（037・038 と同じ理由）。
 */
export function applyDriftResolutionKind(conn: CaravanDbConnection): void {
  const rows = conn.exec(
    `SELECT 1 FROM pragma_table_info('caravan_drift_events') WHERE name = 'resolution_kind'`,
  );
  if ((rows[0]?.values.length ?? 0) > 0) return;
  conn.execMany(
    `ALTER TABLE caravan_drift_events ADD COLUMN resolution_kind TEXT
       CHECK (resolution_kind IS NULL
              OR (resolved_at IS NOT NULL AND resolution_kind IN ('fixed', 'accepted_deviation')))`,
  );
}
