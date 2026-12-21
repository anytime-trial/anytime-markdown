import {
  CREATE_DOCTRINE_JUDGMENTS,
  CREATE_DOCTRINE_POINT_RESOLUTIONS,
  CREATE_INSTRUCTION_SESSIONS,
  CREATE_INSTRUCTIONS,
} from '@anytime-markdown/trail-activity';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { entityId } from '../../../canonical/entityId';
import { applyDestructivePurgeLegacyJudgmentRecords } from '../044_purge_legacy_judgment_records';
import { runMigrations } from '../runner';

// 044（未登録）: MCP が書いた判断記録を消し、log.md 由来の行だけを残す（spec 31.trail/24 §4.1）

const TS = '2026-12-21T12:11:00.000Z';
const LOG = '/docs/records/tasks/TASK-20261221-x/log.md';

function count(db: BetterSqlite3CaravanDb, sql: string): number {
  return Number(db.exec(sql)[0]?.values[0]?.[0] ?? 0);
}

function ids(db: BetterSqlite3CaravanDb, sql: string): string[] {
  return (db.exec(sql)[0]?.values ?? []).map((r) => String(r[0]));
}

function seedJudgmentTables(db: BetterSqlite3CaravanDb): void {
  for (const ddl of [CREATE_INSTRUCTIONS, CREATE_INSTRUCTION_SESSIONS, CREATE_DOCTRINE_JUDGMENTS, CREATE_DOCTRINE_POINT_RESOLUTIONS]) {
    db.run(ddl);
  }
  for (const [id, src] of [['legacy', null], ['TASK-20261221-x', LOG]] as const) {
    db.run(
      `INSERT INTO caravan_instructions (id, origin_session_id, started_at, created_at, updated_at, source_path)
       VALUES (?, 's', ?, ?, ?, ?)`,
      [id, TS, TS, TS, src],
    );
    db.run(
      `INSERT INTO caravan_instruction_sessions (session_id, instruction_id, sequence, declared_at, source_path)
       VALUES (?, ?, 1, ?, ?)`,
      [`sess-${id}`, id, TS, src],
    );
  }
  for (const [id, src] of [[1, null], [2, LOG]] as const) {
    db.run(
      `INSERT INTO caravan_doctrine_judgments
         (id, session_id, subject, agent_judgment, coverage, judged_at, created_at, updated_at, source_path)
       VALUES (?, 's', ?, 'approve', 'covered', ?, ?, ?, ?)`,
      [id, `subject-${id}`, TS, TS, TS, src],
    );
  }
  // 1: 旧判断の旧回答 / 2: 旧判断に付いた log.md 由来の回答（判断ごと消す）/ 3: log.md 判断の log.md 回答
  for (const [id, judgmentId, src] of [[1, 1, null], [2, 1, LOG], [3, 2, LOG]] as const) {
    db.run(
      `INSERT INTO caravan_doctrine_point_resolutions (id, judgment_id, point_text, answer_text, resolved_at, source_path)
       VALUES (?, ?, ?, 'a', ?, ?)`,
      [id, judgmentId, `p${id}`, TS, src],
    );
  }
}

function seedDrifts(db: BetterSqlite3CaravanDb): void {
  db.run(
    `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES ('e1', 'Concept', 'c', 'C', ?, ?, ?)`,
    [TS, TS, TS],
  );
  const rows: ReadonlyArray<readonly [string, string | null, string, string | null, string | null]> = [
    ['d-mcp', TS, '直した', 'fixed', null],
    ['d-auto', TS, 'auto: drift no longer present', null, null],
    ['d-log', TS, 'log.md の解決', 'accepted_deviation', LOG],
    ['d-open', null, '', null, null],
  ];
  for (const [id, resolvedAt, note, kind, src] of rows) {
    db.run(
      `INSERT INTO caravan_drift_events
         (id, subject_entity_id, predicate, drift_type, severity, detected_at,
          resolved_at, resolution_note, resolution_kind, resolution_source_path)
       VALUES (?, 'e1', ?, 'spec_vs_code', 'warn', ?, ?, ?, ?, ?)`,
      [id, `p-${id}`, TS, resolvedAt, note, kind, src],
    );
  }
}

