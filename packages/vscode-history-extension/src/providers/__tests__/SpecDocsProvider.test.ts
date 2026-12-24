import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';

jest.mock('../../utils/GitLogger', () => ({
	GitLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), dispose: jest.fn() },
}));

import { GitLogger } from '../../utils/GitLogger';
import { SpecDocsProvider, SpecDocsRootItem } from '../SpecDocsProvider';
import type { SpecDocsNode } from '../SpecDocsProvider';

const realFs = jest.requireActual<typeof import('node:fs')>('node:fs');

let tmp: string;

function write(relPath: string): void {
	const full = path.join(tmp, relPath);
	fs.mkdirSync(path.dirname(full), { recursive: true });
	fs.writeFileSync(full, '');
}

/** globalState に保存済みの値を持つ ExtensionContext の代わり */
function contextWith(saved: Record<string, unknown> = {}): vscode.ExtensionContext {
	const get = (key: string, fallback?: unknown): unknown => (key in saved ? saved[key] : fallback);
	return { globalState: { get } } as unknown as vscode.ExtensionContext;
}

function labels(nodes: SpecDocsNode[]): string[] {
	return nodes.map(n => String(n.label));
}

async function childrenOf(provider: SpecDocsProvider, dirPath: string): Promise<SpecDocsNode[]> {
	const parent = (await provider.getChildren(new SpecDocsRootItem(path.dirname(dirPath), 'root')))
		.find(n => n.label === path.basename(dirPath));
	if (!parent) { throw new Error(`not listed: ${dirPath}`); }
	return provider.getChildren(parent);
}

beforeEach(() => {
	jest.clearAllMocks();
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'specdocs-provider-'));
});

afterEach(() => {
	jest.restoreAllMocks();
	fs.rmSync(tmp, { recursive: true, force: true });
});

describe('SpecDocsProvider のツリー', () => {
	function createTree(): string {
		write('repo/readme.md');
		write('repo/main.ts');
		write('repo/.hidden.md');
		write('repo/deep/a/b/c/note.md');
		write('repo/code/src/index.ts');
		write('repo/dotonly/.draft.md');
		write('repo/node_modules/pkg/readme.md');
		write('repo/.config/notes.md');
		return path.join(tmp, 'repo');
	}

	it('「Markdown のみ」では、深い階層にだけ Markdown があるフォルダを残し、無いフォルダを出さない', async () => {
		const root = createTree();
		const provider = new SpecDocsProvider(contextWith({ 'anytimeHistory.specDocsRoots': [root] }));

		const top = await provider.getChildren(new SpecDocsRootItem(root, 'repo'));

		expect(labels(top)).toEqual(['deep', 'readme.md']);
	});

	it('隠しファイルしか無いフォルダは、開いても空なので「Markdown のみ」では出さない', async () => {
		const root = createTree();
		const provider = new SpecDocsProvider(contextWith({ 'anytimeHistory.specDocsRoots': [root] }));

		const top = await provider.getChildren(new SpecDocsRootItem(root, 'repo'));

		expect(labels(top)).not.toContain('dotonly');
	});

	it('「Markdown のみ」を切ると、隠し項目と node_modules 以外をすべて出す', async () => {
		const root = createTree();
		const provider = new SpecDocsProvider(contextWith({
			'anytimeHistory.specDocsRoots': [root],
			'anytimeHistory.mdOnly': false,
		}));

		const top = await provider.getChildren(new SpecDocsRootItem(root, 'repo'));

		expect(labels(top)).toEqual(['code', 'deep', 'dotonly', 'main.ts', 'readme.md']);
	});

	it('子の取得で、同期のディレクトリ読み取りを使わない', async () => {
		const root = createTree();
		const provider = new SpecDocsProvider(contextWith({ 'anytimeHistory.specDocsRoots': [root] }));
		const readdirSync = jest.spyOn(realFs, 'readdirSync');

		await provider.getChildren(new SpecDocsRootItem(root, 'repo'));

		expect(readdirSync).not.toHaveBeenCalled();
	});

	it('判定済みのフォルダは、子フォルダを開いても読み直さない。refresh の後は読み直す', async () => {
		const root = createTree();
		const provider = new SpecDocsProvider(contextWith({ 'anytimeHistory.specDocsRoots': [root] }));
		const readdir = jest.spyOn(realFs.promises, 'readdir');
		const readsOf = (dirPath: string): number => readdir.mock.calls.filter(([p]) => p === dirPath).length;
		const deepA = path.join(root, 'deep', 'a');

		await provider.getChildren(new SpecDocsRootItem(root, 'repo'));
		expect(labels(await childrenOf(provider, path.join(root, 'deep')))).toEqual(['a']);
		// deep/a は、ルートの判定で 1 回読んでいる。deep を開いたときの判定では読み直さない
		expect(readsOf(deepA)).toBe(1);

		provider.refresh();
		await provider.getChildren(new SpecDocsRootItem(root, 'repo'));
		expect(readsOf(deepA)).toBe(2);
	});

	it('ファイル監視がフォルダの増減を知らせたら、判定を捨てて読み直す', async () => {
		const root = createTree();
		const provider = new SpecDocsProvider(contextWith({ 'anytimeHistory.specDocsRoots': [root] }));
		const createWatcher = (vscode.workspace as unknown as { createFileSystemWatcher: jest.Mock }).createFileSystemWatcher;
		const onDidCreate: jest.Mock = createWatcher.mock.results[0].value.onDidCreate;
		const notifyCreated: () => void = onDidCreate.mock.calls[0][0];
		expect(labels(await provider.getChildren(new SpecDocsRootItem(root, 'repo')))).not.toContain('code');

		jest.useFakeTimers();
		try {
			write('repo/code/src/added.md');
			notifyCreated();
			jest.advanceTimersByTime(300);
		} finally {
			jest.useRealTimers();
		}

		expect(labels(await provider.getChildren(new SpecDocsRootItem(root, 'repo')))).toContain('code');
	});

	it('読めないフォルダは、例外にせず空として扱い、記録を残す', async () => {
		write('repo/file.md');
		const notDir = path.join(tmp, 'repo', 'file.md');
		const provider = new SpecDocsProvider(contextWith());

		const children = await provider.getChildren(new SpecDocsRootItem(notDir, 'x'));

		expect(children).toEqual([]);
		expect(GitLogger.error).toHaveBeenCalledWith(expect.stringContaining(notDir), expect.anything());
	});

	it('消えたフォルダは、空として扱う', async () => {
		const provider = new SpecDocsProvider(contextWith());

		expect(await provider.getChildren(new SpecDocsRootItem(path.join(tmp, 'gone'), 'x'))).toEqual([]);
	});
});

