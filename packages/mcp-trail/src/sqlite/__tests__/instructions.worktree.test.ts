// 判断ログ由来の指示（タスク）は docsRoot 全体で共有され、取り込みは workspace_path に main checkout の
// パスを入れる。git worktree で動くセッションが list_open_instructions を呼ぶと、比べる workspacePath は
// worktree のパスになり何も見えなくなっていた（spec 31.trail/24 T5 のリスク）。

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import { listOpenInstructionsDirect } from '../instructions';
import { insertInstructionRow } from '../../__tests__/helpers/judgmentFixtures';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, stdio: 'pipe' });

describe('listOpenInstructionsDirect と git worktree', () => {
  let root: string;
  let main: string;
  let worktree: string;
  let db: BetterSqlite3.Database;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trail-worktree-')));
    main = path.join(root, 'repo');
    fs.mkdirSync(main);
    git(main, 'init', '-q');
    fs.writeFileSync(path.join(main, 'f.txt'), 'x');
    git(main, 'add', 'f.txt');
    git(main, 'commit', '-q', '-m', 'init');
    worktree = path.join(main, '.worktrees', 'wt');
    git(main, 'worktree', 'add', '-q', worktree, '-b', 'wt');
    db = new BetterSqlite3(':memory:');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('worktree から呼んでも main checkout のパスで取り込んだ指示が見える', () => {
    insertInstructionRow(db, { id: 'TASK-20261221-a', sessionIds: ['s1'], summary: 'main で取り込んだ', workspacePath: main });

    expect(listOpenInstructionsDirect(db, worktree, 10).map((r) => r.id)).toEqual(['TASK-20261221-a']);
  });

  it('worktree のパスで記録された旧行も、そのまま比べて見える', () => {
    insertInstructionRow(db, { id: 'legacy-wt', sessionIds: ['s1'], summary: 'worktree で宣言した', workspacePath: worktree });

    expect(listOpenInstructionsDirect(db, worktree, 10).map((r) => r.id)).toEqual(['legacy-wt']);
  });

  it('別リポジトリの指示は混ざらない', () => {
    insertInstructionRow(db, { id: 'other', sessionIds: ['s1'], summary: '別', workspacePath: path.join(root, 'other') });

    expect(listOpenInstructionsDirect(db, worktree, 10)).toEqual([]);
  });
});
