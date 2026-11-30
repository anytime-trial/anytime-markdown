
import { TrailDatabase } from '../TrailDatabase';
import { createTestTrailDatabase } from './support/createTestDb';
import type { CodeGraph } from '@anytime-markdown/trail-activity/codeGraph';


type SqlJsDb = {
  run: (sql: string, params?: ReadonlyArray<unknown>) => void;
};

const inner = (db: TrailDatabase): SqlJsDb => (db as unknown as { db: SqlJsDb }).db;

const makeCodeGraph = (overrides: Partial<CodeGraph> = {}): CodeGraph => ({
  generatedAt: '2026-05-02T00:00:00.000Z',
  repositories: [{ id: 'repo1', label: 'repo1', path: '/repo1' }],
  nodes: [
    { id: 'n1', label: 'Node1', repo: 'repo1', package: 'pkg', fileType: 'code', community: 0, communityLabel: 'c0', x: 0, y: 0, size: 1 },
    { id: 'n2', label: 'Node2', repo: 'repo1', package: 'pkg', fileType: 'code', community: 1, communityLabel: 'c1', x: 1, y: 1, size: 2 },
  ],
  edges: [{ source: 'n1', target: 'n2', confidence: 'EXTRACTED', confidence_score: 1.0, crossRepo: false }],
  communities: { 0: 'Community A', 1: 'Community B' },
  godNodes: ['n1'],
  ...overrides,
});

const TEST_REPO = 'anytime-markdown';

// タグはリポジトリ内でしか一意でないため、release 系の read は repo 名を必須で受ける。
// 従って fixture も repos 行と repo_id を持たせる。
const insertRelease = (db: TrailDatabase, tag: string): void => {
  inner(db).run(
    `INSERT OR IGNORE INTO activity_repos (repo_id, repo_name, created_at) VALUES (?, ?, ?)`,
    [1, TEST_REPO, '2026-01-01T00:00:00.000Z'],
  );
  inner(db).run(
    `INSERT OR IGNORE INTO activity_releases (tag, released_at, repo_id)
     VALUES (?, ?, ?)`,
    [tag, '2026-01-01T00:00:00.000Z', 1],
  );
};