describe('SpecDocsProvider の設定ファイル', () => {
	let workspace: string;
	let storageFile: string;

	beforeEach(() => {
		workspace = path.join(tmp, 'workspace');
		fs.mkdirSync(workspace);
		storageFile = path.join(workspace, '.anytime', 'anytime-history.json');
		jest.replaceProperty(vscode.workspace, 'workspaceFolders', [
			{ uri: vscode.Uri.file(workspace), name: 'workspace', index: 0 },
		] as unknown as typeof vscode.workspace.workspaceFolders);
	});

	it('起動しただけでは、ワークスペースにファイルを作らない', () => {
		const provider = new SpecDocsProvider(contextWith());

		expect(provider.roots).toEqual([]);
		expect(fs.existsSync(path.join(workspace, '.anytime'))).toBe(false);
	});

	it('globalState に値があれば使い、起動時にはファイルへ写さない', () => {
		const provider = new SpecDocsProvider(contextWith({
			'anytimeHistory.specDocsRoots': [tmp],
			'anytimeHistory.mdOnly': false,
		}));

		expect(provider.roots).toEqual([tmp]);
		expect(provider.mdOnly).toBe(false);
		expect(fs.existsSync(storageFile)).toBe(false);
	});

	it('「Markdown のみ」を切り替えるとファイルへ書き、次の起動でその値を読む', () => {
		const provider = new SpecDocsProvider(contextWith({ 'anytimeHistory.specDocsRoots': [tmp] }));

		provider.toggleMdOnly();

		expect(fs.existsSync(storageFile)).toBe(true);
		const next = new SpecDocsProvider(contextWith());
		expect(next.mdOnly).toBe(false);
		expect(next.roots).toEqual([tmp]);
	});

	it('ワークスペースの自動登録は、一覧へ足すがファイルへ書かない', () => {
		const provider = new SpecDocsProvider(contextWith());

		provider.addWorkspaceRoot(workspace);

		expect(provider.roots).toEqual([workspace]);
		expect(fs.existsSync(path.join(workspace, '.anytime'))).toBe(false);
	});

	it('ルートを足すとファイルへ書き、次の起動でその値を読む', () => {
		const provider = new SpecDocsProvider(contextWith());

		provider.addRoot(tmp);

		expect(new SpecDocsProvider(contextWith()).roots).toEqual([tmp]);
	});
});
