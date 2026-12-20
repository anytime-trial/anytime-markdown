import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { LocalGitProvider, type LocalGitIo } from '../localGitProvider';

/**
 * 疑似 I/O の git は常に成功するため、未追跡パスの `git add` が pathspec エラーになる事実を
 * 再現できない。未コミットのチケットの扱いだけは実 git で確かめる。
 */
describe('未コミットのチケットを削除・アーカイブする（実 git）', () => {
  const REL = '.tickets/T-1-test.md';
  const ARCHIVED = '.tickets/archive/T-1-test.md';
  const TEXT = '本文\n';
  let root: string;

  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  const provider = (overrides: Partial<LocalGitIo> = {}): LocalGitProvider =>
    new LocalGitProvider({
      provider: 'local-git',
      repoRoot: root,
      io: {
        exists: async (p) => fs.existsSync(p),
        listFiles: async (d) => (fs.existsSync(d) ? fs.readdirSync(d) : []),
        readFile: async (p) => fs.readFileSync(p, 'utf8'),
        writeFile: async (p, t) => fs.writeFileSync(p, t),
        deleteFile: async (p) => fs.rmSync(p),
        rename: async (a, b) => {
          fs.mkdirSync(path.dirname(b), { recursive: true });
          fs.renameSync(a, b);
        },
        hash: (t) => t,
        git: async (args) => git(...args),
        ...overrides,
      },
    });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tickets-git-'));
    git('init', '-q');
    git('commit', '-q', '--allow-empty', '-m', 'init');
    fs.mkdirSync(path.join(root, '.tickets'));
    fs.writeFileSync(path.join(root, REL), TEXT);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it.each([
    ['未追跡', (): void => undefined],
    ['stage 済み', (): void => void git('add', '--', REL)],
    ['設定で隠れた未追跡', (): void => void git('config', 'status.showUntrackedFiles', 'no')],
  ])('%s の削除は成功し、内容を git の履歴から戻せる', async (_label, prepare) => {
    prepare();
    await provider().remove({ path: REL, version: TEXT });
    expect(fs.existsSync(path.join(root, REL))).toBe(false);
    expect(git('show', `HEAD~1:${REL}`)).toBe(TEXT);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('追跡済みで未コミットの変更がある削除も、変更後の内容を履歴に残す', async () => {
    git('add', '--', REL);
    git('commit', '-q', '-m', 'add');
    const edited = `${TEXT}追記\n`;
    fs.writeFileSync(path.join(root, REL), edited);
    await provider().remove({ path: REL, version: edited });
    expect(git('show', `HEAD~1:${REL}`)).toBe(edited);
  });

  it('インデックスだけに差分があっても削除できる', async () => {
    git('add', '--', REL);
    git('commit', '-q', '-m', 'add');
    fs.writeFileSync(path.join(root, REL), 'staged\n');
    git('add', '--', REL);
    fs.writeFileSync(path.join(root, REL), TEXT);
    await provider().remove({ path: REL, version: TEXT });
    expect(git('show', `HEAD~1:${REL}`)).toBe(TEXT);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('コミット済みなら余分なコミットを作らない', async () => {
    git('add', '--', REL);
    git('commit', '-q', '-m', 'add');
    await provider().remove({ path: REL, version: TEXT });
    expect(git('rev-list', '--count', 'HEAD').trim()).toBe('3');
  });

  it('未追跡のアーカイブは移動先までコミットする', async () => {
    await provider().archive({ path: REL, version: TEXT });
    expect(git('show', `HEAD:${ARCHIVED}`)).toBe(TEXT);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('事前のコミットに失敗したら、ファイルに触れない', async () => {
    const failing = provider({
      git: async (args) => {
        if (args[0] === 'commit') throw new Error('hook rejected');
        return git(...args);
      },
    });
    await expect(failing.remove({ path: REL, version: TEXT })).rejects.toThrow('hook rejected');
    expect(fs.readFileSync(path.join(root, REL), 'utf8')).toBe(TEXT);
  });

  it('.gitignore で除外されたチケットは、削除せずに失敗を返す', async () => {
    fs.writeFileSync(path.join(root, '.gitignore'), '.tickets/\n');
    await expect(provider().remove({ path: REL, version: TEXT })).rejects.toThrow();
    expect(fs.existsSync(path.join(root, REL))).toBe(true);
  });
});