/** 指摘を手動でコミットへ結んだ状態（指摘の addressed_* と、Commit → addresses → 指摘の 1.0 / EXTRACTED の辺）。 */
function manualLink(db: BetterSqlite3CaravanDb, findingId: string, sha: string): void {
  const commit = entityId('Commit', sha);
  db.run(
    `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Commit', ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    [commit, sha, sha, TS, TS, TS],
  );
  db.run(`UPDATE caravan_review_findings SET addressed_commit_sha = ?, addressed_at = ? WHERE id = ?`, [sha, TS, findingId]);
  db.run(
    `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, valid_to, recorded_at,
                                source_type, source_ref, confidence, confidence_label, modality)
     VALUES (?, ?, 'addresses', ?, ?, NULL, ?, 'review', ?, 1.0, 'EXTRACTED', 'asserted')`,
    [entityId('edge', `addresses:${commit}:ent-${findingId}`), commit, `ent-${findingId}`, TS, TS, `review_finding#${findingId}`],
  );
}

function seedFindings(db: BetterSqlite3CaravanDb): void {
  db.run(
    `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES ('rev1', 'Review', 'rev1', 'rev1', ?, ?, ?)`,
    [TS, TS, TS],
  );
  db.run(
    `INSERT INTO caravan_reviews (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewed_at, recorded_at)
     VALUES ('r1', 'review_doc', 'r.md', 'rev1', 'code', 't', ?, ?)`,
    [TS, TS],
  );
  ['rf-manual', 'rf-auto', 'rf-log'].forEach((id, i) => {
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, 'ReviewFinding', ?, ?, ?, ?, ?)`,
      [`ent-${id}`, id, id, TS, TS, TS],
    );
    db.run(
      `INSERT INTO caravan_review_findings
         (id, review_id, finding_entity_id, finding_index, target_file_path, category, severity, finding_text, recorded_at)
       VALUES (?, 'r1', ?, ?, 'a.ts', 'logic', 'error', 'x', ?)`,
      [id, `ent-${id}`, i, TS],
    );
  });
  // 手動リンク（削除した MCP link_review_to_commit が書いていた形: 指摘の addressed_* と 1.0 / EXTRACTED の辺）
  manualLink(db, 'rf-manual', 'aaaaaaa');
  // 自動リンク（linkAddresses と同じ値: 0.7 / INFERRED と addressed_signals_json）
  const commit = entityId('Commit', 'bbbbbbb');
  db.run(
    `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Commit', 'bbbbbbb', 'bbbbbbb', ?, ?, ?)`,
    [commit, TS, TS, TS],
  );
  db.run(
    `UPDATE caravan_review_findings SET addressed_commit_sha = 'bbbbbbb', addressed_at = ?, addressed_signals_json = '["text"]'
      WHERE id = 'rf-auto'`,
    [TS],
  );
  db.run(
    `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, valid_to, recorded_at,
                                source_type, source_ref, confidence, confidence_label, modality)
     VALUES ('edge-auto', ?, 'addresses', 'ent-rf-auto', ?, NULL, ?, 'review', 'review_finding#rf-auto', 0.7, 'INFERRED', 'asserted')`,
    [commit, TS, TS],
  );
  // log.md 由来の対処（取り込みが付ける。辺は手動と同じ EXTRACTED でも、出所の列で残す）
  manualLink(db, 'rf-log', 'ccccccc');
  db.run(`UPDATE caravan_review_findings SET addressed_source_path = ? WHERE id = 'rf-log'`, [LOG]);
}

function makeDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  runMigrations(db);
  seedJudgmentTables(db);
  seedDrifts(db);
  seedFindings(db);
  return db;
}

