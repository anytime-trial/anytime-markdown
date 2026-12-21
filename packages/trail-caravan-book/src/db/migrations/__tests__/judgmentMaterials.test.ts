import { CREATE_DOCTRINE_JUDGMENTS } from '@anytime-markdown/trail-activity';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { ensureJudgmentLogSourceColumns } from '../043_judgment_log_entries';
import { ensureJudgmentMaterialsColumns } from '../046_judgment_materials';
import { runMigrations } from '../runner';

// 046: 承認の判断の材料と成果物版の列（spec 31.trail/24 §2.3）

const TS = '2026-12-21T12:11:00.000Z';

function columns(db: BetterSqlite3CaravanDb, table: string): string[] {
  return (db.exec(`SELECT name FROM pragma_table_info('${table}')`)[0]?.values ?? []).map((r) => String(r[0]));
}

/** 046 より前の DDL で作られたテーブルを、新しい DDL から 2 列を落として模す */
function createLegacyJudgments(db: BetterSqlite3CaravanDb): void {
  db.run(CREATE_DOCTRINE_JUDGMENTS);
  db.run(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN artifact_versions_json`);
  db.run(`ALTER TABLE caravan_doctrine_judgments DROP COLUMN materials_json`);
}

function insertJudgment(db: BetterSqlite3CaravanDb, materials: string | null, artifactVersions: string | null): void {
  db.run(
    `INSERT INTO caravan_doctrine_judgments
       (session_id, subject, agent_judgment, coverage, judged_at, created_at, updated_at, materials_json, artifact_versions_json)
     VALUES ('s', ?, 'escalate', 'silent', ?, ?, ?, ?, ?)`,
    [`subject-${Math.random()}`, TS, TS, TS, materials, artifactVersions],
  );
}

describe('migration 046: caravan_doctrine_judgments の材料の列', () => {
  it('テーブルが無ければ作らずに記帳する', () => {
    const db = BetterSqlite3CaravanDb.openInCaravan();
    try {
      runMigrations(db);
      expect(columns(db, 'caravan_doctrine_judgments')).toEqual([]);
      const versions = (db.exec('SELECT version FROM _migrations')[0]?.values ?? []).map((r) => Number(r[0]));
      expect(versions).toContain(46);
    } finally {
      db.close();
    }
  });

  it('旧 DDL のテーブルへ末尾に 2 列を足す。冪等で、新しい DDL と列順が一致する', () => {
    const db = BetterSqlite3CaravanDb.openInCaravan();
    const fresh = BetterSqlite3CaravanDb.openInCaravan();
    try {
      createLegacyJudgments(db);
      expect(columns(db, 'caravan_doctrine_judgments')).not.toContain('materials_json');
      runMigrations(db);
      ensureJudgmentLogSourceColumns(db);
      ensureJudgmentMaterialsColumns(db);
      fresh.run(CREATE_DOCTRINE_JUDGMENTS);
      expect(columns(db, 'caravan_doctrine_judgments')).toEqual(columns(fresh, 'caravan_doctrine_judgments'));
      expect(columns(db, 'caravan_doctrine_judgments').slice(-2)).toEqual(['materials_json', 'artifact_versions_json']);
    } finally {
      db.close();
      fresh.close();
    }
  });

  it.each([
    ['新しい DDL', (db: BetterSqlite3CaravanDb) => db.run(CREATE_DOCTRINE_JUDGMENTS)],
    [
      '旧 DDL へ ALTER',
      (db: BetterSqlite3CaravanDb) => {
        createLegacyJudgments(db);
        ensureJudgmentMaterialsColumns(db);
      },
    ],
  ])('%s: materials_json はオブジェクト、artifact_versions_json は配列だけを受ける（NULL 可）', (_label, setup) => {
    const db = BetterSqlite3CaravanDb.openInCaravan();
    try {
      setup(db);
      insertJudgment(db, null, null);
      insertJudgment(db, '{"rationale":"r","rejected":[],"premortem":"p"}', '[{"path":"/a.md","version":"abcdef1"}]');
      expect(() => insertJudgment(db, '[]', null)).toThrow(/CHECK/);
      expect(() => insertJudgment(db, 'not json', null)).toThrow(/CHECK/);
      expect(() => insertJudgment(db, null, '{}')).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });
});
