import {
  CREATE_DOCTRINE_JUDGMENTS,
  CREATE_DOCTRINE_POINT_RESOLUTIONS,
  CREATE_FLIGHT_REVIEWS,
  CREATE_INSTRUCTION_SESSIONS,
  CREATE_INSTRUCTIONS,
} from '@anytime-markdown/trail-activity';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { applyJudgmentLogEntries, ensureJudgmentLogSourceColumns } from '../043_judgment_log_entries';
import { runMigrations } from '../runner';

// 043: 判断ログの取り込み先（spec 31.trail/24 §3.1 FR-JL-2/3・§4.2 (a)）

const TS = '2026-12-21T12:11:00.000Z';

function columns(db: BetterSqlite3CaravanDb, table: string): string[] {
  return (db.exec(`SELECT name FROM pragma_table_info('${table}')`)[0]?.values ?? []).map((r) => String(r[0]));
}

function insertEntry(db: BetterSqlite3CaravanDb, overrides: Record<string, string | number> = {}): void {
  const row = {
    task_id: 'TASK-20261221-judgment-log-ingest',
    session_id: '723b42ec-67bc-4ad3-95ae-41581ae6dd68',
    entry_at: TS,
    label: '決定',
    body: 'x',
    children_json: '[]',
    source_path: '/docs/records/tasks/TASK-20261221-judgment-log-ingest/log.md',
    line_no: 5,
    created_at: TS,
    ...overrides,
  };
  const keys = Object.keys(row);
  db.run(
    `INSERT INTO caravan_judgment_log_entries (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    Object.values(row),
  );
}

describe('migration 043: caravan_judgment_log_entries', () => {
  let db: BetterSqlite3CaravanDb;
  beforeEach(() => {
    db = BetterSqlite3CaravanDb.openInCaravan();
    runMigrations(db);
  });
  afterEach(() => db.close());

  it('表を作って記帳する。再適用しても失敗しない', () => {
    expect(columns(db, 'caravan_judgment_log_entries')).toEqual([
      'id',
      'task_id',
      'session_id',
      'entry_at',
      'label',
      'body',
      'children_json',
      'source_path',
      'line_no',
      'created_at',
    ]);
    expect(db.exec(`SELECT 1 FROM _migrations WHERE version = 43`)[0]?.values ?? []).toHaveLength(1);
    expect(() => applyJudgmentLogEntries(db)).not.toThrow();
    insertEntry(db);
    expect(db.exec('SELECT COUNT(*) FROM caravan_judgment_log_entries')[0]?.values).toEqual([[1]]);
  });

  it.each([
    ['label', '感想'],
    ['task_id', 'TASK-x'],
    ['entry_at', '2026-12-21 12:11'],
    ['children_json', '{}'],
    ['source_path', ''],
    ['line_no', 0],
    ['session_id', ''],
  ])('CHECK で %s=%p を拒む', (col, value) => {
    expect(() => insertEntry(db, { [col]: value })).toThrow(/CHECK/);
  });

  it('同じファイルの同じ行は 1 件だけ', () => {
    insertEntry(db);
    expect(() => insertEntry(db)).toThrow(/UNIQUE/);
  });

  it('drift と レビュー指摘に出所の列を足す', () => {
    expect(columns(db, 'caravan_drift_events')).toContain('resolution_source_path');
    expect(columns(db, 'caravan_review_findings')).toContain('addressed_source_path');
  });

  it('他所が作る導出先は、在るときだけ列を足し、無ければ作らない', () => {
    for (const t of ['caravan_instructions', 'caravan_doctrine_judgments', 'caravan_flight_reviews']) {
      expect(columns(db, t)).toEqual([]);
    }
  });
});

describe('ensureJudgmentLogSourceColumns: 他所が作るテーブル', () => {
  it('旧 DDL（出所の列なし）で作られたテーブルへ列を足す。冪等', () => {
    const db = BetterSqlite3CaravanDb.openInCaravan();
    try {
      runMigrations(db);
      // 043 の後に旧 DDL の書き手が作った状況を、列を持たない最小のテーブルで模す
      db.run(`CREATE TABLE caravan_instructions (id TEXT PRIMARY KEY) STRICT`);
      db.run(`CREATE TABLE caravan_instruction_sessions (session_id TEXT PRIMARY KEY) STRICT`);
      db.run(`CREATE TABLE caravan_doctrine_judgments (id INTEGER PRIMARY KEY) STRICT`);
      db.run(`CREATE TABLE caravan_doctrine_point_resolutions (id INTEGER PRIMARY KEY) STRICT`);
      db.run(`CREATE TABLE caravan_flight_reviews (id INTEGER PRIMARY KEY) STRICT`);
      ensureJudgmentLogSourceColumns(db);
      ensureJudgmentLogSourceColumns(db);
      for (const t of [
        'caravan_instructions',
        'caravan_instruction_sessions',
        'caravan_doctrine_judgments',
        'caravan_doctrine_point_resolutions',
      ]) {
        expect(columns(db, t)).toEqual([t === 'caravan_instruction_sessions' ? 'session_id' : 'id', 'source_path']);
      }
      expect(columns(db, 'caravan_flight_reviews')).toEqual(['id', 'correction_source_path']);
      expect(() => db.run(`INSERT INTO caravan_instructions (id, source_path) VALUES ('a', '')`)).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });

  it('新しい DDL で作ったテーブルは最初から列を持ち、ALTER と同じ CHECK が効く', () => {
    const db = BetterSqlite3CaravanDb.openInCaravan();
    try {
      for (const ddl of [
        CREATE_INSTRUCTIONS,
        CREATE_INSTRUCTION_SESSIONS,
        CREATE_DOCTRINE_JUDGMENTS,
        CREATE_DOCTRINE_POINT_RESOLUTIONS,
        CREATE_FLIGHT_REVIEWS,
      ]) {
        db.run(ddl);
      }
      runMigrations(db);
      expect(columns(db, 'caravan_instructions')).toContain('source_path');
      expect(columns(db, 'caravan_doctrine_point_resolutions')).toContain('source_path');
      expect(columns(db, 'caravan_flight_reviews')).toContain('correction_source_path');
      expect(() =>
        db.run(
          `INSERT INTO caravan_instructions (id, origin_session_id, started_at, created_at, updated_at, source_path)
           VALUES ('i', 's', ?, ?, ?, '')`,
          [TS, TS, TS],
        ),
      ).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });
});
