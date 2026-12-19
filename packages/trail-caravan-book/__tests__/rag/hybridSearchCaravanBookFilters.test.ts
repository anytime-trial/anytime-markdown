/**
 * hybridSearchCaravanBook の entity_types / since / hops=1 edges/episodes フィルター補完テスト。
 * src/rag/hybridSearchCaravanBook.ts L61-67, L136, L158-183 をカバーする。
 */
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanDbConnection } from '../../src/db/connection/types';
import { upsertEntityFts } from '../../src/rag/ftsSync';
import { hybridSearchCaravanBook } from '../../src/rag/hybridSearchCaravanBook';

function makeTmpDb(): string {
  return path.join(
    os.tmpdir(),
    `memory-hybrid-filters-${process.pid}-${Date.now()}-${Math.random()}.db`,
  );
}

const TS = '2026-01-01T00:00:00.000Z';

function insertEntity(
  db: CaravanDbConnection,
  id: string,
  canonical: string,
  type: string,
  lastUpdatedAt = TS,
): void {
  db.run(
    `INSERT INTO caravan_entities
       (id, type, canonical_name, display_name, summary, aliases_json,
        first_seen_at, last_updated_at, recorded_at)
     VALUES (?, ?, ?, ?, 'summary', '[]', ?, ?, ?)`,
    [id, type, canonical, canonical, TS, lastUpdatedAt, TS],
  );
}

describe('hybridSearchCaravanBook - filters and hops', () => {
  const dbs: string[] = [];
  let db: CaravanDbConnection;
  let close: () => void;

  beforeEach(async () => {
    const tmpDb = makeTmpDb();
    dbs.push(tmpDb);
    const opened = await openCaravanBookDb(tmpDb);
    db = opened.db;
    close = opened.close;
  });

  afterEach(() => close());

  afterAll(() => {
    for (const p of dbs) {
      try {
        fs.unlinkSync(p);
      } catch (_) {}
    }
  });

  test('entity_types フィルターで指定した type のみが返される', async () => {
    insertEntity(db, 'tool1', 'my_tool', 'Tool');
    insertEntity(db, 'skill1', 'my_skill', 'Skill');
    upsertEntityFts(db, 'tool1');
    upsertEntityFts(db, 'skill1');

    const result = hybridSearchCaravanBook({
      db,
      input: { query: 'my', entity_types: ['Tool'], final_limit: 10, hops: 0 },
    });

    const ids = result.entities.map((e) => e.id);
    expect(ids).toContain('tool1');
    expect(ids).not.toContain('skill1');
  });

  test('since フィルターで last_updated_at が古い entity は除外される', async () => {
    const oldTs = '2020-01-01T00:00:00.000Z';
    const recentTs = new Date().toISOString();
    insertEntity(db, 'old1', 'old_tool', 'Tool', oldTs);
    insertEntity(db, 'new1', 'new_tool', 'Tool', recentTs);
    upsertEntityFts(db, 'old1');
    upsertEntityFts(db, 'new1');

    const sinceDate = '2025-01-01T00:00:00.000Z';
    const result = hybridSearchCaravanBook({
      db,
      input: { query: 'tool', since: sinceDate, final_limit: 10, hops: 0 },
    });

    const ids = result.entities.map((e) => e.id);
    expect(ids).not.toContain('old1');
    expect(ids).toContain('new1');
  });

  test('entity_types フィルター付きで BM25 クエリも type 絞り込みが効く', async () => {
    insertEntity(db, 'tool2', 'unique_bm25_token_toolx', 'Tool');
    insertEntity(db, 'skill2', 'unique_bm25_token_skillx', 'Skill');
    upsertEntityFts(db, 'tool2');
    upsertEntityFts(db, 'skill2');

    const result = hybridSearchCaravanBook({
      db,
      input: {
        query: 'unique bm25 token',
        entity_types: ['Tool'],
        final_limit: 10,
        hops: 0,
      },
    });

    const ids = result.entities.map((e) => e.id);
    expect(ids).toEqual(['tool2']);
    expect(ids).not.toContain('skill2');
  });

  test('hops=1 のとき fused entity の edges が返される', async () => {
    const recentTs = new Date().toISOString();
    insertEntity(db, 'ent-a', 'entity_a', 'Tool', recentTs);
    insertEntity(db, 'ent-b', 'entity_b', 'Tool', recentTs);
    upsertEntityFts(db, 'ent-a');
    upsertEntityFts(db, 'ent-b');

    // edge を挿入 (relates_to はマイグレーション初期データで存在)
    db.run(
      `INSERT INTO caravan_edges
         (id, subject_entity_id, predicate, object_entity_id, source_type, source_ref,
          confidence, confidence_label, modality, valid_from, recorded_at)
       VALUES ('edge-ab', 'ent-a', 'relates_to', 'ent-b', 'conversation', 'ref1', 0.8, 'EXTRACTED', 'asserted', ?, ?)`,
      [recentTs, recentTs],
    );

    const result = hybridSearchCaravanBook({
      db,
      input: { query: 'entity_a', final_limit: 5, hops: 1 },
    });

    expect(result.entities.map((e) => e.id)).toContain('ent-a');
    expect(result.edges.map((e) => e.id)).toContain('edge-ab');
  });

  test('bm25Search: FTS テーブルなし の場合は空を返す (hybridSearchCaravanBook 内)', async () => {
    // FTS テーブルを DROP してから呼び出す
    db.execMany(`DROP TABLE IF EXISTS caravan_entities_fts;
                 DROP TABLE IF EXISTS caravan_episodes_fts;
                 DROP TABLE IF EXISTS caravan_drift_events_fts;`);

    const recentTs = new Date().toISOString();
    insertEntity(db, 'nofts-ent', 'nofts_tool', 'Tool', recentTs);

    const result = hybridSearchCaravanBook({
      db,
      input: { query: 'nofts', final_limit: 5, hops: 0 },
    });

    expect(result).toMatchObject({ entities: [], matched: false, no_confident_match: true });
  });

  test('bm25Search: FTS クエリが空になるときは空を返す', async () => {
    // tokenizeForFts5 が空文字を返すようなクエリ
    insertEntity(db, 'ent-empty', 'some_name', 'Tool');
    upsertEntityFts(db, 'ent-empty');

    // 記号のみなど FTS トークンが生成されないクエリ
    const result = hybridSearchCaravanBook({
      db,
      input: { query: '!@#$%', final_limit: 5, hops: 0 },
    });

    expect(result).toMatchObject({ entities: [], matched: false, no_confident_match: true });
  });

});