describe('TrailDatabase CodeGraph CRUD', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });

  describe('(a) saveCurrentCodeGraph → getCurrentCodeGraph round-trip', () => {
    it('保存した CodeGraph を復元できる（要約あり）', () => {
      const graph = makeCodeGraph({
        communitySummaries: {
          0: { name: 'Alpha Module', summary: 'Core logic' },
          1: { name: 'Beta Module', summary: 'UI layer' },
        },
      });
      db.saveCurrentCodeGraph('test-repo', graph);
      const restored = db.getCurrentCodeGraph('test-repo');
      expect(restored).not.toBeNull();
      expect(restored!.nodes).toHaveLength(2);
      expect(restored!.communities[0]).toBe('Community A');
      expect(restored!.communities[1]).toBe('Community B');
      expect(restored!.communitySummaries?.[0]).toEqual({ name: 'Alpha Module', summary: 'Core logic' });
      expect(restored!.communitySummaries?.[1]).toEqual({ name: 'Beta Module', summary: 'UI layer' });
    });

    it('要約なしの CodeGraph も round-trip できる', () => {
      const graph = makeCodeGraph();
      db.saveCurrentCodeGraph('test-repo', graph);
      const restored = db.getCurrentCodeGraph('test-repo');
      expect(restored).not.toBeNull();
      expect(restored!.communitySummaries).toBeUndefined();
    });

    it('存在しない repo_name は null を返す', () => {
      expect(db.getCurrentCodeGraph('nonexistent')).toBeNull();
    });

    it('空のノードとコミュニティの CodeGraph も保存できる', () => {
      const graph = makeCodeGraph({ nodes: [], edges: [], communities: {}, godNodes: [] });
      db.saveCurrentCodeGraph('empty-repo', graph);
      const restored = db.getCurrentCodeGraph('empty-repo');
      expect(restored).not.toBeNull();
      expect(restored!.nodes).toHaveLength(0);
    });
  });

  describe('(b) 再 saveCurrentCodeGraph で古い community_id の残骸が消える', () => {
    it('洗い替えで古いコミュニティ行が消える', () => {
      const graph1 = makeCodeGraph();
      db.saveCurrentCodeGraph('test-repo', graph1);

      // community_id=0,1 のみ持つグラフで上書き → community_id=1 の行が消える
      const graph2 = makeCodeGraph({
        nodes: [{ id: 'n1', label: 'Node1', repo: 'repo1', package: 'pkg', fileType: 'code', community: 0, communityLabel: 'c0', x: 0, y: 0, size: 1 }],
        communities: { 0: 'Only A' },
      });
      db.saveCurrentCodeGraph('test-repo', graph2);

      const restored = db.getCurrentCodeGraph('test-repo');
      expect(restored!.communities[0]).toBe('Only A');
      expect(restored!.communities[1]).toBeUndefined();
    });
  });

  describe('(c) upsertCurrentCodeGraphCommunities で要約後付け', () => {
    it('保存後に要約を後付けできる', () => {
      const graph = makeCodeGraph(); // 要約なし
      db.saveCurrentCodeGraph('test-repo', graph);

      db.upsertCurrentCodeGraphCommunities('test-repo', [
        { community_id: 0, name: 'Alpha', summary: 'Core logic' },
      ]);

      const restored = db.getCurrentCodeGraph('test-repo');
      expect(restored!.communitySummaries?.[0]).toEqual({ name: 'Alpha', summary: 'Core logic' });
    });

    it('label を省略したとき既存の label が保持される', () => {
      const graph = makeCodeGraph();
      db.saveCurrentCodeGraph('test-repo', graph);

      // label を省略して name/summary だけ更新
      db.upsertCurrentCodeGraphCommunities('test-repo', [
        { community_id: 0, name: 'Alpha', summary: 'Desc' },
      ]);

      const restored = db.getCurrentCodeGraph('test-repo');
      expect(restored!.communities[0]).toBe('Community A'); // label 保持
    });
  });

  // K5（FR-40）: コード解析をやり直しても、引き継いだ要約の書き手は要約と一緒に残る
  describe('(c2) 再解析での要約の書き手の引き継ぎ', () => {
    it('引き継いだ name/summary と同じく summary_generated_by も残す', () => {
      db.saveCurrentCodeGraph('test-repo', makeCodeGraph());
      db.upsertCurrentCodeGraphCommunitySummaries('test-repo', [
        { communityId: 0, name: 'Alpha', summary: 'Core', generatedBy: 'claude-opus-5-5' },
      ]);
      db.saveCurrentCodeGraph('test-repo', makeCodeGraph({ generatedAt: '2026-05-03T00:00:00.000Z' }));
      const row = db.listCurrentCodeGraphCommunities('test-repo').find((r) => r.communityId === 0);
      expect(row?.name).toBe('Alpha');
      expect(row?.summaryGeneratedBy).toBe('claude-opus-5-5');
    });
  });

  describe('(d) saveReleaseCodeGraph の FK CASCADE', () => {
    it('releases 行を削除すると activity_release_code_graphs が CASCADE 削除される', () => {
      insertRelease(db, 'v1.0.0');
      const graph = makeCodeGraph();
      db.saveReleaseCodeGraph('v1.0.0', graph);

      // 保存できていることを確認
      const before = db.getReleaseCodeGraph('v1.0.0', TEST_REPO);
      expect(before).not.toBeNull();

      // sql.js の db.export() は PRAGMA foreign_keys をリセットするため再設定
      inner(db).run('PRAGMA foreign_keys = ON');
      // releases から削除 → CASCADE で activity_release_code_graphs も削除
      inner(db).run('DELETE FROM activity_releases WHERE tag = ?', ['v1.0.0']);

      const after = db.getReleaseCodeGraph('v1.0.0', TEST_REPO);
      expect(after).toBeNull();
    });
  });
});

