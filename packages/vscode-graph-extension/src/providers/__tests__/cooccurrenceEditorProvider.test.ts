import { parseCoocFile, serializeCoocFile } from '@anytime-trial/graph-core/presets/cooccurrenceFile';
import * as vscode from 'vscode';

import { CooccurrenceEditorProvider } from '../CooccurrenceEditorProvider';

jest.mock('@anytime-trial/graph-core/presets/cooccurrenceFile', () => ({
	parseCoocFile: jest.fn(() => ({})),
	serializeCoocFile: jest.fn(() => '{}'),
}));

const applyEdit = jest.mocked(vscode.workspace.applyEdit);

/** カスタムエディタを開き、webview からの保存を送る。 */
async function save(): Promise<void> {
	let receive: (message: unknown) => Promise<void> = async () => undefined;
	const panel = {
		webview: {
			options: {}, html: '', asWebviewUri: (value: unknown) => value, postMessage: jest.fn(),
			onDidReceiveMessage: (handler: typeof receive) => { receive = handler; },
		},
		onDidDispose: () => undefined,
	};
	const document_ = { uri: vscode.Uri.file('/ws/a.cooc.json'), lineCount: 1, getText: () => '{}' };
	CooccurrenceEditorProvider.register({ extensionUri: vscode.Uri.file('/ext') } as never);
	const provider = jest.mocked(vscode.window.registerCustomEditorProvider).mock.calls[0]![1] as
		vscode.CustomTextEditorProvider;
	await provider.resolveCustomTextEditor(document_ as never, panel as never, {} as never);
	await receive({ type: 'save', file: {} });
}

beforeEach(() => jest.clearAllMocks());

it('検証した本文を書き込み、成功時はエラーを出さない', async () => {
	await save();
	expect(serializeCoocFile).toHaveBeenCalled();
	expect(parseCoocFile).toHaveBeenCalled();
	expect(applyEdit).toHaveBeenCalledTimes(1);
	expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
});

it('VS Code が書き込みを拒否したら、利用者へ知らせる', async () => {
	applyEdit.mockResolvedValueOnce(false);
	await save();
	expect(vscode.window.showErrorMessage).toHaveBeenCalledTimes(1);
});
