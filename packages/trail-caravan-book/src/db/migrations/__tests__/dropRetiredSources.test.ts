import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { rebuildContentlessFtsIndexes } from '../../../maintenance/rebuildContentlessFts';
import { runMigrations } from '../runner';

// 040: 廃止した情報源（検索履歴 caravan_search_events・設計書の取り込み）を削除する

const AT = '2026-12-01T00:00:00.000Z';

function tableExists(db: BetterSqlite3CaravanDb, name: string): boolean {
  const rows = db.exec(`SELECT 1 FROM sqlite_master WHERE type IN ('table', 'index') AND name = ?`, [name]);
  return (rows[0]?.values.length ?? 0) > 0;
}

function ids(db: BetterSqlite3CaravanDb, sql: string): string[] {
  return (db.exec(sql)[0]?.values ?? []).map((r) => String(r[0]));
}

/** 040 未適用の既存 DB を再現する（v40 の記帳を外し、008 / 014 適用後の設計書テーブルを戻す）。 */
function recreatePre040SpecTables(db: BetterSqlite3CaravanDb): void {
  db.run(`DELETE FROM _migrations WHERE version = 40`);
  db.execMany(`
    CREATE TABLE caravan_spec_documents (
      id TEXT PRIMARY KEY, rel_path TEXT NOT NULL UNIQUE, type TEXT NOT NULL, title TEXT NOT NULL,
      c4_scope_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL, source_hash TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '', embedding BLOB, recorded_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE caravan_spec_doc_entities (
      spec_doc_id TEXT NOT NULL REFERENCES caravan_spec_documents(id) ON DELETE CASCADE,
      entity_id   TEXT NOT NULL REFERENCES caravan_entities(id),
      line_hint   INTEGER,
      PRIMARY KEY (spec_doc_id, entity_id)
    ) STRICT;
    CREATE INDEX idx_caravan_spec_doc_entities_entity ON caravan_spec_doc_entities(entity_id);
  `);
}