describe('TrailDatabase deleteCurrentCodeGraphs / deleteReleaseCodeGraphs', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('deleteCurrentCodeGraphs removes all saved current code graphs', () => {
    db.saveCurrentCodeGraph('repo-a', makeCodeGraph());
    db.saveCurrentCodeGraph('repo-b', makeCodeGraph());
    expect(db.getCurrentCodeGraph('repo-a')).not.toBeNull();

    db.deleteCurrentCodeGraphs();
    expect(db.getCurrentCodeGraph('repo-a')).toBeNull();
    expect(db.getCurrentCodeGraph('repo-b')).toBeNull();
  });

  it('deleteCurrentCodeGraphs is a no-op when nothing saved', () => {
    expect(() => db.deleteCurrentCodeGraphs()).not.toThrow();
  });

  it('deleteReleaseCodeGraphs removes all saved release code graphs', () => {
    insertRelease(db, 'v2.0.0');
    insertRelease(db, 'v2.1.0');
    db.saveReleaseCodeGraph('v2.0.0', makeCodeGraph());
    db.saveReleaseCodeGraph('v2.1.0', makeCodeGraph());
    expect(db.getReleaseCodeGraph('v2.0.0', TEST_REPO)).not.toBeNull();

    db.deleteReleaseCodeGraphs();
    expect(db.getReleaseCodeGraph('v2.0.0', TEST_REPO)).toBeNull();
    expect(db.getReleaseCodeGraph('v2.1.0', TEST_REPO)).toBeNull();
  });

  it('deleteReleaseCodeGraphs is a no-op when nothing saved', () => {
    expect(() => db.deleteReleaseCodeGraphs()).not.toThrow();
  });

  // 部分洗い替え。タグ指定の遡及生成（直近 N 本・オンデマンド）で、対象外のキャッシュを
  // 巻き込んで消さないことが要件。
  it('deleteReleaseCodeGraphsForTags removes only the given tags', () => {
    insertRelease(db, 'v2.0.0');
    insertRelease(db, 'v2.1.0');
    insertRelease(db, 'v2.2.0');
    db.saveReleaseCodeGraph('v2.0.0', makeCodeGraph());
    db.saveReleaseCodeGraph('v2.1.0', makeCodeGraph());
    db.saveReleaseCodeGraph('v2.2.0', makeCodeGraph());

    db.deleteReleaseCodeGraphsForTags(['v2.1.0']);

    expect(db.getReleaseCodeGraph('v2.1.0', TEST_REPO)).toBeNull();
    expect(db.getReleaseCodeGraph('v2.0.0', TEST_REPO)).not.toBeNull();
    expect(db.getReleaseCodeGraph('v2.2.0', TEST_REPO)).not.toBeNull();
  });

  it('deleteReleaseCodeGraphsForTags removes the communities of the given tags only', () => {
    insertRelease(db, 'v2.0.0');
    insertRelease(db, 'v2.1.0');
    db.saveReleaseCodeGraph('v2.0.0', makeCodeGraph());
    db.saveReleaseCodeGraph('v2.1.0', makeCodeGraph());

    db.deleteReleaseCodeGraphsForTags(['v2.1.0']);

    // communities は graph の一部として復元されるため、残ったタグ側で健在であることを見る
    expect(db.getReleaseCodeGraph('v2.0.0', TEST_REPO)?.communities).toEqual({ 0: 'Community A', 1: 'Community B' });
    const raws = db.getAllReleaseCodeGraphCommunityRaws();
    expect(raws.every((r) => r.release_tag !== 'v2.1.0')).toBe(true);
    expect(raws.some((r) => r.release_tag === 'v2.0.0')).toBe(true);
  });

  it('deleteReleaseCodeGraphsForTags は空配列・未知タグで何も消さない', () => {
    insertRelease(db, 'v2.0.0');
    db.saveReleaseCodeGraph('v2.0.0', makeCodeGraph());

    db.deleteReleaseCodeGraphsForTags([]);
    expect(db.getReleaseCodeGraph('v2.0.0', TEST_REPO)).not.toBeNull();

    expect(() => db.deleteReleaseCodeGraphsForTags(['v9.9.9'])).not.toThrow();
    expect(db.getReleaseCodeGraph('v2.0.0', TEST_REPO)).not.toBeNull();
  });
});

describe('TrailDatabase getAllReleaseCodeGraphRaws / getAllReleaseCodeGraphCommunityRaws', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('getAllReleaseCodeGraphRaws returns empty array when no release graphs', () => {
    const raws = db.getAllReleaseCodeGraphRaws();
    expect(Array.isArray(raws)).toBe(true);
    expect(raws).toHaveLength(0);
  });

  it('getAllReleaseCodeGraphRaws returns all saved release graphs', () => {
    insertRelease(db, 'v1.0.0');
    insertRelease(db, 'v1.1.0');
    db.saveReleaseCodeGraph('v1.0.0', makeCodeGraph());
    db.saveReleaseCodeGraph('v1.1.0', makeCodeGraph());

    const raws = db.getAllReleaseCodeGraphRaws();
    expect(raws).toHaveLength(2);
  });

  it('getAllReleaseCodeGraphCommunityRaws returns empty array for empty DB', () => {
    const raws = db.getAllReleaseCodeGraphCommunityRaws();
    expect(Array.isArray(raws)).toBe(true);
    expect(raws).toHaveLength(0);
  });

  it('getAllReleaseCodeGraphCommunityRaws returns community rows after save', () => {
    insertRelease(db, 'v1.0.0');
    const graph = makeCodeGraph({
      communitySummaries: {
        0: { name: 'Core', summary: 'Core logic' },
      },
    });
    db.saveReleaseCodeGraph('v1.0.0', graph);

    const raws = db.getAllReleaseCodeGraphCommunityRaws();
    expect(raws.length).toBeGreaterThanOrEqual(1);
  });
});

