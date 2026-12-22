import BetterSqlite3, { type Database } from 'better-sqlite3';
import { get, all } from '../../sqlite/sqlJsUtil';
import {
  upsertCommunitySummariesDirect,
  upsertCommunityMappingsDirect,
} from '../../sqlite/write';

// Phase H-3: activity_current_code_graph_communities から repo_name 列を撤去し repo_id PK にしたため、
// fixture も repo_id PK スキーマで作る。書込は既存 repo にだけ行う（FR-10）ため、'test-repo' を先に登録しておく。
function createTestDb(includeMappingsJson = false): Database {
  const db = new BetterSqlite3(':memory:');
  const communitySchema = includeMappingsJson
    ? `CREATE TABLE activity_current_code_graph_communities (
        repo_id INTEGER NOT NULL,
        community_id INTEGER NOT NULL,
        label TEXT,
        name TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        mappings_json TEXT,
        generated_at TEXT,
        updated_at TEXT,
        PRIMARY KEY (repo_id, community_id)
      );`
    : `CREATE TABLE activity_current_code_graph_communities (
        repo_id INTEGER NOT NULL,
        community_id INTEGER NOT NULL,
        label TEXT,
        name TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        generated_at TEXT,
        updated_at TEXT,
        PRIMARY KEY (repo_id, community_id)
      );`;

  db.exec(`
    ${communitySchema}
    CREATE TABLE activity_repos (
      repo_id INTEGER PRIMARY KEY,
      repo_name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    INSERT INTO activity_repos (repo_id, repo_name, created_at) VALUES (1, 'test-repo', '2026-01-01T00:00:00.000Z');
  `);
  return db;
}

const REPO = 'test-repo';

// FR-10: 書き込みは明示された既存の対象にだけ行う。未知の名前で activity_repos に行を作らない
// （推測や誤記の名前が新しい repo として永続化され、本来の repo の要約が更新されないまま残るため）。
describe('未登録の repo 名への書込', () => {
  let db: Database;
  beforeEach(() => { db = createTestDb(true); });
  afterEach(() => { db.close(); });

  test.each([
    ['upsertCommunitySummariesDirect', (d: Database) => upsertCommunitySummariesDirect(d, 'guessed-repo', [{ communityId: 1, name: 'n', summary: 's' }])],
    ['upsertCommunityMappingsDirect', (d: Database) => upsertCommunityMappingsDirect(d, 'guessed-repo', [{ communityId: 1, mappings: [] }])],
  ])('%s はエラーにし、repo 行もデータ行も作らない', (_name, write) => {
    expect(() => write(db)).toThrow(/Unknown repo: guessed-repo/);
    expect(all(db, "SELECT 1 FROM activity_repos WHERE repo_name = 'guessed-repo'")).toHaveLength(0);
    expect(all(db, 'SELECT 1 FROM activity_current_code_graph_communities')).toHaveLength(0);
  });
});

describe('upsertCommunitySummariesDirect', () => {
  let db: Database;
  beforeEach(() => { db = createTestDb(true); });
  afterEach(() => { db.close(); });

  test('INSERT 新規行', () => {
    const result = upsertCommunitySummariesDirect(db, REPO, [
      { communityId: 1, name: 'Comm A', summary: 'Summary A' },
    ]);
    expect(result.updated).toBe(0);
    const row = get<{ name: string; summary: string }>(
      db,
      'SELECT name, summary FROM activity_current_code_graph_communities WHERE repo_id=(SELECT repo_id FROM activity_repos WHERE repo_name=?) AND community_id=?',
      [REPO, 1],
    );
    expect(row).toBeDefined();
    expect(row!.name).toBe('Comm A');
    expect(row!.summary).toBe('Summary A');
  });

  test('2 回目 upsert で UPDATE、updated カウント正確', () => {
    upsertCommunitySummariesDirect(db, REPO, [{ communityId: 1, name: 'Old', summary: 'Old summary' }]);
    const result = upsertCommunitySummariesDirect(db, REPO, [{ communityId: 1, name: 'New', summary: 'New summary' }]);
    expect(result.updated).toBe(1);
    const row = get<{ name: string; summary: string }>(
      db,
      'SELECT name, summary FROM activity_current_code_graph_communities WHERE repo_id=(SELECT repo_id FROM activity_repos WHERE repo_name=?) AND community_id=?',
      [REPO, 1],
    );
    expect(row!.name).toBe('New');
    expect(row!.summary).toBe('New summary');
  });

  // K5（FR-40）: サーバー不在時の直書きでも、要約の書き手を TrailDatabase と同じ列へ残す
  test('generatedBy を summary_generated_by に保存し、省いた上書きは NULL にする', () => {
    const readBy = () =>
      get<{ by: string | null }>(
        db,
        'SELECT summary_generated_by AS by FROM activity_current_code_graph_communities WHERE community_id = 1',
      )?.by;
    upsertCommunitySummariesDirect(db, REPO, [{ communityId: 1, name: 'A', summary: 'a', generatedBy: 'claude-opus-5-5' }]);
    expect(readBy()).toBe('claude-opus-5-5');
    upsertCommunitySummariesDirect(db, REPO, [{ communityId: 1, name: 'B', summary: 'b' }]);
    expect(readBy()).toBeNull();
  });
});

describe('upsertCommunityMappingsDirect', () => {
  test('mappings_json カラムがなければ ALTER で追加される', () => {
    const db = createTestDb(false);
    const colsBefore = all<{ name: string }>(db, 'PRAGMA table_info(activity_current_code_graph_communities)');
    expect(colsBefore.some((c) => c.name === 'mappings_json')).toBe(false);

    upsertCommunityMappingsDirect(db, REPO, [
      { communityId: 1, mappings: [{ elementId: 'e1', elementType: 'Container', role: 'primary' }] },
    ]);

    const colsAfter = all<{ name: string }>(db, 'PRAGMA table_info(activity_current_code_graph_communities)');
    expect(colsAfter.some((c) => c.name === 'mappings_json')).toBe(true);
    db.close();
  });

  test('mappings が JSON で保存される', () => {
    const db = createTestDb(true);
    const mappings = [{ elementId: 'e1', elementType: 'Container', role: 'primary' as const }];
    upsertCommunityMappingsDirect(db, REPO, [{ communityId: 1, mappings }]);
    const row = get<{ mappings_json: string }>(
      db,
      'SELECT mappings_json FROM activity_current_code_graph_communities WHERE repo_id=(SELECT repo_id FROM activity_repos WHERE repo_name=?) AND community_id=?',
      [REPO, 1],
    );
    expect(row).toBeDefined();
    expect(JSON.parse(row!.mappings_json)).toEqual(mappings);
    db.close();
  });

  test('updated / inserted 集計正確', () => {
    const db = createTestDb(true);
    const r1 = upsertCommunityMappingsDirect(db, REPO, [
      { communityId: 1, mappings: [] },
      { communityId: 2, mappings: [] },
    ]);
    expect(r1.inserted).toBe(2);
    expect(r1.updated).toBe(0);

    const r2 = upsertCommunityMappingsDirect(db, REPO, [
      { communityId: 1, mappings: [] },
      { communityId: 3, mappings: [] },
    ]);
    expect(r2.updated).toBe(1);
    expect(r2.inserted).toBe(1);
    db.close();
  });
});
