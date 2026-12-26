import * as vscode from 'vscode';

jest.mock('../../utils/gitExec', () => ({ gitExec: jest.fn() }));
jest.mock('../../utils/GitLogger', () => ({
	GitLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), dispose: jest.fn() },
}));
jest.mock('../changes/GitOperations', () => ({
	commit: jest.fn(),
	push: jest.fn(),
	sync: jest.fn(),
}));

import { GitLogger } from '../../utils/GitLogger';
import { gitExec } from '../../utils/gitExec';
import { ChangesProvider } from '../ChangesProvider';
import * as GitOps from '../changes/GitOperations';

const mockGitExec = gitExec as jest.MockedFunction<typeof gitExec>;
const createFileSystemWatcher = (vscode.workspace as unknown as { createFileSystemWatcher: jest.Mock }).createFileSystemWatcher;
const showQuickPick = vscode.window.showQuickPick as unknown as jest.Mock;

/** rev-parse は、渡された cwd をそのまま gitRoot として返す */
function resolveRootsImmediately(): void {
	mockGitExec.mockImplementation(async (_args, options) => ({ stdout: `${String(options?.cwd)}\n`, stderr: '' }));
}

describe('ChangesProvider.setTargetRoots', () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it('直前の primary が残っていれば、ルートを足しても primary を保つ', async () => {
		resolveRootsImmediately();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);
		provider.setPrimaryRoot('/b');

		await provider.setTargetRoots(['/a', '/b', '/c']);

		expect(provider.primaryGitRoot).toBe('/b');
	});

	it('直前の primary が外れたら、先頭のルートへ移す', async () => {
		resolveRootsImmediately();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);
		provider.setPrimaryRoot('/b');

		await provider.setTargetRoots(['/a']);

		expect(provider.primaryGitRoot).toBe('/a');
	});

	it('呼び出しが重なったら、後の呼び出しの結果だけを残す', async () => {
		const pending: Array<{ cwd: string; resolve: () => void }> = [];
		mockGitExec.mockImplementation((_args, options) => new Promise(resolve => {
			const cwd = String(options?.cwd);
			pending.push({ cwd, resolve: () => resolve({ stdout: `${cwd}\n`, stderr: '' }) });
		}));
		const provider = new ChangesProvider();

		const first = provider.setTargetRoots(['/removed']);
		const second = provider.setTargetRoots(['/kept']);
		// 後の呼び出しを先に終わらせ、先の呼び出しを後から終わらせる
		pending.find(p => p.cwd === '/kept')?.resolve();
		await second;
		pending.find(p => p.cwd === '/removed')?.resolve();
		await first;

		expect(provider.primaryGitRoot).toBe('/kept');
		expect(provider.findGitRootForPath('/removed/file.md')).toBe('/kept');
		// 捨てた呼び出しのぶんの watcher を作らない
		expect(createFileSystemWatcher).toHaveBeenCalledTimes(1);
	});
});

describe('ChangesProvider.dispose', () => {
	it('破棄の後に終わった setTargetRoots は、watcher を作らない', async () => {
		jest.clearAllMocks();
		let release: () => void = () => undefined;
		mockGitExec.mockImplementation(() => new Promise(resolve => {
			release = () => resolve({ stdout: '/a\n', stderr: '' });
		}));
		const provider = new ChangesProvider();
		const pending = provider.setTargetRoots(['/a']);

		provider.dispose();
		release();
		await pending;

		expect(createFileSystemWatcher).not.toHaveBeenCalled();
	});

	it('watcher の生成に失敗しても、一覧は最新にする（外したリポジトリを対象に残さない）', async () => {
		jest.clearAllMocks();
		resolveRootsImmediately();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a']);
		const old = createFileSystemWatcher.mock.results[0].value as { dispose: jest.Mock };
		createFileSystemWatcher.mockImplementationOnce(() => { throw new Error('watch limit'); });

		await provider.setTargetRoots(['/b']);
		await provider.push();

		expect(GitLogger.error).toHaveBeenCalledTimes(1);
		expect(old.dispose).toHaveBeenCalledTimes(1);
		expect(provider.primaryGitRoot).toBe('/b');
		expect(GitOps.push).toHaveBeenCalledWith(provider, '/b');
	});
});

