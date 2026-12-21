import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { applyDestructiveDropSpecSources } from '../041_drop_spec_sources';
import { runMigrations } from '../runner';
import { ids, seedSpecSources, tableExists } from './specSourcesFixture';

// 041: 設計書の取り込みが残したテーブルと派生行を削除する（runner へは拡張のリリース後に登録するため、関数を直接適用する）

describe('migration 041: applyDestructiveDropSpecSources', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig041-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    db.run('PRAGMA foreign_keys = ON');
    runMigrations(db);
    seedSpecSources(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('設計書テーブル・spec の辺・孤立した設計書ノードと C4 ノードを消し、共有ノードと他ソースの行は残す', () => {
    applyDestructiveDropSpecSources(db);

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

  it('再適用しても失敗せず、結果も変わらない', () => {
    applyDestructiveDropSpecSources(db);
    const entities = ids(db, `SELECT id FROM caravan_entities ORDER BY id`);

    expect(() => applyDestructiveDropSpecSources(db)).not.toThrow();
    expect(ids(db, `SELECT id FROM caravan_entities ORDER BY id`)).toEqual(entities);
    expect(ids(db, `SELECT id FROM caravan_edges ORDER BY id`)).toEqual(['e-code']);
  });

  it('途中で失敗したら全体を巻き戻し、設計書の辺・ノード・テーブルを残して throw する', () => {
    db.run(
      `CREATE TRIGGER fail_drop BEFORE DELETE ON caravan_entities
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );

    expect(() => applyDestructiveDropSpecSources(db)).toThrow(/boom/);

    expect(tableExists(db, 'caravan_spec_documents')).toBe(true);
    expect(tableExists(db, 'caravan_spec_doc_entities')).toBe(true);
    expect(ids(db, `SELECT spec_doc_id || '/' || entity_id FROM caravan_spec_doc_entities ORDER BY 1`)).toEqual([
      'sd1/c4-only',
      'sd1/sd-ent',
      'sd2/sd-drift',
    ]);
    expect(ids(db, `SELECT id FROM caravan_edges WHERE source_type = 'spec' ORDER BY id`)).toEqual([
      'e-claim',
      'e-scope',
      'e-scope-shared',
    ]);
    expect(ids(db, `SELECT id FROM caravan_entities WHERE id IN ('sd-ent', 'c4-only') ORDER BY id`)).toEqual([
      'c4-only',
      'sd-ent',
    ]);
    expect(ids(db, `SELECT id FROM caravan_edge_invalidations ORDER BY id`)).toEqual(['inv-code', 'inv-spec']);
    expect(ids(db, `SELECT scope FROM caravan_pipeline_state ORDER BY scope`)).toEqual([
      'code_incremental',
      'spec_incremental',
    ]);
    expect(tableExists(db, 'mig041_spec_edges')).toBe(false);

    // トリガを外せば再試行で完了する
    db.run('DROP TRIGGER fail_drop');
    applyDestructiveDropSpecSources(db);
    expect(tableExists(db, 'caravan_spec_documents')).toBe(false);
  });
});
