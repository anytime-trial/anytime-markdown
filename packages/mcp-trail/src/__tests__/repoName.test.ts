import * as path from 'path';
import BetterSqlite3, { type Database } from 'better-sqlite3';
import { resolveDefaultRepoName, resolveRepoName } from '../repoName';

// Phase H-3: activity_current_code_graphs から repo_name 列を撤去し repo_id PK にしたため、resolveRepoName は
// repos を JOIN して repo_name を引く。fixture も repos + repo_id スキーマで作る。
function createDb(rows: { repo_name: string }[] | null): Database {
  const db = new BetterSqlite3(':memory:');
  if (rows !== null) {
    db.exec('CREATE TABLE activity_repos (repo_id INTEGER PRIMARY KEY, repo_name TEXT UNIQUE)');
    db.exec('CREATE TABLE activity_current_code_graphs (repo_id INTEGER)');
    const upsertRepo = db.prepare(
      'INSERT INTO activity_repos (repo_name) VALUES (?) ON CONFLICT(repo_name) DO NOTHING',
    );
    const selectRepo = db.prepare('SELECT repo_id FROM activity_repos WHERE repo_name = ?');
    const insGraph = db.prepare('INSERT INTO activity_current_code_graphs (repo_id) VALUES (?)');
    for (const row of rows) {
      upsertRepo.run(row.repo_name);
      const repoId = (selectRepo.get(row.repo_name) as { repo_id: number }).repo_id;
      insGraph.run(repoId);
    }
  }
  return db;
}

describe('resolveRepoName', () => {
  let savedRepoName: string | undefined;

  beforeEach(() => {
    savedRepoName = process.env.TRAIL_REPO_NAME;
    delete process.env.TRAIL_REPO_NAME;
  });

  afterEach(() => {
    if (savedRepoName === undefined) delete process.env.TRAIL_REPO_NAME;
    else process.env.TRAIL_REPO_NAME = savedRepoName;
  });

  it('opts.repoName 指定 → それを返す', () => {
    const db = createDb([{ repo_name: 'other' }]);
    expect(resolveRepoName({ repoName: 'explicit' }, db)).toBe('explicit');
    db.close();
  });

  it('TRAIL_REPO_NAME 環境変数 → 環境変数を返す', () => {
    process.env.TRAIL_REPO_NAME = 'from-env';
    const db = createDb([{ repo_name: 'other' }]);
    expect(resolveRepoName({}, db)).toBe('from-env');
    db.close();
  });

  it('DB に1件 → その値を返す', () => {
    const db = createDb([{ repo_name: 'my-repo' }]);
    expect(resolveRepoName({}, db)).toBe('my-repo');
    db.close();
  });

  it('DB に複数 → Error を throw する', () => {
    const db = createDb([{ repo_name: 'repo-a' }, { repo_name: 'repo-b' }]);
    expect(() => resolveRepoName({}, db)).toThrow('Multiple repos found, specify repoName');
    db.close();
  });

  it('DB に0件 → path.basename(workspacePath) を返す', () => {
    const db = createDb([]);
    expect(resolveRepoName({ workspacePath: '/home/user/my-project' }, db)).toBe('my-project');
    db.close();
  });

  it('DB に0件 + workspacePath 未指定 → path.basename(process.cwd()) を返す', () => {
    const db = createDb([]);
    expect(resolveRepoName({}, db)).toBe(path.basename(process.cwd()));
    db.close();
  });

  it('テーブル不在 → path.basename(workspacePath) にフォールバックする', () => {
    const db = createDb(null); // テーブルを作らない
    expect(resolveRepoName({ workspacePath: '/home/user/fallback-repo' }, db)).toBe('fallback-repo');
    db.close();
  });
});

// HTTP 経路（TrailDataServer 経由）は DB を開かないため、DB 非依存の既定値解決を使う。
// 2026-11-29: repoName 省略時に空文字が送られ get_important_files が 400 で失敗した不具合の回帰テスト。
describe('resolveDefaultRepoName', () => {
  let savedRepoName: string | undefined;

  beforeEach(() => {
    savedRepoName = process.env.TRAIL_REPO_NAME;
    delete process.env.TRAIL_REPO_NAME;
  });

  afterEach(() => {
    if (savedRepoName === undefined) delete process.env.TRAIL_REPO_NAME;
    else process.env.TRAIL_REPO_NAME = savedRepoName;
  });

  it('opts.repoName 指定 → それを返す', () => {
    expect(resolveDefaultRepoName({ repoName: 'explicit', workspacePath: '/w/ws' })).toBe('explicit');
  });

  it('空文字の opts.repoName は未指定として扱う', () => {
    expect(resolveDefaultRepoName({ repoName: '', workspacePath: '/w/ws' })).toBe('ws');
  });

  it('TRAIL_REPO_NAME → workspacePath より優先する', () => {
    process.env.TRAIL_REPO_NAME = 'from-env';
    expect(resolveDefaultRepoName({ workspacePath: '/w/ws' })).toBe('from-env');
  });

  it('workspacePath の basename を返す', () => {
    expect(resolveDefaultRepoName({ workspacePath: '/anytime-markdown' })).toBe('anytime-markdown');
  });

  it('workspacePath も無ければ cwd の basename を返す', () => {
    expect(resolveDefaultRepoName({})).toBe(path.basename(process.cwd()));
  });
});