describe('applyDestructivePurgeLegacyJudgmentRecords（044・未登録）', () => {
  let db: BetterSqlite3CaravanDb;
  beforeEach(() => {
    db = makeDb();
  });
  afterEach(() => db.close());

  it('判断・論点の回答・指示・セッションの対応は log.md 由来の行だけを残す', () => {
    applyDestructivePurgeLegacyJudgmentRecords(db);
    expect(ids(db, 'SELECT id FROM caravan_instructions')).toEqual(['TASK-20261221-x']);
    expect(ids(db, 'SELECT session_id FROM caravan_instruction_sessions')).toEqual(['sess-TASK-20261221-x']);
    expect(ids(db, 'SELECT id FROM caravan_doctrine_judgments')).toEqual(['2']);
    expect(ids(db, 'SELECT id FROM caravan_doctrine_point_resolutions')).toEqual(['3']);
  });

  it('人が付けた drift の解決だけを未解決に戻し、自動解決と log.md の解決は残す', () => {
    applyDestructivePurgeLegacyJudgmentRecords(db);
    const rows = db.exec(
      `SELECT id, resolved_at, resolution_note, resolution_kind FROM caravan_drift_events ORDER BY id`,
    )[0]?.values;
    expect(rows).toEqual([
      ['d-auto', TS, 'auto: drift no longer present', null],
      ['d-log', TS, 'log.md の解決', 'accepted_deviation'],
      ['d-mcp', null, '', null],
      ['d-open', null, '', null],
    ]);
  });

  it('レビューの手動リンクを外して辺を消し、自動リンクと log.md の対処は残す', () => {
    applyDestructivePurgeLegacyJudgmentRecords(db);
    const rows = db.exec(
      `SELECT id, addressed_commit_sha, addressed_at IS NOT NULL FROM caravan_review_findings ORDER BY id`,
    )[0]?.values;
    expect(rows).toEqual([
      ['rf-auto', 'bbbbbbb', 1],
      ['rf-log', 'ccccccc', 1],
      ['rf-manual', null, 0],
    ]);
    expect(ids(db, `SELECT source_ref FROM caravan_edges WHERE predicate = 'addresses' ORDER BY source_ref`)).toEqual([
      'review_finding#rf-auto',
      'review_finding#rf-log',
    ]);
  });

  it('再適用しても失敗せず、何も変えない', () => {
    applyDestructivePurgeLegacyJudgmentRecords(db);
    const snapshot = () =>
      [
        'caravan_instructions',
        'caravan_doctrine_judgments',
        'caravan_doctrine_point_resolutions',
        'caravan_edges',
      ].map((t) => count(db, `SELECT COUNT(*) FROM ${t}`));
    const before = snapshot();
    expect(() => applyDestructivePurgeLegacyJudgmentRecords(db)).not.toThrow();
    expect(snapshot()).toEqual(before);
  });

  it('途中で失敗したら ROLLBACK して throw し、何も消さない', () => {
    db.run(
      `CREATE TRIGGER fail_on_instruction_delete BEFORE DELETE ON caravan_instructions
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    expect(() => applyDestructivePurgeLegacyJudgmentRecords(db)).toThrow(/boom/);
    expect(count(db, 'SELECT COUNT(*) FROM caravan_doctrine_judgments')).toBe(2);
    expect(count(db, 'SELECT COUNT(*) FROM caravan_instruction_sessions')).toBe(2);
    expect(count(db, 'SELECT COUNT(*) FROM caravan_instructions')).toBe(2);
    expect(count(db, `SELECT COUNT(*) FROM caravan_drift_events WHERE resolved_at IS NOT NULL`)).toBe(3);
  });

  it('ROLLBACK も失敗したら、それをログに残して元の例外を投げる', () => {
    db.run(
      `CREATE TRIGGER fail_on_instruction_delete BEFORE DELETE ON caravan_instructions
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    const conn = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== 'execMany') return Reflect.get(target, prop, receiver);
        return (sql: string) => {
          if (sql === 'ROLLBACK') {
            target.execMany('ROLLBACK');
            throw new Error('rollback failed');
          }
          target.execMany(sql);
        };
      },
    });
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(() => applyDestructivePurgeLegacyJudgmentRecords(conn)).toThrow(/boom/);
      expect(spy.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining('044 rollback failed')]);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('applyDestructivePurgeLegacyJudgmentRecords: テーブル・列の欠け', () => {
  it('他所が作るテーブルが無くても失敗しない', () => {
    const db = BetterSqlite3CaravanDb.openInCaravan();
    try {
      runMigrations(db);
      expect(() => applyDestructivePurgeLegacyJudgmentRecords(db)).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('出所の列が無いテーブル（旧 DDL）は列を足し、すべての行を消す', () => {
    const db = BetterSqlite3CaravanDb.openInCaravan();
    try {
      runMigrations(db);
      db.run(`CREATE TABLE caravan_instructions (id TEXT PRIMARY KEY) STRICT`);
      db.run(`INSERT INTO caravan_instructions (id) VALUES ('old')`);
      applyDestructivePurgeLegacyJudgmentRecords(db);
      expect(count(db, 'SELECT COUNT(*) FROM caravan_instructions')).toBe(0);
    } finally {
      db.close();
    }
  });
});
