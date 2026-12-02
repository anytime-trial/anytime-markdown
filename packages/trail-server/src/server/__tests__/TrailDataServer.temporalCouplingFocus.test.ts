// /api/temporal-coupling の file 指定（mcp-trail K8・FR-33）

jest.mock('ws', () => ({ WebSocketServer: jest.fn(() => ({ on: jest.fn(), close: jest.fn((cb?: () => void) => cb?.()) })) }));
jest.mock('@anytime-markdown/trail-activity/c4', () => ({ fetchC4Model: jest.fn() }));

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { TrailDatabase } from '@anytime-markdown/trail-db';
import { TrailDataServer } from '../TrailDataServer';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';

type SqlJsDb = {
  run: (sql: string, params?: ReadonlyArray<unknown>) => void;
};

const isoDaysAgo = (days: number): string =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

// x/y は強く結びつき（jaccard 1）、a の相手 b は弱い（jaccard 1/3）
const seed = (db: TrailDatabase): void => {
  const inner = (db as unknown as { db: SqlJsDb }).db;
  inner.run(
    `INSERT INTO activity_sessions (id, slug, version, entrypoint, model, start_time, end_time, message_count, file_path, file_size, imported_at) VALUES ('s1', 's1', '0', '', '', '', '', 0, '', 0, '')`,
  );
  const commits: Array<[string, string[]]> = [
    ['h1', ['src/x.ts', 'src/y.ts']],
    ['h2', ['src/x.ts', 'src/y.ts']],
    ['h3', ['src/a.ts', 'src/b.ts']],
    ['h4', ['src/a.ts']],
    ['h5', ['src/b.ts']],
  ];
  commits.forEach(([hash, files], i) => {
    inner.run(
      `INSERT INTO activity_session_commits (session_id, commit_hash, committed_at) VALUES ('s1', ?, ?)`,
      [hash, isoDaysAgo(i + 1)],
    );
    for (const f of files) {
      inner.run(`INSERT INTO activity_commit_files (commit_hash, file_path) VALUES (?, ?)`, [hash, f]);
    }
  });
};

describe('GET /api/temporal-coupling?file=', () => {
  let server: TrailDataServer;
  let db: TrailDatabase;
  let port: number;
  const url = (query: string): string =>
    `http://127.0.0.1:${port}/api/temporal-coupling?repo=r&minChange=1&threshold=0&${query}`;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
    seed(db);
    server = new TrailDataServer('/tmp', db, makeMockLogger());
    await server.start(0);
    port = server.port;
  });

  afterEach(async () => {
    await server.stop();
    db.close();
  });

  it('起点ファイルで絞ってから topK で切り、応答に file を返す', async () => {
    const global = await (await fetch(url('topK=1'))).json() as { edges: Array<{ source: string }> };
    expect(global.edges.map((e) => e.source)).toEqual(['src/x.ts']);

    const res = await fetch(url('topK=1&file=src%2Fa.ts'));
    expect(res.status).toBe(200);
    const body = await res.json() as { file: string; edges: Array<{ source: string; target: string }> };
    expect(body.file).toBe('src/a.ts');
    expect(body.edges.map((e) => [e.source, e.target])).toEqual([['src/a.ts', 'src/b.ts']]);
  });

  it.each([
    ['directional=true'],
    ['granularity=session'],
    ['granularity=subagentType'],
  ])('file と %s の組み合わせは 400 にする', async (extra) => {
    const res = await fetch(url(`file=src%2Fa.ts&${extra}`));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/file/);
  });

  it('空の file は 400 にする', async () => {
    const res = await fetch(url('file='));
    expect(res.status).toBe(400);
  });
});