describe('migration 040: drop_retired_sources', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig040-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    db.run('PRAGMA foreign_keys = ON');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('新規 DB では検索履歴と設計書のテーブルが残らず、040 が記帳される', () => {
    runMigrations(db);
    expect(tableExists(db, 'caravan_search_events')).toBe(false);
    expect(tableExists(db, 'idx_caravan_search_events_occurred_at')).toBe(false);
    expect(tableExists(db, 'caravan_spec_documents')).toBe(false);
    expect(tableExists(db, 'caravan_spec_doc_entities')).toBe(false);
    expect(db.exec(`SELECT 1 FROM _migrations WHERE version = 40`)[0]?.values ?? []).toHaveLength(1);
  });

  it('039 まで適用済みで行の入った DB を開くと、040 が検索履歴をテーブルごと消す', () => {
    runMigrations(db);
    db.run(`DELETE FROM _migrations WHERE version = 40`);
    db.execMany(`
      CREATE TABLE caravan_search_events (
        id TEXT PRIMARY KEY, occurred_at TEXT NOT NULL, kind TEXT NOT NULL, query TEXT NOT NULL,
        result_count INTEGER, entity_id TEXT, source TEXT NOT NULL DEFAULT 'screen',
        origin TEXT, hit_entity_ids TEXT
      ) STRICT;
      CREATE INDEX idx_caravan_search_events_occurred_at ON caravan_search_events(occurred_at);
      INSERT INTO caravan_search_events (id, occurred_at, kind, query) VALUES ('e1', '2026-12-01T00:00:00.000Z', 'search', 'q');
    `);
    expect(tableExists(db, 'caravan_search_events')).toBe(true);

    runMigrations(db);

    expect(tableExists(db, 'caravan_search_events')).toBe(false);
    expect(tableExists(db, 'idx_caravan_search_events_occurred_at')).toBe(false);
  });

  describe('設計書の取り込みが残したデータ', () => {
    const entity = (id: string, type: string, name: string, attributes: object): void => {
      db.run(
        `INSERT INTO caravan_entities (id, type, canonical_name, display_name, attributes_json, first_seen_at, last_updated_at, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, type, id, name, JSON.stringify(attributes), AT, AT, AT],
      );
    };
    const edge = (id: string, subject: string, object: string, sourceType: string, sourceRef: string): void => {
      db.run(
        `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
         VALUES (?, ?, 'relates_to', ?, ?, ?, ?, ?)`,
        [id, subject, object, AT, AT, sourceType, sourceRef],
      );
    };

    beforeEach(() => {
      runMigrations(db);
      recreatePre040SpecTables(db);

      // 設計書ノード: 孤立するもの / ドリフトが指していて残すもの
      entity('sd-ent', 'Concept', 'zzspecdocalpha', { kind: 'spec_doc', rel_path: 'a.md' });
      entity('sd-drift', 'Concept', 'zzspecdocbeta', { kind: 'spec_doc', rel_path: 'b.md' });
      // c4Scope の解決で作ったノード: spec の辺だけを持つもの / コードの辺も持つもの
      entity('c4-only', 'Package', 'zzcfouronly', { c4_id: 'pkg_only' });
      entity('c4-shared', 'Package', 'zzcfourshared', { c4_id: 'pkg_shared' });
      // ほかの取り込みが作ったノード
      entity('file', 'File', 'zzfilenode', { repo: 'r' });
      // 主張抽出が作ったノード（purgeLlmGeneratedMemory の担当なので 040 は消さない）
      entity('claim', 'Concept', 'zzclaimnode', { source: 'spec_claim', spec_doc_id: 'sd1' });

      db.run(
        `INSERT INTO caravan_spec_documents (id, rel_path, type, title, updated_at, source_hash, recorded_at)
         VALUES ('sd1', 'a.md', 'spec', 'A', ?, 'h', ?), ('sd2', 'b.md', 'spec', 'B', ?, 'h', ?)`,
        [AT, AT, AT, AT],
      );
      for (const [doc, ent] of [['sd1', 'sd-ent'], ['sd1', 'c4-only'], ['sd2', 'sd-drift']]) {
        db.run(`INSERT INTO caravan_spec_doc_entities (spec_doc_id, entity_id) VALUES (?, ?)`, [doc, ent]);
      }

      edge('e-scope', 'sd-ent', 'c4-only', 'spec', 'sd1');
      edge('e-scope-shared', 'c4-shared', 'sd-ent', 'spec', 'sd1');
      edge('e-claim', 'claim', 'file', 'spec', 'spec_doc#sd1');
      edge('e-code', 'file', 'c4-shared', 'code', 'ast_node:x');
      db.run(
        `INSERT INTO caravan_edge_invalidations (id, edge_id, invalidated_at, reason, superseding_edge_id, detail)
         VALUES ('inv-spec', 'e-scope', ?, 'spec_updated', NULL, 'spec doc removed: a.md'),
                ('inv-code', 'e-code', ?, 'code_changed', 'e-scope-shared', '')`,
        [AT, AT],
      );
      db.run(
        `INSERT INTO caravan_drift_events (id, subject_entity_id, predicate, drift_type, severity, detected_at)
         VALUES ('d', 'sd-drift', 'p', 'spec_violation_cluster', 'warn', ?)`,
        [AT],
      );
      db.run(
        `INSERT INTO caravan_entity_layout (entity_id, x, y, community_id, graph_version, recorded_at)
         VALUES ('sd-ent', 0, 0, 1, 'g', ?), ('file', 1, 1, 1, 'g', ?)`,
        [AT, AT],
      );
      db.run(
        `INSERT INTO caravan_pipeline_state (scope, status) VALUES ('spec_incremental', 'idle'), ('code_incremental', 'idle')`,
      );
      for (const [scope, key] of [['spec', 'a.md'], ['code_incremental', 'x.ts']]) {
        db.run(
          `INSERT INTO caravan_failed_items (scope, item_key, failed_at, reason, detail) VALUES (?, ?, ?, 'parse_error', '')`,
          [scope, key, AT],
        );
      }
      rebuildContentlessFtsIndexes(db);
    });

    it('設計書テーブル・spec の辺・孤立した設計書ノードと C4 ノードを消し、共有ノードと他ソースの行は残す', () => {
      runMigrations(db);

      expect(tableExists(db, 'caravan_spec_documents')).toBe(false);
      expect(tableExists(db, 'caravan_spec_doc_entities')).toBe(false);
      expect(ids(db, `SELECT id FROM caravan_edges ORDER BY id`)).toEqual(['e-code']);
      expect(ids(db, `SELECT id FROM caravan_entities ORDER BY id`)).toEqual(['c4-shared', 'claim', 'file', 'sd-drift']);
      expect(ids(db, `SELECT id FROM caravan_edge_invalidations`)).toEqual(['inv-code']);
      expect(ids(db, `SELECT COALESCE(superseding_edge_id, 'null') FROM caravan_edge_invalidations`)).toEqual(['null']);
      expect(ids(db, `SELECT entity_id FROM caravan_entity_layout`)).toEqual(['file']);
      expect(ids(db, `SELECT id FROM caravan_drift_events`)).toEqual(['d']);
      expect(ids(db, `SELECT scope FROM caravan_pipeline_state`)).toEqual(['code_incremental']);
      expect(ids(db, `SELECT scope FROM caravan_failed_items`)).toEqual(['code_incremental']);
      expect(db.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
    });

    it('消したノードは全文索引からも消え、残ったノードは引ける', () => {
      runMigrations(db);

      const fts = (term: string): string[] =>
        ids(db, `SELECT rowid FROM caravan_entities_fts WHERE caravan_entities_fts MATCH '${term}'`);
      expect(fts('zzspecdocalpha')).toEqual([]);
      expect(fts('zzcfouronly')).toEqual([]);
      expect(fts('zzcfourshared')).toHaveLength(1);
      expect(fts('zzfilenode')).toHaveLength(1);
      expect(ids(db, 'SELECT COUNT(*) FROM caravan_entities_fts')).toEqual(
        ids(db, 'SELECT COUNT(*) FROM caravan_entities'),
      );
    });
  });

  it('再適用しても失敗しない（IF EXISTS と存在確認）', () => {
    runMigrations(db);
    db.run(`DELETE FROM _migrations WHERE version = 40`);
    expect(() => runMigrations(db)).not.toThrow();
  });
});
