import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { findGitDir, readGitBranch } from '../types';

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

describe('readGitBranch', () => {
	let dir: string;
	let repo: string;

	beforeEach(() => {
		dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'history-branch-')));
		repo = path.join(dir, 'repo');
		fs.mkdirSync(repo);
		git(repo, 'init', '-q', '-b', 'main');
		git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
			'commit', '-q', '--allow-empty', '-m', 'init');
	});

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('通常のリポジトリのブランチ名を返す', () => {
		expect(readGitBranch(findGitDir(repo)!)).toBe('main');
	});

	it('worktree（.git がファイル）でも、その worktree のブランチ名を返す', () => {
		const worktree = path.join(dir, 'wt');
		git(repo, 'worktree', 'add', '-q', '-b', 'feature/x', worktree);

		expect(readGitBranch(findGitDir(worktree)!)).toBe('feature/x');
	});

	it('gitdir が相対パスで書かれた .git ファイル（サブモジュールの形）を、.git の場所から解決する', () => {
		const sub = path.join(dir, 'sub');
		fs.mkdirSync(sub);
		fs.writeFileSync(path.join(sub, '.git'), 'gitdir: ../repo/.git\n');

		expect(readGitBranch(path.join(sub, '.git'))).toBe('main');
	});

	it('detached HEAD では、コミットの先頭 7 文字を返す', () => {
		const hash = git(repo, 'rev-parse', 'HEAD');
		git(repo, 'checkout', '-q', '--detach');

		expect(readGitBranch(findGitDir(repo)!)).toBe(hash.slice(0, 7));
	});

	it('gitdir を読めない .git ファイルでは HEAD を返す', () => {
		const broken = path.join(dir, 'broken');
		fs.mkdirSync(broken);
		fs.writeFileSync(path.join(broken, '.git'), 'not a gitdir line\n');

		expect(readGitBranch(path.join(broken, '.git'))).toBe('HEAD');
	});
});
