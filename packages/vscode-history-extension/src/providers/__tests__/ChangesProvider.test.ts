import * as vscode from 'vscode';

jest.mock('../../utils/gitExec', () => ({ gitExec: jest.fn() }));
jest.mock('../../utils/GitLogger', () => ({
	GitLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), dispose: jest.fn() },
}));
jest.mock('../changes/GitOperations', () => ({
	commit: jest.fn(),
	push: jest.fn(),
}));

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

	it('対象が明示されていれば、選ばせない', async () => {
		const provider = new ChangesProvider();
		await provider.setTargetRoots(['/a', '/b']);

		await provider.push('/a');

		expect(showQuickPick).not.toHaveBeenCalled();
		expect(GitOps.push).toHaveBeenCalledWith(provider, '/a');
	});
});