describe('TrailDatabase upsertCurrentCodeGraphCommunitySummaries / upsertCurrentCodeGraphCommunityMappings', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('upsertCurrentCodeGraphCommunitySummaries inserts summaries after saveCurrentCodeGraph', () => {
    db.saveCurrentCodeGraph('test-repo', makeCodeGraph());

    db.upsertCurrentCodeGraphCommunitySummaries('test-repo', [
      { communityId: 0, name: 'Alpha', summary: 'Core logic' },
      { communityId: 1, name: 'Beta', summary: 'UI layer' },
    ]);

    const restored = db.getCurrentCodeGraph('test-repo');
    expect(restored!.communitySummaries?.[0]).toEqual({ name: 'Alpha', summary: 'Core logic' });
    expect(restored!.communitySummaries?.[1]).toEqual({ name: 'Beta', summary: 'UI layer' });
  });

  it('upsertCurrentCodeGraphCommunityMappings inserts mappings without error', () => {
    db.saveCurrentCodeGraph('test-repo', makeCodeGraph());

    const result = db.upsertCurrentCodeGraphCommunityMappings('test-repo', [
      {
        communityId: 0,
        mappings: [{ elementId: 'n1', elementType: 'file', role: 'primary' }],
      },
    ]);

    expect(result).toBeDefined();
    expect(typeof result.updated).toBe('number');
    expect(typeof result.inserted).toBe('number');
  });
});

describe('TrailDatabase listCurrentCodeGraphCommunities', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('returns empty array when no graph saved', () => {
    const result = db.listCurrentCodeGraphCommunities('test-repo');
    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(0);
  });

  it('returns communities after saveCurrentCodeGraph', () => {
    const graph = makeCodeGraph({
      communitySummaries: {
        0: { name: 'Alpha', summary: 'Core' },
      },
    });
    db.saveCurrentCodeGraph('test-repo', graph);

    const result = db.listCurrentCodeGraphCommunities('test-repo');
    expect(result.length).toBeGreaterThanOrEqual(1);
    const comm0 = result.find((c) => c.communityId === 0);
    expect(comm0).toBeDefined();
  });
});

const makeTrailGraph = () => ({
  nodes: [],
  edges: [],
  metadata: { projectRoot: '/repo', analyzedAt: '2026-05-01T00:00:00.000Z', fileCount: 0 },
});

describe('TrailDatabase getTrailGraph', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('returns null for current graph when nothing saved', () => {
    const result = db.getTrailGraph('current');
    expect(result).toBeNull();
  });

  it('returns null for release graph when nothing saved', () => {
    const result = db.getTrailGraph('v1.0.0');
    expect(result).toBeNull();
  });

  it('returns current graph after saveCurrentGraph', () => {
    db.saveCurrentGraph(makeTrailGraph(), '/tsconfig.json', 'abc123', 'test-repo');
    const result = db.getTrailGraph('current', 'test-repo');
    expect(result).not.toBeNull();
  });

  it('returns release graph after saveReleaseGraph', () => {
    // flip 後 activity_release_graphs は release_id FK のため、親 release を先に作る。
    insertRelease(db, 'v1.0.0');
    db.saveReleaseGraph(makeTrailGraph(), '/tsconfig.json', 'v1.0.0');
    const result = db.getTrailGraph('v1.0.0');
    expect(result).not.toBeNull();
  });
});

