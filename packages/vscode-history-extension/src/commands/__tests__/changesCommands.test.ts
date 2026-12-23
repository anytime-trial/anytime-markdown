import * as vscode from 'vscode';

import { ChangesGroupItem } from '../../providers/changes/types';
import { GitOriginalContentProvider, registerChangesCommands } from '../changesCommands';
import type { ChangesCommandsDeps } from '../changesCommands';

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
			timelineProvider: undefined,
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
