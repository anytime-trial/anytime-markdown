import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as vscode from 'vscode';

import { discardAll, discardChanges, stageAll, unstageAll } from '../GitOperations';
import type { GitOperationsHost } from '../GitOperations';
import { getChanges } from '../GitStatusParser';
import { ChangesFileItem } from '../types';

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', args, { cwd, encoding: 'utf-8' });
}

function write(repo: string, rel: string, content: string): void {
	const abs = path.join(repo, rel);
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, content, 'utf-8');
}

function read(repo: string, rel: string): string {
	return fs.readFileSync(path.join(repo, rel), 'utf-8');
}

function makeHost(repo: string, mdOnly: boolean): GitOperationsHost & { refresh: jest.Mock } {
	return { primaryGitRoot: repo, mdOnly, refresh: jest.fn() };
}

async function unstagedItem(repo: string, rel: string): Promise<ChangesFileItem> {
	const { unstaged } = await getChanges(repo);
	const change = unstaged.find(c => c.filePath === rel);
	if (!change) { throw new Error(`no unstaged change for ${rel}`); }
	return new ChangesFileItem(change, repo);
}

describe('GitOperations', () => {
	let repo: string;
	const showWarningMessage = vscode.window.showWarningMessage as unknown as jest.Mock;
	const showErrorMessage = vscode.window.showErrorMessage as unknown as jest.Mock;

	beforeEach(() => {
		repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'history-gitops-')));
		git(repo, 'init', '-q');
		git(repo, 'config', 'user.email', 'test@example.com');
		git(repo, 'config', 'user.name', 'test');
		git(repo, 'config', 'commit.gpgsign', 'false');
		write(repo, 'a.md', 'base\n');
		write(repo, 'src/x.ts', 'base\n');
		git(repo, 'add', '-A');
		git(repo, 'commit', '-q', '-m', 'init');
		showWarningMessage.mockReset();
		showErrorMessage.mockReset();
		// タブ API はモックに無いので、closeTab が走査する空のグループだけ与える
		(vscode.window as unknown as { tabGroups: unknown }).tabGroups = { all: [], close: jest.fn() };
	});

	afterEach(() => {
		fs.rmSync(repo, { recursive: true, force: true });
	});

	describe('discardChanges（未ステージ側）', () => {
		it('同じファイルのステージ済み変更を残し、未ステージ分だけを破棄する', async () => {
			write(repo, 'a.md', 'staged\n');
			git(repo, 'add', 'a.md');
			write(repo, 'a.md', 'staged\nunstaged\n');
			showWarningMessage.mockResolvedValue('Discard');

			await discardChanges(makeHost(repo, false), await unstagedItem(repo, 'a.md'));

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(read(repo, 'a.md')).toBe('staged\n');
			expect(git(repo, 'show', ':a.md')).toBe('staged\n');
		});

		it('新規に追加してから編集したファイル（AM）は、ステージした内容へ戻す', async () => {
			write(repo, 'new.md', 'added\n');
			git(repo, 'add', 'new.md');
			write(repo, 'new.md', 'added\nedited\n');
			showWarningMessage.mockResolvedValue('Discard');

			await discardChanges(makeHost(repo, false), await unstagedItem(repo, 'new.md'));

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(read(repo, 'new.md')).toBe('added\n');
		});

		it('未追跡ファイルは削除する', async () => {
			write(repo, 'untracked.md', 'x\n');
			showWarningMessage.mockResolvedValue('Discard');

			await discardChanges(makeHost(repo, false), await unstagedItem(repo, 'untracked.md'));

			expect(fs.existsSync(path.join(repo, 'untracked.md'))).toBe(false);
		});

		it('確認を取り消したら何も変えない', async () => {
			write(repo, 'a.md', 'edited\n');
			showWarningMessage.mockResolvedValue(undefined);

			await discardChanges(makeHost(repo, false), await unstagedItem(repo, 'a.md'));

			expect(read(repo, 'a.md')).toBe('edited\n');
		});
	});

	describe('mdOnly のとき、表示していないファイルを巻き込まない', () => {
		beforeEach(() => {
			write(repo, 'a.md', 'edited\n');
			write(repo, 'new[1].md', 'new\n');
			write(repo, 'src/x.ts', 'edited\n');
			write(repo, 'src/y.ts', 'new\n');
		});

		it('discardAll は Markdown の変更だけを破棄する', async () => {
			showWarningMessage.mockResolvedValue('Discard All');

			await discardAll(makeHost(repo, true), repo);

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(read(repo, 'a.md')).toBe('base\n');
			expect(fs.existsSync(path.join(repo, 'new[1].md'))).toBe(false);
			expect(read(repo, 'src/x.ts')).toBe('edited\n');
			expect(read(repo, 'src/y.ts')).toBe('new\n');
		});

		it('discardAll の確認文言に対象の件数を出す', async () => {
			showWarningMessage.mockResolvedValue(undefined);

			await discardAll(makeHost(repo, true), repo);

			expect(showWarningMessage.mock.calls[0][0]).toContain('2');
			expect(read(repo, 'a.md')).toBe('edited\n');
		});

		it('stageAll は Markdown の変更だけをステージする', async () => {
			await stageAll(makeHost(repo, true), repo);

			expect(showErrorMessage).not.toHaveBeenCalled();
			const staged = git(repo, 'diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean).sort();
			expect(staged).toEqual(['a.md', 'new[1].md']);
		});

		it('unstageAll は Markdown のステージだけを解除する', async () => {
			git(repo, 'add', '-A');

			await unstageAll(makeHost(repo, true), repo);

			expect(showErrorMessage).not.toHaveBeenCalled();
			const staged = git(repo, 'diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean).sort();
			expect(staged).toEqual(['src/x.ts', 'src/y.ts']);
		});
	});

	describe('mdOnly でないときは、リポジトリ全体を対象にする', () => {
		beforeEach(() => {
			write(repo, 'a.md', 'edited\n');
			write(repo, 'src/x.ts', 'edited\n');
			write(repo, 'src/y.ts', 'new\n');
		});

		it('discardAll は全ての未ステージ変更と未追跡ファイルを破棄する', async () => {
			showWarningMessage.mockResolvedValue('Discard All');

			await discardAll(makeHost(repo, false), repo);

			expect(read(repo, 'a.md')).toBe('base\n');
			expect(read(repo, 'src/x.ts')).toBe('base\n');
			expect(fs.existsSync(path.join(repo, 'src/y.ts'))).toBe(false);
		});

		it('stageAll は全ての変更をステージする', async () => {
			await stageAll(makeHost(repo, false), repo);

			const staged = git(repo, 'diff', '--cached', '--name-only').trim().split('\n').sort();
			expect(staged).toEqual(['a.md', 'src/x.ts', 'src/y.ts']);
		});
	});
});