describe('ChangesProvider の Commit / Push の対象', () => {
	beforeEach(() => {
		jest.clearAllMocks();
		resolveRootsImmediately();
	});

	it('リポジトリが 1 つなら、選ばせずにそのリポジトリを対象にする', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a']);

		await provider.push();

		expect(showQuickPick).not.toHaveBeenCalled();
		expect(GitOps.push).toHaveBeenCalledWith(provider, '/a');
	});

	it('リポジトリが複数なら、対象を選ばせる', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);
		showQuickPick.mockImplementation(async (items: Array<{ gitRoot: string }>) => items.find(i => i.gitRoot === '/b'));

		await provider.push();
		await provider.commit();

		expect(GitOps.push).toHaveBeenCalledWith(provider, '/b');
		expect(GitOps.commit).toHaveBeenCalledWith(provider, '/b');
	});

	it('選択を取り消したら、何も実行しない', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);
		showQuickPick.mockResolvedValue(undefined);

		await provider.push();
		await provider.commit();

		expect(GitOps.push).not.toHaveBeenCalled();
		expect(GitOps.commit).not.toHaveBeenCalled();
	});

	it('引数なしの Sync も、リポジトリが複数なら対象を選ばせる', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);
		showQuickPick.mockResolvedValue(undefined);

		await provider.sync();

		expect(showQuickPick).toHaveBeenCalledTimes(1);
		expect(GitOps.sync).not.toHaveBeenCalled();
	});

	it('選んでいる間に一覧が 1 件へ減っても、取り消したら実行しない', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);
		showQuickPick.mockImplementation(async () => {
			await provider.setTargetRoots(['/a']);
			return undefined;
		});

		await provider.push();

		expect(GitOps.push).not.toHaveBeenCalled();
	});

	it('選んでいる間に外れたリポジトリは、対象にしない', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);
		showQuickPick.mockImplementation(async (items: Array<{ gitRoot: string }>) => {
			const picked = items.find(i => i.gitRoot === '/b');
			await provider.setTargetRoots(['/a']);
			return picked;
		});

		await provider.push();

		expect(GitOps.push).not.toHaveBeenCalled();
	});

	it('選んだ後に、選択中に始まったルートの更新を待ってから確かめる', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);
		let release: () => void = () => undefined;
		let switching: Promise<void> = Promise.resolve();
		showQuickPick.mockImplementation(async (items: Array<{ gitRoot: string }>) => {
			// 選択中に /b を外す更新が始まり、解決が済む前に選択が確定する
			mockGitExec.mockImplementation((_args, options) => new Promise(resolve => {
				release = () => resolve({ stdout: `${String(options?.cwd)}\n`, stderr: '' });
			}));
			switching = provider.setTargetRoots(['/a']);
			return items.find(i => i.gitRoot === '/b');
		});

		const pushing = provider.push();
		await new Promise(resolve => setImmediate(resolve));
		expect(GitOps.push).not.toHaveBeenCalled();
		release();
		await switching;
		await pushing;

		expect(GitOps.push).not.toHaveBeenCalled();
	});

	it('ルートの解決中は待ち、外したリポジトリを対象にしない', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a']);
		let release: () => void = () => undefined;
		mockGitExec.mockImplementation((_args, options) => new Promise(resolve => {
			release = () => resolve({ stdout: `${String(options?.cwd)}\n`, stderr: '' });
		}));
		const switching = provider.setTargetRoots(['/b']);

		const pushing = provider.push();
		await Promise.resolve();
		expect(GitOps.push).not.toHaveBeenCalled();
		release();
		await switching;
		await pushing;

		expect(GitOps.push).toHaveBeenCalledWith(provider, '/b');
	});

	it('リポジトリが無いときは、対象なしで操作へ渡す（案内は操作が出す）', async () => {
		const provider = new ChangesProvider();

		await provider.push();

		expect(GitOps.push).toHaveBeenCalledWith(provider, undefined);
	});

	it('対象が明示されていれば、選ばせない', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);

		await provider.push('/a');

		expect(showQuickPick).not.toHaveBeenCalled();
		expect(GitOps.push).toHaveBeenCalledWith(provider, '/a');
	});
});

describe('ChangesProvider の status の共有', () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	/** rev-parse は cwd を返し、status は変更 2 件（ステージ済み 1・未ステージ 1）を返す */
	function respondWithChanges(): void {
		mockGitExec.mockImplementation(async (args, options) => {
			if (args[0] === 'status') { return { stdout: 'M  a.md\0 M b.md\0', stderr: '' }; }
			if (args[1] === '--show-toplevel') { return { stdout: `${String(options?.cwd)}\n`, stderr: '' }; }
			return { stdout: 'main\n', stderr: '' };
		});
	}

	function statusCalls(): number {
		return mockGitExec.mock.calls.filter(([args]) => args[0] === 'status').length;
	}

	async function readWholeTree(provider: ChangesProvider): Promise<number> {
		let files = 0;
		for (const repo of await provider.getChildren()) {
			for (const group of await provider.getChildren(repo)) {
				files += (await provider.getChildren(group)).length;
			}
		}
		return files;
	}

	it('1 回の更新では、ツリーとバッジの件数が status を 1 回だけ実行する', async () => {
		respondWithChanges();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a']);

		expect(await readWholeTree(provider)).toBe(2);
		expect(await provider.getChangesCount()).toBe(2);

		expect(statusCalls()).toBe(1);
	});

	it('refresh の後は status を取り直す', async () => {
		respondWithChanges();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a']);
		await readWholeTree(provider);

		provider.refresh();
		await readWholeTree(provider);

		expect(statusCalls()).toBe(2);
	});

	it('status の失敗は覚えず、次に読むときに取り直す', async () => {
		respondWithChanges();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a']);
		const succeed = mockGitExec.getMockImplementation();
		mockGitExec.mockImplementation(async (args, options) => {
			if (args[0] === 'status') { throw new Error('index.lock exists'); }
			return succeed!(args, options);
		});
		expect(await provider.getChangesCount()).toBe(0);

		mockGitExec.mockImplementation(succeed!);

		expect(await provider.getChangesCount()).toBe(2);
	});

	it('操作が refresh せずに終わったら（途中で失敗したときなど）、次に読むときに取り直す', async () => {
		respondWithChanges();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a']);
		await readWholeTree(provider);
		(GitOps.sync as jest.Mock).mockResolvedValue(undefined);

		await provider.sync('/a');
		await readWholeTree(provider);

		expect(statusCalls()).toBe(2);
	});

	it('操作が自分で refresh したら、その後に読んだ一覧を捨てない', async () => {
		respondWithChanges();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a']);
		(GitOps.sync as jest.Mock).mockImplementation(async (host: ChangesProvider) => {
			host.refresh();
			await readWholeTree(provider);
		});

		await provider.sync('/a');
		await readWholeTree(provider);

		expect(statusCalls()).toBe(1);
	});

	it('リポジトリごとに別々に status を実行する', async () => {
		respondWithChanges();
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);

		await readWholeTree(provider);

		expect(statusCalls()).toBe(2);
	});
});
