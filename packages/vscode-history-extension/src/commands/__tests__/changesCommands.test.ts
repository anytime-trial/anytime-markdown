import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { TimelineProvider } from '@anytime-markdown/vscode-common';

import { ChangesGroupItem } from '../../providers/changes/types';
import { GitOriginalContentProvider, registerChangesCommands } from '../changesCommands';
import type { ChangesCommandsDeps } from '../changesCommands';
import { gitExec, GitExecError } from '../../utils/gitExec';

jest.mock('../../utils/gitExec', () => ({ ...jest.requireActual('../../utils/gitExec'), gitExec: jest.fn() }));

type Handler = (...args: unknown[]) => unknown;

function registeredHandler(command: string): Handler {
	const registerCommand = vscode.commands.registerCommand as unknown as jest.Mock;
	const call = registerCommand.mock.calls.find(c => c[0] === command);
	if (!call) { throw new Error(`command not registered: ${command}`); }
	return call[1] as Handler;
}

describe('registerChangesCommands（グループのインラインボタン）', () => {
	const provider = { stageAll: jest.fn(), unstageAll: jest.fn(), discardAll: jest.fn() };

	beforeEach(() => {
		(vscode.commands.registerCommand as unknown as jest.Mock).mockClear();
		jest.clearAllMocks();
		const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;
		registerChangesCommands(context, {
			changesProvider: provider as unknown as ChangesCommandsDeps['changesProvider'],
			timelineProvider: new TimelineProvider('test.compare', jest.fn()),
			gitContentProvider: new GitOriginalContentProvider(),
		});
	});

	it.each([
		['anytime-history.stageAll', 'stageAll'],
		['anytime-history.unstageAll', 'unstageAll'],
		['anytime-history.discardAll', 'discardAll'],
	] as const)('%s はツリー要素から gitRoot を取り出して渡す', (command, method) => {
		registeredHandler(command)(new ChangesGroupItem('changes', 1, '/repo'));

		expect(provider[method]).toHaveBeenCalledWith('/repo');
	});

	it('引数なしで呼ばれたら undefined を渡し、primary に任せる', () => {
		registeredHandler('anytime-history.stageAll')();

		expect(provider.stageAll).toHaveBeenCalledWith(undefined);
	});
});

