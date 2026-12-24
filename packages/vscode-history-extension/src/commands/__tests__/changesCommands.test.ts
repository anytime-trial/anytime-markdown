import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { TimelineProvider } from '@anytime-markdown/vscode-common';

import { ChangesGroupItem } from '../../providers/changes/types';
import { GitOriginalContentProvider, registerChangesCommands } from '../changesCommands';
import type { ChangesCommandsDeps } from '../changesCommands';
import { gitExec } from '../../utils/gitExec';

jest.mock('../../utils/gitExec');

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

	it('opens a staged file that no longer exists in the working tree against an empty virtual document', async () => {
		jest.mocked(gitExec).mockResolvedValue({ stdout: '# Original', stderr: '' });
		jest.mocked(vscode.commands.getCommands).mockResolvedValueOnce(['anytime-markdown.openCompareMode']);

		await registeredHandler('anytime-history.changesOpenFile')(
			'/repo', 'docs/a.md', 'staged', vscode.Uri.file('/repo/docs/a.md'), true, 'a.md (M)', undefined, false,
		);

		const [command, , right] = jest.mocked(vscode.commands.executeCommand).mock.calls[0];
		expect(command).toBe('vscode.diff');
		expect(right.scheme).toBe('anytime-history-original');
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
