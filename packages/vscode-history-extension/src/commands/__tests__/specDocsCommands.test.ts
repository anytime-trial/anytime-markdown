import * as vscode from 'vscode';
import { TimelineProvider } from '@anytime-markdown/vscode-common';
import { ChangesProvider } from '../../providers/ChangesProvider';
import { SpecDocsItem, SpecDocsProvider, SpecDocsRootItem } from '../../providers/SpecDocsProvider';
import { registerSpecDocsCommands } from '../specDocsCommands';
import type { SpecDocsCommandsDeps } from '../specDocsCommands';

const item = new SpecDocsItem('a.md', vscode.Uri.file('/docs/a.md'), false, vscode.TreeItemCollapsibleState.None);
const root = new SpecDocsRootItem('/docs', 'Docs');
const provider = {
	cut: jest.fn((node: SpecDocsItem) => node.resourceUri),
	copy: jest.fn((node: SpecDocsItem) => node.resourceUri),
	deleteItem: jest.fn((node: SpecDocsItem) => node.resourceUri),
	renameItem: jest.fn((node: SpecDocsItem) => node.resourceUri),
	removeRoot: jest.fn(),
	paste: jest.fn(),
	createFile: jest.fn(),
	createFolder: jest.fn(),
	importFiles: jest.fn(),
};
const getSelectedNode = jest.fn<SpecDocsItem | SpecDocsRootItem | undefined, []>();

function handler(name: string): (...args: unknown[]) => unknown {
	const command = jest.mocked(vscode.commands.registerCommand).mock.calls
		.find(([id]) => id === `anytime-history.specDocs${name}`);
	if (!command) throw new Error(`Command not registered: ${name}`);
	return command[1];
}

beforeEach(() => {
	jest.clearAllMocks();
	getSelectedNode.mockReset();
	const deps: SpecDocsCommandsDeps & { getSelectedNode: typeof getSelectedNode } = {
		specDocsProvider: provider as unknown as SpecDocsProvider,
		changesProvider: new ChangesProvider(),
		timelineProvider: new TimelineProvider('test.compare', jest.fn()),
		setActiveRoot: jest.fn(),
		getSelectedNode,
	};
	registerSpecDocsCommands({ subscriptions: [] } as unknown as vscode.ExtensionContext, deps);
});

it.each([
	['Cut', 'cut'], ['Copy', 'copy'], ['Delete', 'deleteItem'], ['Rename', 'renameItem'],
] as const)('%s uses the selected file and ignores an absent or incompatible selection', (command, method) => {
	expect(() => handler(command)()).not.toThrow();
	getSelectedNode.mockReturnValue(root);
	expect(() => handler(command)(root)).not.toThrow();
	expect(provider[method]).not.toHaveBeenCalled();

	getSelectedNode.mockReturnValue(item);
	handler(command)();
	handler(command)(root);
	getSelectedNode.mockReturnValue(root);
	handler(command)(item);
	expect(provider[method].mock.calls).toEqual([[item], [item], [item]]);
});

it.each([['CopyPath', '/docs/a.md'], ['CopyFileName', 'a.md']])(
	'%s copies the selected file and ignores an absent selection', (command, value) => {
		handler(command)();
		expect(vscode.env.clipboard.writeText).not.toHaveBeenCalled();
		getSelectedNode.mockReturnValue(item);
		handler(command)(root);
		expect(vscode.env.clipboard.writeText).toHaveBeenCalledWith(value);
	},
);

it('RemoveRoot uses the selected root and ignores an absent or incompatible selection', () => {
	expect(() => handler('RemoveRoot')()).not.toThrow();
	getSelectedNode.mockReturnValue(item);
	handler('RemoveRoot')(item);
	expect(provider.removeRoot).not.toHaveBeenCalled();
	getSelectedNode.mockReturnValue(root);
	handler('RemoveRoot')();
	expect(provider.removeRoot).toHaveBeenCalledWith(root.rootPath);
});

it.each([
	['Paste', 'paste'], ['CreateFile', 'createFile'], ['CreateFolder', 'createFolder'], ['ImportFiles', 'importFiles'],
] as const)('%s prefers the supplied node and otherwise uses the selection', (command, method) => {
	handler(command)();
	getSelectedNode.mockReturnValue(root);
	handler(command)();
	handler(command)(item);
	expect(provider[method].mock.calls).toEqual([[undefined], [root], [item]]);
});

it('OpenFile ignores a missing URI', async () => {
	await expect(handler('OpenFile')()).resolves.toBeUndefined();
	expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
});
