/**
 * FR-04（mcp-trail 要件定義書）: R2 は最終取込日時、R3 は解析の実行日時を応答の meta.asOf に載せる。
 * 時点が読めないときは応答を止めず（補助情報のため fail-open）、asOf: null と理由を返す。
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { openBetterSqlite3 } from '../../internal/loadBetterSqlite3';
import { readResponseMeta } from '../../meta/readResponseMeta';

let ws: string;

function dbDir(): string {
  return path.join(ws, '.anytime', 'trail', 'db');
}

function writeActivityDb(opts: { generatedAt?: string | null; generatedAtB?: string; committedAt?: string[] } = {}): void {
  const db = openBetterSqlite3(path.join(dbDir(), 'activity.db'), { readonly: false });
  db.exec(`
    CREATE TABLE activity_repos (repo_id INTEGER PRIMARY KEY, repo_name TEXT NOT NULL);
    CREATE TABLE activity_current_code_graphs (repo_id INTEGER PRIMARY KEY, graph_json TEXT NOT NULL, generated_at TEXT, updated_at TEXT);
    CREATE TABLE activity_session_commits (session_id TEXT, commit_hash TEXT, committed_at TEXT, repo_id INTEGER);
    INSERT INTO activity_repos VALUES (1, 'repo-a'), (2, 'repo-b');
  `);
  if (opts.generatedAt !== undefined) {
    db.prepare('INSERT INTO activity_current_code_graphs VALUES (1, ?, ?, ?)').run('{}', opts.generatedAt, opts.generatedAt);
  }
  if (opts.generatedAtB !== undefined) {
    db.prepare('INSERT INTO activity_current_code_graphs VALUES (2, ?, ?, ?)').run('{}', opts.generatedAtB, opts.generatedAtB);
  }
  for (const [i, at] of (opts.committedAt ?? []).entries()) {
    db.prepare('INSERT INTO activity_session_commits VALUES (?, ?, ?, 1)').run(`s${i}`, `c${i}`, at);
  }
  db.prepare("INSERT INTO activity_session_commits VALUES ('other', 'x', '2099-01-01T00:00:00.000Z', 2)").run();
  db.close();
}

function writeCaravanDb(rows: Array<[string, string, string, string]>, layoutAt?: string): void {
  const db = openBetterSqlite3(path.join(dbDir(), 'caravan-book.db'), { readonly: false });
  db.exec(`
    CREATE TABLE caravan_pipeline_state (scope TEXT PRIMARY KEY, status TEXT, last_processed_at TEXT, error_detail TEXT);
    CREATE TABLE caravan_entity_layout (entity_id TEXT PRIMARY KEY, community_id INTEGER, graph_version TEXT, recorded_at TEXT);
  `);
  for (const r of rows) db.prepare('INSERT INTO caravan_pipeline_state VALUES (?, ?, ?, ?)').run(...r);
  if (layoutAt) db.prepare("INSERT INTO caravan_entity_layout VALUES ('e1', 0, 'v1', ?)").run(layoutAt);
  db.close();
}

const savedRepoEnv = process.env.TRAIL_REPO_NAME;

beforeEach(() => {
  delete process.env.TRAIL_REPO_NAME;
  // workspace の basename を repo 名にする（HTTP 経路のツール本体は basename で repo を決める）
  ws = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trail-meta-')), 'repo-a');
  fs.mkdirSync(dbDir(), { recursive: true });
});

afterEach(() => {
  fs.rmSync(path.dirname(ws), { recursive: true, force: true });
  if (savedRepoEnv === undefined) delete process.env.TRAIL_REPO_NAME;
  else process.env.TRAIL_REPO_NAME = savedRepoEnv;
});

describe('readResponseMeta: R2（取込の時点）', () => {
  it('ツールが依存する取込スコープのうち最も古い時点を返す', async () => {
    writeActivityDb();
    writeCaravanDb([
      ['review_session_incremental', 'idle', '2026-11-27T04:23:54.445Z', ''],
      ['review_incremental', 'idle', '', ''],
      ['code_incremental', 'idle', '2026-09-30T02:39:50.833Z', ''],
    ]);
    const meta = await readResponseMeta('get_review_history', { workspacePath: ws });
    expect(meta).toEqual({ asOf: '2026-11-27T04:23:54.445Z', asOfSource: 'review_session_incremental' });
  });

  it('依存スコープが止まっていれば ingest_error を incomplete に載せる。依存しないスコープの停止は載せない', async () => {
    writeActivityDb();
    writeCaravanDb([
      ['bug_history_incremental', 'error', '2026-11-23T09:12:18.000Z', 'parse failed'],
      ['spec_incremental', 'quarantine', '2026-11-29T09:17:54.285Z', 'bad spec'],
    ]);
    const meta = await readResponseMeta('get_bug_history', { workspacePath: ws });
    expect(meta.asOf).toBe('2026-11-23T09:12:18.000Z');
    expect(meta.incomplete).toEqual([
      expect.objectContaining({ kind: 'ingest_error', scope: 'bug_history_incremental', status: 'error' }),
    ]);
  });

  it('依存スコープに時点が 1 つも無ければ asOf: null と理由を返す', async () => {
    writeActivityDb();
    writeCaravanDb([['review_incremental', 'idle', '', '']]);
    const meta = await readResponseMeta('list_unaddressed_review_findings', { workspacePath: ws });
    expect(meta.asOf).toBeNull();
    expect(meta.incomplete).toEqual([expect.objectContaining({ kind: 'as_of_unavailable' })]);
  });

  it('caravan-book.db が無ければ例外にせず asOf: null と理由を返す', async () => {
    const meta = await readResponseMeta('search_caravan_book', { workspacePath: ws });
    expect(meta.asOf).toBeNull();
    expect(meta.incomplete).toEqual([expect.objectContaining({ kind: 'as_of_unavailable' })]);
  });
});

describe('readResponseMeta: R3（解析の時点）', () => {
  it('コードグラフ系は対象 repo の generated_at を返す', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z' });
    const meta = await readResponseMeta('get_code_dependencies', { workspacePath: ws, repoName: 'repo-a' });
    expect(meta).toEqual({ asOf: '2026-09-30T02:39:50.811Z', asOfSource: 'code_graph' });
  });

  it('repoName 省略時、HTTP 経路のツールは本体と同じく workspace の basename で repo を決める（解析済み repo が複数でも）', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z', generatedAtB: '2026-08-02T08:20:45.925Z' });
    for (const tool of ['get_code_dependencies', 'get_important_files', 'query_code_graph', 'find_code_path'] as const) {
      expect(await readResponseMeta(tool, { workspacePath: ws })).toEqual({ asOf: '2026-09-30T02:39:50.811Z', asOfSource: 'code_graph' });
    }
  });

  it('repoName 省略時、共変更も workspace の basename の repo のコミットを見る', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z', generatedAtB: '2026-08-02T08:20:45.925Z', committedAt: ['2026-11-29T10:42:29.000Z'] });
    expect(await readResponseMeta('get_cochange_partners', { workspacePath: ws })).toEqual({
      asOf: '2026-11-29T10:42:29.000Z',
      asOfSource: 'session_commits',
    });
  });

  it('repoName 省略時、直読み経路のツールは本体と同じく DB から repo を決め、複数なら asOf: null と理由を返す', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z', generatedAtB: '2026-08-02T08:20:45.925Z' });
    const meta = await readResponseMeta('get_c4_model', { workspacePath: ws });
    expect(meta.asOf).toBeNull();
    expect(meta.incomplete).toEqual([expect.objectContaining({ kind: 'as_of_unavailable', detail: expect.stringContaining('Multiple repos') })]);
  });

  it('未解析の repo は asOf: null と理由を返す', async () => {
    writeActivityDb({ generatedAt: '2026-09-30T02:39:50.811Z' });
    const meta = await readResponseMeta('list_elements', { workspacePath: ws, repoName: 'repo-b' });
    expect(meta.asOf).toBeNull();
    expect(meta.incomplete).toEqual([expect.objectContaining({ kind: 'as_of_unavailable', source: 'code_graph' })]);
  });

  it('共変更は対象 repo のコミットの最新時刻を返す（他 repo のコミットは見ない）', async () => {
    writeActivityDb({ committedAt: ['2026-11-01T00:00:00.000Z', '2026-11-29T10:42:29.000Z'] });
    const meta = await readResponseMeta('get_cochange_partners', { workspacePath: ws, repoName: 'repo-a' });
    expect(meta).toEqual({ asOf: '2026-11-29T10:42:29.000Z', asOfSource: 'session_commits' });
  });

  it('知識グラフのコミュニティは layout の最新の記録時刻を返す', async () => {
    writeActivityDb();
    writeCaravanDb([], '2026-11-27T13:31:17.680Z');
    const meta = await readResponseMeta('list_caravan_communities', { workspacePath: ws });
    expect(meta).toEqual({ asOf: '2026-11-27T13:31:17.680Z', asOfSource: 'caravan_layout' });
  });

  it('activity.db が無ければ例外にせず asOf: null と理由を返す', async () => {
    const meta = await readResponseMeta('get_c4_model', { workspacePath: ws, repoName: 'repo-a' });
    expect(meta.asOf).toBeNull();
    expect(meta.incomplete).toEqual([expect.objectContaining({ kind: 'as_of_unavailable', source: 'code_graph' })]);
  });
});