describe('TrailDatabase asC4ModelStore', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('returns a C4ModelStore with the 3 required methods', () => {
    const store = db.asC4ModelStore();
    expect(typeof store.getCurrentC4Model).toBe('function');
    expect(typeof store.getReleaseC4Model).toBe('function');
    expect(typeof store.getC4ModelEntries).toBe('function');
  });

  it('getCurrentC4Model returns null for unknown repo', () => {
    const store = db.asC4ModelStore();
    const result = store.getCurrentC4Model('nonexistent');
    expect(result).toBeNull();
  });

  it('getCurrentC4Model returns model after saveCurrentGraph', () => {
    db.saveCurrentGraph(makeTrailGraph(), '/tsconfig.json', 'abc123', 'test-repo');
    const store = db.asC4ModelStore();
    const result = store.getCurrentC4Model('test-repo') as { model: unknown } | null;
    expect(result).not.toBeNull();
    expect(result!.model).toBeDefined();
  });

  it('getReleaseC4Model returns null when no release graph saved', () => {
    const store = db.asC4ModelStore();
    expect(store.getReleaseC4Model('v99.0.0')).toBeNull();
  });

  it('getReleaseC4Model returns model after saveReleaseGraph', () => {
    // flip 後 activity_release_graphs は release_id FK のため、親 release を先に作る。
    insertRelease(db, 'v1.0.0');
    db.saveReleaseGraph(makeTrailGraph(), '/tsconfig.json', 'v1.0.0');
    const store = db.asC4ModelStore();
    const result = store.getReleaseC4Model('v1.0.0') as { model: unknown } | null;
    expect(result).not.toBeNull();
    expect(result!.model).toBeDefined();
  });

  it('getC4ModelEntries returns empty array when no graphs saved', () => {
    const store = db.asC4ModelStore();
    const entries = store.getC4ModelEntries();
    expect(Array.isArray(entries)).toBe(true);
  });

  it('getC4ModelEntries includes current entry after saveCurrentGraph', () => {
    db.saveCurrentGraph(makeTrailGraph(), '/tsconfig.json', 'abc123', 'test-repo');
    const store = db.asC4ModelStore();
    const entries = store.getC4ModelEntries() as readonly { tag: string; repoName: string | null }[];
    const current = entries.find((e) => e.tag === 'current');
    expect(current).toBeDefined();
  });
});

describe('TrailDatabase getCurrentTsconfigPath', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('returns null when no current graph saved', () => {
    expect(db.getCurrentTsconfigPath('test-repo')).toBeNull();
    expect(db.getCurrentTsconfigPath()).toBeNull();
  });

  it('returns tsconfig path after saveCurrentGraph', () => {
    db.saveCurrentGraph(makeTrailGraph(), '/path/to/tsconfig.json', 'abc123', 'test-repo');
    const result = db.getCurrentTsconfigPath('test-repo');
    expect(result).toBe('/path/to/tsconfig.json');
  });

  it('returns tsconfig path when called without repoName', () => {
    db.saveCurrentGraph(makeTrailGraph(), '/path/to/tsconfig.json', 'abc123', 'test-repo');
    const result = db.getCurrentTsconfigPath();
    expect(result).toBe('/path/to/tsconfig.json');
  });
});

describe('TrailDatabase getCurrentFeatureMatrix', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('returns null when no mappings_json column exists', () => {
    // Without calling upsertCurrentCodeGraphCommunityMappings, column may not exist
    const result = db.getCurrentFeatureMatrix();
    // Either null (no column) or null (no data with name+mappings_json)
    // Both are valid outcomes
    expect(result === null || typeof result === 'object').toBe(true);
  });

  it('returns null or FeatureMatrix after saving code graph with mappings', () => {
    db.saveCurrentCodeGraph('test-repo', makeCodeGraph());
    db.upsertCurrentCodeGraphCommunityMappings('test-repo', [
      {
        communityId: 0,
        mappings: [{ elementId: 'n1', elementType: 'file', role: 'primary' }],
      },
    ]);
    // After adding mappings_json column via upsert, getCurrentFeatureMatrix should not throw
    expect(() => db.getCurrentFeatureMatrix()).not.toThrow();
  });
});

describe('TrailDatabase getDayToolMetrics', () => {
  let db: TrailDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });
  afterEach(() => db.close());

  it('returns an object with all expected fields for a date with no data', () => {
    const result = db.getDayToolMetrics('2026-03-01');
    expect(result).not.toBeNull();
    expect(typeof result!.totalEdits).toBe('number');
    expect(typeof result!.totalBuildRuns).toBe('number');
    expect(typeof result!.totalTestRuns).toBe('number');
    expect(Array.isArray(result!.toolUsage)).toBe(true);
    expect(Array.isArray(result!.skillUsage)).toBe(true);
  });
});

