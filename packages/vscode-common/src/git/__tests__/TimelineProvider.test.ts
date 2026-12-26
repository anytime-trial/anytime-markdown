import * as fs from 'node:fs';
import * as path from 'node:path';

jest.mock('vscode', () => {
	class TreeItem {
		description?: string;
		tooltip?: string;
		iconPath?: unknown;
		command?: unknown;
		constructor(public label: string, public collapsibleState?: number) {}
	}
	return {
		TreeItem,
		TreeItemCollapsibleState: { None: 0 },
		ThemeIcon: class { constructor(public id: string) {} },
		EventEmitter: class { fire = jest.fn(); event = jest.fn(); },
		Uri: { file: (fsPath: string) => ({ fsPath }) },
		extensions: { getExtension: jest.fn(() => undefined) },
	};
});

import { TimelineProvider } from '../TimelineProvider';
import type { GitRunner } from '../TimelineProvider';

const LOG_OUTPUT = [
	'1111111111111111111111111111111111111111', 'first', 'alice', '2026-01-02T03:04:05+00:00',
	'2222222222222222222222222222222222222222', 'second', 'bob', '2026-01-01T00:00:00+00:00',
].join('\n');

function makeProvider(runGit: jest.MockedFunction<GitRunner>): TimelineProvider {
	return new TimelineProvider('test.compare', runGit, jest.fn());
}

describe('TimelineProvider は、注入された GitRunner だけで git を実行する', () => {
	it('currentFileUri は現在表示しているファイルを返す', () => {
		const provider = makeProvider(jest.fn());
		expect(provider.currentFileUri).toBeNull();

		provider.refreshWithGitRoot('/repo/docs/a.md', '/repo');
		expect(provider.currentFileUri).toEqual({ fsPath: '/repo/docs/a.md' });

		const editorUri = { fsPath: '/other/b.md' } as never;
		provider.refresh(editorUri);
		expect(provider.currentFileUri).toBe(editorUri);

		provider.refresh(null);
		expect(provider.currentFileUri).toBeNull();
	});

	it('外部リポジトリの履歴は、gitRoot を cwd にして runGit で読む', async () => {
		const runGit = jest.fn<ReturnType<GitRunner>, Parameters<GitRunner>>().mockResolvedValue(LOG_OUTPUT);
		const provider = makeProvider(runGit);
		provider.refreshWithGitRoot('/repo/docs/a.md', '/repo');

		const items = await provider.getChildren();

		expect(runGit).toHaveBeenCalledWith(['log', '--format=%H%n%s%n%an%n%aI', '-50', '--', 'docs/a.md'], '/repo');
		expect(items.map(i => i.commit.message)).toEqual(['first', 'second']);
	});

	it('コミットの内容は runGit の show で読む', async () => {
		const runGit = jest.fn<ReturnType<GitRunner>, Parameters<GitRunner>>().mockResolvedValue(LOG_OUTPUT);
		const provider = makeProvider(runGit);
		provider.refreshWithGitRoot('/repo/docs/a.md', '/repo');
		const [item] = await provider.getChildren();
		runGit.mockResolvedValueOnce('file content');

		const content = await provider.getCommitContent(item);

		expect(runGit).toHaveBeenLastCalledWith(['show', '1111111111111111111111111111111111111111:docs/a.md'], '/repo');
		expect(content).toBe('file content');
	});

	it('vscode.git が使えないときの git root の検出も runGit で行う', async () => {
		const runGit = jest.fn<ReturnType<GitRunner>, Parameters<GitRunner>>()
			.mockResolvedValueOnce('/outside\n')
			.mockResolvedValueOnce(LOG_OUTPUT);
		const provider = makeProvider(runGit);
		provider.refresh({ fsPath: '/outside/docs/a.md' } as never);

		const items = await provider.getChildren();

		expect(runGit).toHaveBeenNthCalledWith(1, ['rev-parse', '--show-toplevel'], '/outside/docs');
		expect(runGit).toHaveBeenNthCalledWith(2, expect.arrayContaining(['log']), '/outside');
		expect(items).toHaveLength(2);
	});

	it('runGit が失敗したら、空の履歴を返してエラーを記録する', async () => {
		const runGit = jest.fn<ReturnType<GitRunner>, Parameters<GitRunner>>().mockRejectedValue(new Error('boom'));
		const logError = jest.fn();
		const provider = new TimelineProvider('test.compare', runGit, logError);
		provider.refreshWithGitRoot('/repo/a.md', '/repo');

		expect(await provider.getChildren()).toEqual([]);
		expect(logError).toHaveBeenCalledTimes(1);
	});

	it('子プロセスを直接起動しない（git の解決を迂回する経路を作らない）', () => {
		const source = fs.readFileSync(path.join(__dirname, '..', 'TimelineProvider.ts'), 'utf-8');
		expect(source).not.toMatch(/from 'node:child_process'|require\(['"](node:)?child_process['"]\)/);
	});
});
