import * as vscode from 'vscode';
import { TimelineProvider } from '@anytime-markdown/vscode-common';
import { activate } from '../extension';
import { SpecDocsProvider } from '../providers/SpecDocsProvider';

const createTreeView = jest.mocked(vscode.window.createTreeView);
const onDidChangeActiveTextEditor = jest.mocked(vscode.window.onDidChangeActiveTextEditor);

function context(): vscode.ExtensionContext {
	return {
		subscriptions: [],
		globalState: { get: jest.fn((_key, fallback) => fallback) },
		extensionPath: '/extension',
	} as unknown as vscode.ExtensionContext;
}

beforeEach(() => {
	jest.useFakeTimers();
	jest.clearAllMocks();
});

afterEach(() => {
	jest.restoreAllMocks();
	jest.useRealTimers();
});

it('ワークスペースフォルダなしでも4つのビューを登録し、Git ビューは空を返す', async () => {
	expect(vscode.workspace.workspaceFolders).toBeUndefined();
	await activate(context());
	await jest.runAllTimersAsync();

	expect(createTreeView.mock.calls.map(([id]) => id).sort()).toEqual([
		'anytimeHistory.changes',
		'anytimeHistory.graph',
		'anytimeHistory.specDocs',
		'anytimeHistory.timeline',
	]);
	for (const [id, { treeDataProvider }] of createTreeView.mock.calls) {
		if (id !== 'anytimeHistory.specDocs') {
			expect(await treeDataProvider!.getChildren()).toEqual([]);
		}
	}
});

it('外部履歴を保持した後、別の実ファイルにタイムラインが追従する', async () => {
	jest.spyOn(SpecDocsProvider.prototype as unknown as { saveToFile(): void }, 'saveToFile')
		.mockImplementation(() => {});
	jest.replaceProperty(vscode.workspace, 'workspaceFolders', [
		{ uri: vscode.Uri.file('/workspace'), name: 'workspace', index: 0 },
	]);
	await activate(context());
	const timeline = createTreeView.mock.calls.find(([id]) => id === 'anytimeHistory.timeline')![1]
		.treeDataProvider as TimelineProvider;
	const refresh = jest.spyOn(timeline, 'refresh');
	const onEditorChange = onDidChangeActiveTextEditor.mock.calls[0][0];
	const edit = (uri: vscode.Uri) => onEditorChange({ document: { uri } } as vscode.TextEditor);
	timeline.refreshWithGitRoot('/external/docs/a.md', '/external');

	onEditorChange(undefined);
	edit(vscode.Uri.parse('anytime-history-original:/other.md'));
	edit(vscode.Uri.file('/external/docs/a.md'));
	expect(refresh).not.toHaveBeenCalled();

	const other = vscode.Uri.file('/workspace/b.md');
	edit(other);
	expect(refresh).toHaveBeenCalledWith(other);
	expect(timeline.isExternalMode).toBe(false);
});
