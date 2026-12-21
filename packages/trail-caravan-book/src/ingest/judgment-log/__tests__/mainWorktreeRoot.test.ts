import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveMainWorktreeRoot } from '../mainWorktreeRoot';

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'main-worktree-')));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, stdio: 'pipe' });

describe('resolveMainWorktreeRoot', () => {
  it('main checkout はそのまま返す', () => {
    git(dir, 'init', '-q');
    expect(resolveMainWorktreeRoot(dir)).toBe(dir);
  });

  it('git worktree は main checkout のルートへ解決する', () => {
    const main = join(dir, 'main');
    mkdirSync(main);
    git(main, 'init', '-q');
    writeFileSync(join(main, 'f.txt'), 'x');
    git(main, 'add', 'f.txt');
    git(main, 'commit', '-q', '-m', 'init');
    git(main, 'worktree', 'add', '-q', join(main, '.worktrees', 'wt'), '-b', 'wt');

    expect(resolveMainWorktreeRoot(join(main, '.worktrees', 'wt'))).toBe(main);
  });

  it('gitdir に commondir が無い（submodule 等）ときは入力を返す', () => {
    mkdirSync(join(dir, 'gitdir'));
    writeFileSync(join(dir, '.git'), `gitdir: ${join(dir, 'gitdir')}\n`);
    expect(resolveMainWorktreeRoot(dir)).toBe(dir);
  });

  it('git 管理外・存在しないパスは入力を返す（fail-open）', () => {
    expect(resolveMainWorktreeRoot(dir)).toBe(dir);
    expect(resolveMainWorktreeRoot(join(dir, 'missing'))).toBe(join(dir, 'missing'));
    expect(resolveMainWorktreeRoot('')).toBe('');
  });
});
