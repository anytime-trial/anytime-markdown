import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as vscode from 'vscode';

import { discardAll, discardChanges, stageAll, sync, unstageAll, unstageFile } from '../GitOperations';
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

		it('pathspec の記号で始まる追跡済みファイルを削除せず、元の内容へ戻す', async () => {
			write(repo, ':note.md', 'base\n');
			git(repo, '--literal-pathspecs', 'add', '--', ':note.md');
			git(repo, 'commit', '-q', '-m', 'add note');
			write(repo, ':note.md', 'edited\n');
			showWarningMessage.mockResolvedValue('Discard');

			await discardChanges(makeHost(repo, false), await unstagedItem(repo, ':note.md'));

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(read(repo, ':note.md')).toBe('base\n');
		});

		it('一覧の表示後にステージされたファイルは、削除せずステージの内容へ戻す', async () => {
			write(repo, 'late.md', 'staged\n');
			const item = await unstagedItem(repo, 'late.md');
			git(repo, 'add', 'late.md');
			write(repo, 'late.md', 'edited\n');
			showWarningMessage.mockResolvedValue('Discard');

			await discardChanges(makeHost(repo, false), item);

			expect(read(repo, 'late.md')).toBe('staged\n');
		});

		it.each(['a.md', 'untracked.md'])('git が失敗したら %s を削除せずエラーを出す', async (rel) => {
			write(repo, rel, 'edited\n');
			const item = await unstagedItem(repo, rel);
			fs.writeFileSync(path.join(repo, '.git', 'index'), 'broken');
			showWarningMessage.mockResolvedValue('Discard');

			await discardChanges(makeHost(repo, false), item);

			expect(read(repo, rel)).toBe('edited\n');
			expect(showErrorMessage).toHaveBeenCalled();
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

	describe('空白・日本語を含むファイル名とリネーム（mdOnly）', () => {
		it('stageAll は空白・日本語を含む Markdown もステージする', async () => {
			write(repo, 'sp ace.md', 'new\n');
			write(repo, '仕様書.md', 'new\n');
			write(repo, 'src/y.ts', 'new\n');

			await stageAll(makeHost(repo, true), repo);

			expect(showErrorMessage).not.toHaveBeenCalled();
			const staged = git(repo, 'diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean).sort();
			expect(staged).toEqual(['sp ace.md', '仕様書.md'].sort());
		});

		it('discardAll は、先頭に空白のある未追跡ファイルと同名の追跡済みファイルを取り違えない', async () => {
			write(repo, ' a.md', 'untracked\n');
			showWarningMessage.mockResolvedValue('Discard All');

			await discardAll(makeHost(repo, true), repo);

			expect(fs.existsSync(path.join(repo, ' a.md'))).toBe(false);
			expect(read(repo, 'a.md')).toBe('base\n');
		});

		it('リネーム後に編集した Markdown（RM）があっても、stageAll は他の Markdown と一緒にステージする', async () => {
			git(repo, 'mv', 'a.md', 'b.md');
			write(repo, 'b.md', 'base\nedited\n');
			write(repo, 'c.md', 'new\n');

			await stageAll(makeHost(repo, true), repo);

			expect(showErrorMessage).not.toHaveBeenCalled();
			// 未ステージの変更も未追跡も残らない（リネームとして表示されるかは、git の類似度判定に依る）
			expect(git(repo, 'diff', '--name-only').trim()).toBe('');
			expect(git(repo, 'ls-files', '--others', '--exclude-standard').trim()).toBe('');
			const staged = git(repo, 'diff', '--cached', '--name-only', '--no-renames').trim().split('\n').sort();
			expect(staged).toEqual(['a.md', 'b.md', 'c.md']);
		});

		it('unstageAll はリネームのステージを、元のパスも含めて解除する', async () => {
			git(repo, 'mv', 'a.md', 'b.md');

			await unstageAll(makeHost(repo, true), repo);

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(git(repo, 'diff', '--cached', '--name-only').trim()).toBe('');
		});
	});

	describe('リネームの個別解除', () => {
		it('unstageFile は、元のパスの削除もステージから外す', async () => {
			git(repo, 'mv', 'a.md', 'b.md');
			const { staged } = await getChanges(repo);
			const item = new ChangesFileItem(staged[0], repo);
			expect(item.renamedFrom).toBe('a.md');

			await unstageFile(makeHost(repo, false), item);

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(git(repo, 'diff', '--cached', '--name-only').trim()).toBe('');
		});
	});

	describe('未マージ（コンフリクト中）のファイル', () => {
		beforeEach(() => {
			const base = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
			git(repo, 'checkout', '-q', '-b', 'other');
			write(repo, 'a.md', 'other\n');
			git(repo, 'commit', '-q', '-am', 'other');
			git(repo, 'checkout', '-q', base);
			write(repo, 'a.md', 'mine\n');
			git(repo, 'commit', '-q', '-am', 'mine');
			try { git(repo, 'merge', 'other'); } catch { /* コンフリクトで非ゼロ終了するのが前提 */ }
			expect(git(repo, 'status', '--porcelain')).toContain('UU a.md');
		});

		it('単体の破棄は HEAD の内容へ戻す', async () => {
			showWarningMessage.mockResolvedValue('Discard');
			const item = await unstagedItem(repo, 'a.md');

			await discardChanges(makeHost(repo, false), item);

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(showWarningMessage.mock.calls[0][0]).toContain('merge conflicts');
			expect(read(repo, 'a.md')).toBe('mine\n');
		});

		it('mdOnly の discardAll は未マージを飛ばし、他の Markdown は破棄する', async () => {
			write(repo, 'new.md', 'new\n');
			showWarningMessage.mockResolvedValue('Discard All');

			await discardAll(makeHost(repo, true), repo);

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(fs.existsSync(path.join(repo, 'new.md'))).toBe(false);
			expect(read(repo, 'a.md')).toContain('<<<<<<<');
			expect(showWarningMessage.mock.calls.at(-1)?.[0]).toContain('Skipped 1');
		});
	});

	describe('discardAll は、対象を確かめられないときに破棄しない', () => {
		it('変更一覧の取得に失敗したら、確認を出さずに中止する', async () => {
			write(repo, 'src/x.ts', 'edited\n');
			fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true });

			await discardAll(makeHost(repo, false), repo);

			expect(showWarningMessage).not.toHaveBeenCalled();
			expect(showErrorMessage).toHaveBeenCalledTimes(1);
			expect(read(repo, 'src/x.ts')).toBe('edited\n');
		});

		it('対象が 0 件なら、確認を出さずに終える', async () => {
			write(repo, 'src/x.ts', 'edited\n');

			await discardAll(makeHost(repo, true), repo);

			expect(showWarningMessage).not.toHaveBeenCalled();
			expect(read(repo, 'src/x.ts')).toBe('edited\n');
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

	describe('sync', () => {
		let remote: string;
		let other: string;

		beforeEach(() => {
			(vscode.window.showInformationMessage as unknown as jest.Mock).mockClear();
			remote = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'history-remote-')));
			other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'history-other-')));
			git(remote, 'init', '-q', '--bare');
			git(repo, 'remote', 'add', 'origin', remote);
			git(repo, 'push', '-q', '-u', 'origin', 'HEAD');
			// 別のクローンが、リモートへ新しいコミットを積む
			git(other, 'clone', '-q', remote, '.');
			git(other, 'config', 'user.email', 'other@example.com');
			git(other, 'config', 'user.name', 'other');
			git(other, 'config', 'commit.gpgsign', 'false');
			write(other, 'remote.md', 'from remote\n');
			git(other, 'add', '-A');
			git(other, 'commit', '-q', '-m', 'remote commit');
			git(other, 'push', '-q');
		});

		afterEach(() => {
			fs.rmSync(remote, { recursive: true, force: true });
			fs.rmSync(other, { recursive: true, force: true });
		});

		it('fetch してから判定するので、取得していなかったリモートのコミットを取り込む', async () => {
			const host = makeHost(repo, false);

			await sync(host, repo);

			expect(showErrorMessage).not.toHaveBeenCalled();
			expect(git(repo, 'rev-parse', 'HEAD')).toBe(git(other, 'rev-parse', 'HEAD'));
			expect(read(repo, 'remote.md')).toBe('from remote\n');
		});

		it('ローカルだけにコミットがあれば push する', async () => {
			git(repo, 'pull', '-q');
			write(repo, 'local.md', 'local\n');
			git(repo, 'add', '-A');
			git(repo, 'commit', '-q', '-m', 'local commit');

			await sync(makeHost(repo, false), repo);

			expect(git(remote, 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', 'HEAD'));
		});

		it('fetch の prune で upstream が消えたら、完了と表示せずに警告する', async () => {
			git(repo, 'pull', '-q');
			git(repo, 'config', 'fetch.prune', 'true');
			write(repo, 'local.md', 'local\n');
			git(repo, 'add', '-A');
			git(repo, 'commit', '-q', '-m', 'local commit');
			// リモートでブランチが削除された（PR のマージ後など）
			git(remote, 'update-ref', '-d', `refs/heads/${git(repo, 'branch', '--show-current').trim()}`);

			await sync(makeHost(repo, false), repo);

			expect(vscode.window.showInformationMessage).not.toHaveBeenCalledWith('Sync completed.');
			expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('upstream'));
		});

		it('upstream が無いブランチでは、完了と表示せずに警告する', async () => {
			git(repo, 'checkout', '-q', '-b', 'no-upstream');

			await sync(makeHost(repo, false), repo);

			expect(vscode.window.showInformationMessage).not.toHaveBeenCalledWith('Sync completed.');
			expect(showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('upstream'));
		});
	});
});
