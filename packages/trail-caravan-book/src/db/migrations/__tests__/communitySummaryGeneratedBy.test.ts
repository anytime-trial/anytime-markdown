import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../runner';
import { applyCommunitySummaryGeneratedBy } from '../038_community_summary_generated_by';

// K5（FR-40）: migration 038 は caravan_community_summaries に generated_by を純追加する

function columnNames(conn: BetterSqlite3CaravanDb): unknown[] {
  return conn.exec(`SELECT name FROM pragma_table_info('caravan_community_summaries')`)[0]?.values.map((r) => r[0]) ?? [];
}

describe('migration 038: caravan_community_summaries.generated_by', () => {
  it('列を足して記帳する', () => {
    const conn = BetterSqlite3CaravanDb.openInCaravan();
    try {
      runMigrations(conn);
      expect(columnNames(conn)).toContain('generated_by');
      expect(conn.exec(`SELECT 1 FROM _migrations WHERE version = 38`)[0]?.values ?? []).toHaveLength(1);
    } finally {
      conn.close();
    }
  });

  it('既存の要約行は NULL のまま残す', () => {
    const conn = BetterSqlite3CaravanDb.openInCaravan();
    try {
      runMigrations(conn);
      conn.run(`ALTER TABLE caravan_community_summaries DROP COLUMN generated_by`);
      conn.run(
        `INSERT INTO caravan_community_summaries
           (stable_key, name, summary, member_count, graph_version, community_id, generated_at, updated_at)
         VALUES ('k', 'n', 's', 1, 'v1', 1, '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z')`,
      );
      applyCommunitySummaryGeneratedBy(conn);
      expect(conn.exec(`SELECT generated_by FROM caravan_community_summaries`)[0]?.values[0][0]).toBeNull();
    } finally {
      conn.close();
    }
  });

  it('列が既にあっても失敗しない（列追加の後、記帳の前に落ちた DB を再開できる）', () => {
    const conn = BetterSqlite3CaravanDb.openInCaravan();
    try {
      runMigrations(conn);
      expect(() => applyCommunitySummaryGeneratedBy(conn)).not.toThrow();
    } finally {
      conn.close();
    }
  });
});
