import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../src/db/migrations/runner';
import { fetchGraphContext } from '../../src/retrieve/searchCaravanBook';

const NOW = '2026-08-09T00:00:00.000Z';

function insertEntity(db: BetterSqlite3CaravanDb, id: string, displayName = id): void {
  db.run(
    `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Tool', ?, ?, ?, ?, ?)`,
    [id, id, displayName, NOW, NOW, NOW],
  );
}

function insertEdge(
  db: BetterSqlite3CaravanDb,
  edge: { id: string; subject: string; object: string; sourceType?: string; validTo?: string },
): void {
  db.run(
    `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, valid_to, recorded_at, source_type, source_ref)
     VALUES (?, ?, 'relates_to', ?, ?, ?, ?, ?, 'ref')`,
    [edge.id, edge.subject, edge.object, NOW, edge.validTo ?? null, NOW, edge.sourceType ?? 'code'],
  );
}

function insertEpisode(db: BetterSqlite3CaravanDb, id: string, validFrom: string, entityIds: string[]): void {
  db.run(
    `INSERT INTO caravan_episodes (id, session_id, message_uuid_start, message_uuid_end, agent_runtime, model, valid_from, raw_excerpt, recorded_at)
     VALUES (?, 'sess', ?, ?, 'claude_code', 'claude', ?, ?, ?)`,
    [id, `s-${id}`, `e-${id}`, validFrom, `${id} の本文（20 文字以上になるように書いた抜粋）`, NOW],
  );
  for (const entityId of entityIds) {
    db.run(`INSERT INTO caravan_episode_entities (episode_id, entity_id) VALUES (?, ?)`, [id, entityId]);
  }
}

describe('fetchGraphContext', () => {
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    db = BetterSqlite3CaravanDb.openInCaravan();
    db.run('PRAGMA foreign_keys = ON');
    runMigrations(db);
    insertEntity(db, 'a', 'Alpha');
    insertEntity(db, 'b', 'Beta');
    insertEntity(db, 'c', 'Gamma');
  });

  afterEach(() => db.close());

  test('有効期限の切れた辺を返さない', () => {
    insertEdge(db, { id: 'active', subject: 'a', object: 'b' });
    insertEdge(db, { id: 'expired', subject: 'a', object: 'c', validTo: NOW });
    expect(fetchGraphContext(db, ['a']).edges.map((e) => e.id)).toEqual(['active']);
  });

  test('object 側の辺も両端の表示名つきで返す', () => {
    insertEdge(db, { id: 'ca', subject: 'c', object: 'a' });
    expect(fetchGraphContext(db, ['a']).edges[0]).toMatchObject({ subject_name: 'Gamma', object_name: 'Alpha' });
  });

  test('上限 100 件で、対象同士の辺を優先して残す', () => {
    insertEdge(db, { id: 'a_b', subject: 'a', object: 'b' });
    for (let i = 0; i < 105; i++) {
      insertEntity(db, `spoke${i}`);
      insertEdge(db, { id: `e${i}`, subject: 'a', object: `spoke${i}` });
    }
    const { edges } = fetchGraphContext(db, ['a', 'b']);
    expect(edges).toHaveLength(100);
    expect(edges[0].id).toBe('a_b');
  });

  test('除外した信頼区分の辺とエピソードを返さない', () => {
    insertEdge(db, { id: 'code', subject: 'a', object: 'b' });
    insertEdge(db, { id: 'conv', subject: 'a', object: 'c', sourceType: 'conversation' });
    insertEpisode(db, 'ep', NOW, ['a']);
    const result = fetchGraphContext(db, ['a'], { excludeTrust: ['agent'] });
    expect(result.edges.map((e) => e.id)).toEqual(['code']);
    expect(result.episodes).toEqual([]);
  });

  test('エピソードは新しい順に 1 実体 3 件まで、共有されていても 1 回だけ返す', () => {
    insertEpisode(db, 'shared', '2026-01-09T00:00:00.000Z', ['a', 'b']);
    for (let i = 1; i <= 4; i++) insertEpisode(db, `ep${i}`, `2026-01-0${i}T00:00:00.000Z`, ['a']);
    expect(fetchGraphContext(db, ['a', 'b']).episodes.map((e) => e.id)).toEqual(['shared', 'ep4', 'ep3']);
  });
});