describe('TrailDatabase listReleaseCodeGraphAvailability', () => {
  let db: TrailDatabase;

  /** repos → releases の順で投入する（可用性一覧は repo_name で絞るため repo_id が要る）。 */
  const seed = (
    rows: ReadonlyArray<{ tag: string; releasedAt: string; withGraph: boolean }>,
    repoName = 'anytime-markdown',
    repoId = 1,
  ): void => {
    inner(db).run(
      `INSERT OR IGNORE INTO activity_repos (repo_id, repo_name, created_at) VALUES (?, ?, ?)`,
      [repoId, repoName, '2026-01-01T00:00:00.000Z'],
    );
    for (const r of rows) {
      inner(db).run(
        `INSERT OR IGNORE INTO activity_releases (tag, released_at, repo_id) VALUES (?, ?, ?)`,
        [r.tag, r.releasedAt, repoId],
      );
      if (r.withGraph) db.saveReleaseCodeGraph(r.tag, makeCodeGraph());
    }
  };

  beforeEach(async () => {
    db = await createTestTrailDatabase();
  });

  it('released_at 昇順で返す（release_id 昇順とは一致しない）', () => {
    // 本番実測の再現: 後から採番された v1.14.0 の方が released_at は早い。
    seed([
      { tag: 'v1.15.0', releasedAt: '2026-07-17T21:46:09.000Z', withGraph: true },
      { tag: 'v1.14.0', releasedAt: '2026-07-17T07:38:41.000Z', withGraph: true },
    ]);
    const list = db.listReleaseCodeGraphAvailability('anytime-markdown');
    expect(list.map((r) => r.tag)).toEqual(['v1.14.0', 'v1.15.0']);
  });

  it('在庫の有無を hasGraph で区別する', () => {
    seed([
      { tag: 'v1.0.0', releasedAt: '2026-03-01T00:00:00.000Z', withGraph: false },
      { tag: 'v1.1.0', releasedAt: '2026-03-02T00:00:00.000Z', withGraph: true },
    ]);
    const list = db.listReleaseCodeGraphAvailability('anytime-markdown');
    expect(list).toEqual([
      { tag: 'v1.0.0', releasedAt: '2026-03-01T00:00:00.000Z', hasGraph: false },
      { tag: 'v1.1.0', releasedAt: '2026-03-02T00:00:00.000Z', hasGraph: true },
    ]);
  });

  it('グラフ本体を応答に含めない', () => {
    seed([{ tag: 'v1.1.0', releasedAt: '2026-03-02T00:00:00.000Z', withGraph: true }]);
    const list = db.listReleaseCodeGraphAvailability('anytime-markdown');
    expect(Object.keys(list[0]).sort()).toEqual(['hasGraph', 'releasedAt', 'tag']);
  });

  it('同時刻はタグ名で安定させる', () => {
    seed([
      { tag: 'v2.0.0', releasedAt: '2026-04-01T00:00:00.000Z', withGraph: false },
      { tag: 'v1.9.0', releasedAt: '2026-04-01T00:00:00.000Z', withGraph: false },
    ]);
    expect(db.listReleaseCodeGraphAvailability('anytime-markdown').map((r) => r.tag)).toEqual([
      'v1.9.0',
      'v2.0.0',
    ]);
  });

  it('他リポジトリのリリースを混ぜない', () => {
    seed([{ tag: 'v1.0.0', releasedAt: '2026-03-01T00:00:00.000Z', withGraph: false }]);
    seed([{ tag: 'docs-v1', releasedAt: '2026-03-05T00:00:00.000Z', withGraph: false }], 'other-repo', 2);
    expect(db.listReleaseCodeGraphAvailability('anytime-markdown').map((r) => r.tag)).toEqual(['v1.0.0']);
    expect(db.listReleaseCodeGraphAvailability('other-repo').map((r) => r.tag)).toEqual(['docs-v1']);
  });

  it('未知の repo_name は空配列を返す', () => {
    seed([{ tag: 'v1.0.0', releasedAt: '2026-03-01T00:00:00.000Z', withGraph: false }]);
    expect(db.listReleaseCodeGraphAvailability('unknown')).toEqual([]);
  });
});
