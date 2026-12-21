import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { handleGetAcceptanceReview, GetAcceptanceReviewInputSchema } from '../../tools/getAcceptanceReview';

let root: string;
let parent: string;
let head: string;
let dbPath: string;
let previousHome: string | undefined;
const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 10_000 }).trim();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'acceptance-material-'));
  previousHome = process.env.TRAIL_HOME;
  process.env.TRAIL_HOME = join(root, '.anytime', 'trail');
  git('init', '-b', 'develop');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, 'README.md'), 'base');
  git('add', 'README.md');
  git('commit', '-m', 'base');
  parent = git('rev-parse', 'HEAD');
  git('checkout', '-b', 'topic');
  for (const name of ['a', 'b']) {
    mkdirSync(join(root, 'packages', name), { recursive: true });
    writeFileSync(join(root, 'packages', name, 'x.ts'), name);
  }
  git('add', 'packages/a/x.ts', 'packages/b/x.ts');
  git('commit', '-m', 'changes');
  head = git('rev-parse', 'HEAD');
  mkdirSync(join(root, '.anytime', 'trail', 'db'), { recursive: true });
  dbPath = join(root, '.anytime', 'trail', 'db', 'activity.db');
  mkdirSync(join(root, 'docs', 'spec', '92.doctrine'), { recursive: true });
  writeFileSync(join(root, 'CLAUDE.md'), '- docsRoot: ./docs\n');
  writeFileSync(join(root, 'docs', 'spec', '92.doctrine', 'a.ja.md'), '### A\n- 承認: canon（確認済み）\n- 主張: claim\n### B\n- 承認: draft');
});
afterEach(() => {
  if (previousHome === undefined) delete process.env.TRAIL_HOME;
  else process.env.TRAIL_HOME = previousHome;
  rmSync(root, { recursive: true, force: true });
});
it('session 未指定でも差分と規範を返し、検証根拠は出さない（旧検証台帳が DB に残っていても読まない）', async () => {
  // 廃止前のビルドが作った検証台帳を再現する。受け入れ確認はこれを読まず、節番号も詰める。
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE activity_verification_runs (package TEXT, kind TEXT, status TEXT, commit_hash TEXT, tree_state TEXT, started_at TEXT)`);
  db.prepare(`INSERT INTO activity_verification_runs VALUES ('a', 'unit', 'pass', ?, 'clean', '2026-01-02T00:00:00Z')`).run(head);
  db.close();
  const result = await handleGetAcceptanceReview({ workspacePath: root });
  expect(result.sessionId).toBeNull();
  expect(result.judgmentsScope).toBe('no_session');
  expect(result.judgments).toEqual([]);
  expect(result.incomplete).toBeUndefined();
  expect(result).not.toHaveProperty('verification');
  expect(result.diff.files.map((f) => f.path)).toEqual(['packages/a/x.ts', 'packages/b/x.ts']);
  expect(result.doctrine.clauses).toHaveLength(2);
  for (const text of ['セッション未指定のため、判断は対象外', '### 4. エスカレーション事項', '### 5. 規範（全条項）', 'canon 1 件 / draft 1 件']) expect(result.markdown).toContain(text);
  for (const text of ['検証済み', '検証結果', '### 6.']) expect(result.markdown).not.toContain(text);
});
it('commit と branch は指定した base/head を返す', async () => {
  const commit = await handleGetAcceptanceReview({ workspacePath: root, commit: head });
  expect(commit).toMatchObject({ baseRef: head + '^', headRef: head, target: { kind: 'commit', value: head } });
  expect(commit.diff.commits).toHaveLength(1);
  const branch = await handleGetAcceptanceReview({ workspacePath: root, branch: 'topic', base_ref: parent });
  expect(branch).toMatchObject({ baseRef: parent, headRef: 'topic', target: { kind: 'branch', value: 'topic' } });
});
it.each([{ commit: 'HEAD', branch: 'topic' }, { commit: 'HEAD', base_ref: 'develop' }, { commit: 'HEAD', head_ref: 'HEAD' }, { branch: 'topic', head_ref: 'HEAD' }])('衝突引数 %j を handler 入口で拒否する', async input => {
  await expect(handleGetAcceptanceReview({ ...input, workspacePath: root })).rejects.toThrow(/cannot be combined with/);
});
it('壊れた両 DB と規範の読取失敗を incomplete と注意行へ出す', async () => {
  mkdirSync(dbPath);
  mkdirSync(join(root, '.anytime', 'trail', 'db', 'caravan-book.db'));
  rmSync(join(root, 'docs', 'spec', '92.doctrine', 'a.ja.md'));
  mkdirSync(join(root, 'docs', 'spec', '92.doctrine', 'a.ja.md'));
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const result = await handleGetAcceptanceReview({ workspacePath: root, session_id: 's' });
    expect(result.doctrine.reason).toBe('read_failed');
    expect(result.incomplete).toEqual(expect.arrayContaining(['judgments:activity', 'judgments:caravan-book', 'doctrine'].map(section => ({ kind: 'section_failed', sections: [section], detail: expect.any(String) }))));
    // エラー文言は SQLite の版で変わるため、要素名と申告の形だけを見る
    expect(result.markdown).toMatch(/^- doctrine: .+$/m);
  } finally { error.mockRestore(); }
});
it('未作成 DB とテーブル不在は incomplete へ載せない', async () => {
  const missing = await handleGetAcceptanceReview({ workspacePath: root, session_id: 's' });
  expect(missing.judgmentsScope).toBe('session');
  expect(missing.incomplete).toBeUndefined();
  new DatabaseSync(dbPath).close();
  const empty = await handleGetAcceptanceReview({ workspacePath: root });
  expect(empty.incomplete).toBeUndefined();
});
it('session_id は任意で、include_diff=false では差分を取得しない', async () => {
  expect(GetAcceptanceReviewInputSchema.parse({ commit: 'HEAD' })).toEqual({ commit: 'HEAD' });
  const result = await handleGetAcceptanceReview({ workspacePath: root, include_diff: false });
  expect(result.diff.available).toBe(false);
});

it.each(['activity.db', 'caravan-book.db'])('片方だけ壊れた %s の失敗を個別に報告する', async name => {
  mkdirSync(join(root, '.anytime', 'trail', 'db', name));
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const result = await handleGetAcceptanceReview({ workspacePath: root, session_id: 's', include_diff: false });
    expect(result.incomplete).toEqual([{ kind: 'section_failed', sections: [name === 'activity.db' ? 'judgments:activity' : 'judgments:caravan-book'], detail: expect.any(String) }]);
  } finally { error.mockRestore(); }
});

// レビュー指摘（K6 マージ前）のリグレッション
it('session 未指定では、判断から導く節 2・4 も「なし」と書かず対象外と書く', async () => {
  const result = await handleGetAcceptanceReview({ workspacePath: root });
  expect(result.markdown).not.toContain('接地条項なし');
  expect(result.markdown).not.toContain('エスカレーションなし');
  expect(result.markdown.match(/セッション未指定のため/g)).toHaveLength(3);
});
// 独立レビュー（Codex）指摘のリグレッション
it('解決できない ref を pathspec と読んで「差分なし」にせず、差分を取得できないと返す', async () => {
  writeFileSync(join(root, 'x'), 'pathspec に化ける名前');
  const result = await handleGetAcceptanceReview({ workspacePath: root, base_ref: 'develop', head_ref: 'x' });
  expect(result.diff.available).toBe(false);
});
it.each(['HEAD\n## forged', 'HEAD\r', 'HEAD\u001b[31m'])('制御文字を含む ref %j を拒否する', async (ref) => {
  await expect(handleGetAcceptanceReview({ workspacePath: root, head_ref: ref })).rejects.toThrow(/control character/);
});
