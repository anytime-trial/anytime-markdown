import * as vscode from 'vscode';

import { activate } from '../extension';

const fsMock = jest.mocked(vscode.workspace.fs);
const showInputBox = jest.mocked(vscode.window.showInputBox);
const showWarningMessage = vscode.window.showWarningMessage as unknown as jest.Mock;

async function runNewSheet(): Promise<void> {
	activate({ subscriptions: [], extensionUri: vscode.Uri.file('/ext') } as never);
	const call = jest.mocked(vscode.commands.registerCommand).mock.calls.find(([id]) => id === 'anytime-sheet.newSheet');
	await call![1]();
}

beforeEach(() => {
	jest.clearAllMocks();
	(vscode.workspace as unknown as { workspaceFolders: unknown[] }).workspaceFolders = [{ uri: vscode.Uri.file('/ws') }];
	showInputBox.mockResolvedValue('untitled');
	fsMock.stat.mockRejectedValue(Object.assign(new Error('none'), { code: 'FileNotFound' }));
});

it('新しいシートを、エディタが読める版で書き出す', async () => {
	await runNewSheet();
	const [uri, bytes] = fsMock.writeFile.mock.calls[0]!;
	expect(uri.fsPath).toBe('/ws/untitled.sheet');
	expect(JSON.parse(Buffer.from(bytes).toString('utf8'))).toMatchObject({ version: 2, activeSheet: 0 });
});

it('同名のファイルがあり、上書きを選ばなければ書き込まない', async () => {
	fsMock.stat.mockResolvedValue({} as never);
	showWarningMessage.mockResolvedValue(undefined);
	await runNewSheet();
	expect(showWarningMessage).toHaveBeenCalled();
	expect(fsMock.writeFile).not.toHaveBeenCalled();
});

it('既存かどうかを確かめられなければ書き込まない', async () => {
	fsMock.stat.mockRejectedValue(Object.assign(new Error('denied'), { code: 'NoPermissions' }));
	await expect(runNewSheet()).rejects.toThrow('denied');
	expect(fsMock.writeFile).not.toHaveBeenCalled();
});

it('上書きを選べば書き込む', async () => {
	fsMock.stat.mockResolvedValue({} as never);
	showWarningMessage.mockResolvedValue('Overwrite');
	await runNewSheet();
	expect(fsMock.writeFile).toHaveBeenCalledTimes(1);
});

it.each(['../x', 'a/b', 'a\\b', '..', '.', ' '])('ワークスペースの外へ出る名前や空の名前 %j を断る', async (name) => {
	await runNewSheet();
	const { validateInput } = showInputBox.mock.calls[0]![0]!;
	expect(validateInput?.(name)).toEqual(expect.any(String));
});