describe('registerChangesCommands（ファイルの操作）', () => {
	const provider = { stageFile: jest.fn(), unstageFile: jest.fn(), discardChanges: jest.fn() };
	let gitContentProvider: GitOriginalContentProvider;
	let timelineProvider: TimelineProvider;

	beforeEach(() => {
		jest.clearAllMocks();
		gitContentProvider = new GitOriginalContentProvider();
		timelineProvider = new TimelineProvider('test.compare', jest.fn());
		registerChangesCommands({ subscriptions: [] } as unknown as vscode.ExtensionContext, {
			changesProvider: provider as unknown as ChangesCommandsDeps['changesProvider'],
			timelineProvider,
			gitContentProvider,
		});
	});

	it.each(['stageFile', 'unstageFile', 'discardChanges'] as const)(
		'%s ignores an absent argument or a group item', (command) => {
			const handler = registeredHandler(`anytime-history.${command}`);
			expect(() => handler()).not.toThrow();
			handler(new ChangesGroupItem('changes', 1, '/repo'));
			expect(provider[command]).not.toHaveBeenCalled();
		},
	);

	it.each(['changesOpenFile', 'compareWithCommit'])('%s ignores missing arguments', async (command) => {
		await expect(registeredHandler(`anytime-history.${command}`)()).resolves.toBeUndefined();
		expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
		expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
	});

	it.each([['changes', ':docs/a.md'], ['staged', 'HEAD:docs/a.md']])(
		'opens a deleted %s Markdown file against an empty virtual document', async (group, gitObject) => {
			jest.mocked(gitExec).mockResolvedValue({ stdout: '# Original', stderr: '' });
			jest.mocked(vscode.commands.getCommands).mockResolvedValueOnce(['anytime-markdown.openCompareMode']);

			await registeredHandler('anytime-history.changesOpenFile')(
				'/repo', 'docs/a.md', group, vscode.Uri.file('/repo/docs/a.md'), true, 'a.md (D)', undefined, true,
			);

			expect(gitExec).toHaveBeenCalledWith(['show', gitObject], { cwd: '/repo' });
			expect(vscode.commands.executeCommand).toHaveBeenCalledTimes(1);
			const [command, left, right, title] = jest.mocked(vscode.commands.executeCommand).mock.calls[0];
			expect(command).toBe('vscode.diff');
			expect(title).toBe('a.md (D)');
			expect(right.scheme).toBe('anytime-history-original');
			expect(right.toString()).not.toBe(left.toString());
			expect(gitContentProvider.provideTextDocumentContent(left)).toBe('# Original');
			expect(gitContentProvider.provideTextDocumentContent(right)).toBe('');
		},
	);

	describe('ステージ済みの差分の右側', () => {
		let dir: string;
		let file: string;

		/** HEAD・インデックスの内容と、作業ツリーがインデックスと一致するかを決めた git を用意する */
		function mockGit(worktreeMatchesIndex: boolean): void {
			jest.mocked(gitExec).mockImplementation(async (args) => {
				if (args[0] === 'show') return { stdout: args[1] === 'HEAD:a.md' ? '# Head' : '# Index', stderr: '' };
				if (args[1] === 'diff' && !worktreeMatchesIndex) throw new GitExecError('differs', 1, '', '', dir);
				return { stdout: '', stderr: '' };
			});
		}

		beforeEach(() => {
			dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-open-'));
			file = path.join(dir, 'a.md');
			jest.mocked(vscode.commands.getCommands).mockResolvedValueOnce(['anytime-markdown.openCompareMode']);
		});

		afterEach(() => {
			jest.restoreAllMocks();
			fs.rmSync(dir, { recursive: true, force: true });
		});

		async function openStaged(): Promise<unknown[]> {
			await registeredHandler('anytime-history.changesOpenFile')(
				dir, 'a.md', 'staged', vscode.Uri.file(file), true, 'a.md (M)', undefined, false,
			);
			return jest.mocked(vscode.commands.executeCommand).mock.calls[0];
		}

		it('ステージ後に編集したファイルは、作業ツリーではなくインデックスの内容を右側に出す', async () => {
			fs.writeFileSync(file, '# Edited after staging');
			mockGit(false);

			const [command, left, right] = await openStaged() as [string, vscode.Uri, vscode.Uri];

			expect(command).toBe('vscode.diff');
			expect(gitExec).toHaveBeenCalledWith(['--literal-pathspecs', 'diff', '--quiet', '--', 'a.md'], { cwd: dir });
			expect(gitContentProvider.provideTextDocumentContent(left)).toBe('# Head');
			expect(right.scheme).toBe('anytime-history-original');
			expect(gitContentProvider.provideTextDocumentContent(right)).toBe('# Index');
		});

		it('ステージ後に作業ツリーから消したファイルも、インデックスの内容を右側に出す', async () => {
			mockGit(false);

			const [command, , right] = await openStaged() as [string, vscode.Uri, vscode.Uri];

			expect(command).toBe('vscode.diff');
			expect(gitContentProvider.provideTextDocumentContent(right)).toBe('# Index');
		});

		it('ディスク上はインデックスと同じでも、エディタに未保存の編集があればインデックスの内容を右側に出す', async () => {
			fs.writeFileSync(file, '# Index');
			mockGit(true);
			jest.replaceProperty(vscode.workspace, 'textDocuments', [
				{ isDirty: true, uri: vscode.Uri.file(file) } as vscode.TextDocument,
			]);

			const [command, , right] = await openStaged() as [string, vscode.Uri, vscode.Uri];

			expect(command).toBe('vscode.diff');
			expect(gitContentProvider.provideTextDocumentContent(right)).toBe('# Index');
		});

		it('未マージのファイルはインデックスに確定した内容が無いので、作業ツリーのファイルを開く', async () => {
			fs.writeFileSync(file, '<<<<<<< ours');
			jest.mocked(gitExec).mockImplementation(async (args) => {
				if (args[1] === 'HEAD:a.md') return { stdout: '# Head', stderr: '' };
				// 未マージのパスでは、diff --quiet は 1 を返し、show :<path> は stage 0 が無く失敗する
				throw new GitExecError('unmerged', args[0] === 'show' ? 128 : 1, '', '', dir);
			});

			const call = await openStaged();

			expect(call).toEqual(['anytime-markdown.openCompareMode', expect.objectContaining({ fsPath: file }), '# Head']);
		});

		it('作業ツリーがインデックスと同じなら、従来どおり Markdown の比較モードで開く', async () => {
			fs.writeFileSync(file, '# Index');
			mockGit(true);

			const call = await openStaged();

			expect(call).toEqual(['anytime-markdown.openCompareMode', expect.objectContaining({ fsPath: file }), '# Head']);
		});
	});

	it('opens an existing Markdown file in compare mode', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-open-'));
		try {
			const file = path.join(dir, 'a.md');
			fs.writeFileSync(file, '# Current');
			jest.mocked(gitExec).mockResolvedValue({ stdout: '# Original', stderr: '' });
			jest.mocked(vscode.commands.getCommands).mockResolvedValueOnce(['anytime-markdown.openCompareMode']);

			await registeredHandler('anytime-history.changesOpenFile')(
				dir, 'a.md', 'changes', vscode.Uri.file(file), true, 'a.md (M)', undefined, false,
			);

			expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
				'anytime-markdown.openCompareMode', expect.objectContaining({ fsPath: file }), '# Original',
			);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
