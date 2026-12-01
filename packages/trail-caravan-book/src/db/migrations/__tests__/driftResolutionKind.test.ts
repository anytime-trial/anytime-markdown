import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../migrations/runner';
import { applyDriftResolutionKind } from '../039_drift_resolution_kind';
import { resolveDrift } from '../../../retrieve/resolveDrift';
import { detectDrift } from '../../../retrieve/detectDrift';

// K8（FR-50）: ずれの解消を「是正」と「意図的な逸脱」に分けて記録する

const TS = '2026-12-01T00:00:00.000Z';
const logger = { info: () => {}, warn: () => {}, error: () => {} };

function makeDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  runMigrations(db);
  db.run(
    `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES ('e1', 'Concept', 'c', 'C', ?, ?, ?)`,
    [TS, TS, TS],
  );
  return db;
}

function insertEvent(db: BetterSqlite3CaravanDb, id: string, predicate: string): void {
  db.run(
    `INSERT INTO caravan_drift_events (id, subject_entity_id, predicate, drift_type, severity, detected_at)
     VALUES (?, 'e1', ?, 'spec_vs_code', 'warn', ?)`,
    [id, predicate, TS],
  );
}

describe('migration 039: caravan_drift_events.resolution_kind', () => {
  it('列を足して記帳する。再適用しても失敗しない', () => {
    const db = makeDb();
    try {
      const cols = db.exec(`SELECT name FROM pragma_table_info('caravan_drift_events')`)[0]?.values.map((r) => r[0]);
      expect(cols).toContain('resolution_kind');
      expect(db.exec(`SELECT 1 FROM _migrations WHERE version = 39`)[0]?.values ?? []).toHaveLength(1);
      expect(() => applyDriftResolutionKind(db)).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('区分は決まった 2 値だけで、未解消の行には付けられない', () => {
    const db = makeDb();
    try {
      insertEvent(db, 'ev1', 'p1');
      expect(() => db.run(`UPDATE caravan_drift_events SET resolution_kind = 'fixed' WHERE id = 'ev1'`)).toThrow(/CHECK/);
      expect(() =>
        db.run(`UPDATE caravan_drift_events SET resolved_at = ?, resolution_kind = 'other' WHERE id = 'ev1'`, [TS]),
      ).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });
});

describe('resolveDrift / detectDrift の区分', () => {
  it.each(['fixed', 'accepted_deviation'] as const)('%s を記録し、detectDrift が返す', (kind) => {
    const db = makeDb();
    try {
      insertEvent(db, 'ev1', 'p1');
      expect(resolveDrift({ db, event_id: 'ev1', resolution_note: 'n', kind, resolved_at: TS, logger })).toEqual({ resolved: true, event_id: 'ev1' });
      const [ev] = detectDrift({ db, unresolved_only: false, logger });
      expect(ev).toMatchObject({ event_id: 'ev1', resolved_at: TS, resolution_kind: kind });
    } finally {
      db.close();
    }
  });

  // K8 独立レビュー指摘: HTTP の解消経路は migration を走らせないので、039 より前の DB でも
  // 区分なし（null）の解消は通る
  it('resolution_kind 列の無い DB でも、区分 null の解消は通る', () => {
    const db = makeDb();
    try {
      db.run(`ALTER TABLE caravan_drift_events DROP COLUMN resolution_kind`);
      insertEvent(db, 'ev1', 'p1');
      expect(resolveDrift({ db, event_id: 'ev1', resolution_note: 'n', kind: null, resolved_at: TS, logger })).toEqual({ resolved: true, event_id: 'ev1' });
    } finally {
      db.close();
    }
  });

  it('未解消の行の区分は null を返す', () => {
    const db = makeDb();
    try {
      insertEvent(db, 'ev1', 'p1');
      expect(detectDrift({ db, logger })[0]?.resolution_kind).toBeNull();
    } finally {
      db.close();
    }
  });
});
