import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanDbConnection } from '../../src/db/connection/types';
import { upsertEntityFts } from '../../src/rag/ftsSync';
import { hybridSearchCaravanBook } from '../../src/rag/hybridSearchCaravanBook';
import {
  listCaravanCommunities,
  upsertCaravanCommunitySummaries,
} from '../../src/retrieve/communitySummaries';

function makeTmpDb(): string {
  return path.join(
    os.tmpdir(),
    `memory-hybrid-${process.pid}-${Date.now()}-${Math.random()}.db`,
  );
}

const TS = '2026-01-01T00:00:00.000Z';

function insertEntity(
  db: CaravanDbConnection,
  id: string,
  canonical: string,
  display: string,
  summary: string,
): void {
  db.run(
    `INSERT INTO caravan_entities
       (id, type, canonical_name, display_name, summary, aliases_json,
        first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Function', ?, ?, ?, '[]', ?, ?, ?)`,
    [id, canonical, display, summary, TS, TS, TS],
  );
}

describe('hybridSearchCaravanBook', () => {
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

  test('字句一致した entity を順位と区分つきで返す', async () => {
    insertEntity(
      db,
      'e1',
      'name_unique_token',
      'someUniqueToken',
      'summary',
    );
    insertEntity(
      db,
      'e2',
      'other',
      'other',
      'summary',
    );
    upsertEntityFts(db, 'e1');
    upsertEntityFts(db, 'e2');

    const result = hybridSearchCaravanBook({
      db,
      input: { query: 'someUniqueToken', final_limit: 5, hops: 0 },
    });

    expect(result.entities.map((e) => e.id)).toEqual(['e1']);
    expect(result.entities[0]).toMatchObject({ score: 1, raw_scores: { bm25_rank: 0 }, trust: 'external' });
    expect(result.matched).toBe(true);
  });

  test('final_limit で件数が制限される', async () => {
    for (let i = 0; i < 20; i++) {
      insertEntity(
        db,
        `e${i}`,
        `n${i}`,
        `name${i}`,
        'common summary text',
      );
      upsertEntityFts(db, `e${i}`);
    }
    const result = hybridSearchCaravanBook({
      db,
      input: { query: 'common summary', final_limit: 3, hops: 0 },
    });
    expect(result.entities).toHaveLength(3);
  });

});

// ---- 2026-08-09 検索経路修理のリグレッションテスト ----

describe('hybridSearchCaravanBook regression: degrade / edges', () => {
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

  test('D2: hops=1 でトップエンティティが object 側の辺も display_name 付きで返す', async () => {
    insertEntity(db, 'e1', 'target_entity', 'TargetEntity', '検索対象');
    insertEntity(db, 'e3', 'outside_entity', 'OutsideEntity', '外部');
    upsertEntityFts(db, 'e1');
    upsertEntityFts(db, 'e3');
    db.run(
      `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref, attributes_json)
       VALUES ('edge_oe', 'e3', 'relates_to', 'e1', ?, ?, 'conversation', 'ep-x', '{}')`,
      [TS, TS],
    );

    const result = hybridSearchCaravanBook({
      db,
      input: { query: 'TargetEntity', final_limit: 2, hops: 1 },
    });

    const edge = result.edges.find((e) => e.id === 'edge_oe');
    expect(edge).toBeDefined();
    expect(edge?.subject_name).toBe('OutsideEntity');
    expect(edge?.object_name).toBe('TargetEntity');
  });

  test('D3: 低情報エンティティは BM25 側から来ても結果に含まれない', async () => {
    insertEntity(db, 'g1', 'unknown_bug', '不明のバグ', '');
    insertEntity(db, 'e1', 'real_bug_fix', 'realBugFix', 'バグ修正関数');
    upsertEntityFts(db, 'g1');
    upsertEntityFts(db, 'e1');

    const result = hybridSearchCaravanBook({
      db,
      input: { query: '不明のバグ realBugFix', final_limit: 5, hops: 0 },
    });

    expect(result.entities.some((e) => e.display_name === '不明のバグ')).toBe(false);
    expect(result.entities.map((e) => e.id)).toContain('e1');
  });

  test('T-22: 要約済みコミュニティ所属のエンティティに community.name が付く', async () => {
    insertEntity(db, 'e1', 'member_fn', 'memberFn', '要約済み群の関数');
    insertEntity(db, 'e2', 'lonely_fn', 'lonelyFn', '未要約群の関数');
    upsertEntityFts(db, 'e1');
    upsertEntityFts(db, 'e2');
    db.run(
      `INSERT INTO caravan_entity_layout (entity_id, x, y, community_id, degree, graph_version, recorded_at)
       VALUES ('e1', 0, 0, 1, 1, 'v1', '${TS}'), ('e2', 1, 1, 2, 1, 'v1', '${TS}')`,
    );
    const [c1] = listCaravanCommunities(db, { minSize: 1 }).filter((c) => c.community_id === 1);
    upsertCaravanCommunitySummaries(db, [{ stable_key: c1.stable_key, name: '検索基盤', summary: '' }]);

    const result = hybridSearchCaravanBook({
      db,
      input: { query: 'memberFn lonelyFn', final_limit: 5, hops: 0 },
    });

    const e1 = result.entities.find((e) => e.id === 'e1');
    const e2 = result.entities.find((e) => e.id === 'e2');
    expect(e1?.community).toEqual({ name: '検索基盤' });
    expect(e2?.community).toBeUndefined();
  });
});
