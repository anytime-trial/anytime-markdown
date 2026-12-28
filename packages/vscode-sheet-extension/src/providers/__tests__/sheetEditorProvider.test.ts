import * as vscode from 'vscode';

import { SheetEditorProvider } from '../SheetEditorProvider';

const applyEdit = jest.mocked(vscode.workspace.applyEdit);
const VALID = JSON.stringify({
	version: 2, activeSheet: 0,
	sheets: [{ name: 'A', cells: [['x']], alignments: [[null]], range: { rows: 1, cols: 1 } }],
});

/** 適用すると本文が変わり、変更イベントが飛ぶ文書でカスタムエディタを開く。 */
async function open(initial: string, path = '/ws/a.sheet') {
	const posted: Record<string, unknown>[] = [];
	const state = { text: initial };
	let revision: unknown;
	let receive: (message: unknown) => Promise<void> = async () => undefined;
	const document_ = {
		uri: vscode.Uri.file(path),
		get lineCount() { return state.text.split('\n').length; },
		getText: () => state.text,
	};
	const panel = {
		webview: {
			options: {}, html: '', asWebviewUri: (value: unknown) => value,
			postMessage: (message: Record<string, unknown>) => {
				posted.push(message);
				// webview と同じく、受け取った本文の世代を編集に添える
				if (message.type === 'init') revision = message.revision;
			},
			onDidReceiveMessage: (handler: typeof receive) => { receive = handler; },
		},
		onDidDispose: () => undefined,
	};
	SheetEditorProvider.register({ extensionUri: vscode.Uri.file('/ext') } as never);
	const provider = jest.mocked(vscode.window.registerCustomEditorProvider).mock.calls[0]![1] as
		vscode.CustomTextEditorProvider;
	await provider.resolveCustomTextEditor(document_ as never, panel as never, {} as never);
	const changed = jest.mocked(vscode.workspace.onDidChangeTextDocument).mock.calls[0]![0] as (e: unknown) => void;
	const change = (text: string): void => {
		state.text = text;
		changed({ document: document_, contentChanges: [{}] });
	};
	await receive({ type: 'ready' });
	return { posted, state, change, send: (message: Record<string, unknown>) => receive({ revision, ...message }) };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const textOf = (call: unknown[]) => (call[0] as { edits: { text: string }[] }).edits[0]!.text;
const workbook = (value: string) => ({
	activeSheet: 0, sheets: [{ name: 'A', cells: [[value]], alignments: [[null]], range: { rows: 1, cols: 1 } }],
});

beforeEach(() => {
	jest.clearAllMocks();
	applyEdit.mockReset().mockResolvedValue(true);
	jest.mocked(vscode.workspace.fs.readFile).mockRejectedValue(Object.assign(new Error('none'), { code: 'FileNotFound' }));
	jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

it.each([
	['壊れた JSON', '<<<<<<< HEAD\n{}'],
	['未対応の構造', '{"version":9,"sheets":[]}'],
])('%s は理由を示し、画面から編集が届いても文書を置き換えない', async (_name, text) => {
	const opened = await open(text);
	expect(opened.posted).toContainEqual({ type: 'invalid', message: expect.any(String) });
	expect(opened.posted.some((m) => m.type === 'init')).toBe(false);
	await opened.send({ type: 'edit', workbook: workbook('1') });
	expect(applyEdit).not.toHaveBeenCalled();
});

it('旧形式は内容を保って表示する', async () => {
	const opened = await open(JSON.stringify({ cells: [['old']], alignments: [[null]], range: { rows: 1, cols: 1 } }));
	expect(opened.posted.find((m) => m.type === 'init')).toMatchObject({ workbook: { sheets: [{ cells: [['old']] }] } });
});

it('読めない本文が直ったら編集を受ける', async () => {
	const opened = await open('{');
	opened.change(VALID);
	await flush();
	expect(opened.posted.at(-1)).toMatchObject({ type: 'init' });
	await opened.send({ type: 'edit', workbook: workbook('1') });
	expect(applyEdit).toHaveBeenCalledTimes(1);
});

it('続けて編集しても適用は 1 件ずつで、自分の編集を外部変更として送り返さない', async () => {
	const opened = await open(VALID);
	opened.posted.length = 0;
	const finish: (() => void)[] = [];
	applyEdit.mockImplementation((edit) => new Promise((resolve) => {
		finish.push(() => { opened.change(textOf([edit])); resolve(true); });
	}));

	const sends = ['1', '2', '3'].map((v) => opened.send({ type: 'edit', workbook: workbook(v) }));
	await flush();
	expect(applyEdit).toHaveBeenCalledTimes(1);
	finish[0]!();
	await flush();
	// 適用中に届いた 2 件は、最新の 1 件にまとまる
	expect(applyEdit).toHaveBeenCalledTimes(2);
	finish[1]!();
	await Promise.all(sends);
	await flush();

	expect(JSON.parse(opened.state.text)).toMatchObject(workbook('3'));
	expect(opened.posted).toEqual([]);
});

it.each([
	['拒否', () => applyEdit.mockResolvedValueOnce(false)],
	['例外', () => applyEdit.mockRejectedValueOnce(new Error('boom'))],
])('適用の%sを利用者へ伝え、その後の外部変更は反映する', async (_name, arrange) => {
	const opened = await open(VALID);
	arrange();
	await opened.send({ type: 'edit', workbook: workbook('1') });
	expect(vscode.window.showErrorMessage).toHaveBeenCalled();
	opened.posted.length = 0;
	opened.change(VALID);
	await flush();
	expect(opened.posted).toContainEqual(expect.objectContaining({ type: 'init' }));
});

it('CSV は本文をそのまま渡し、編集を書き込む', async () => {
	const opened = await open('a,b', '/ws/a.csv');
	expect(opened.posted).toContainEqual(expect.objectContaining({ type: 'init', format: 'csv', text: 'a,b' }));
	await opened.send({ type: 'edit', text: 'a,c' });
	expect(textOf(applyEdit.mock.calls[0]!)).toBe('a,c');
});

it.each([true, false])('適用中に外部で変更されたら、待っている編集を捨てて読み直す（適用の結果 %s）', async (applied) => {
	const opened = await open(VALID);
	opened.posted.length = 0;
	const external = VALID.replace('"x"', '"外部"');
	let finish: (value: boolean) => void = () => undefined;
	applyEdit.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));

	const sends = ['1', '2'].map((v) => opened.send({ type: 'edit', workbook: workbook(v) }));
	await flush();
	opened.change(external);
	finish(applied);
	await Promise.all(sends);
	await flush();

	expect(applyEdit).toHaveBeenCalledTimes(1);
	expect(opened.state.text).toBe(external);
	expect(opened.posted.at(-1)).toMatchObject({ type: 'init', workbook: { sheets: [{ cells: [['外部']] }] } });
	expect(vscode.window.showWarningMessage).toHaveBeenCalledTimes(1);
});

it('外部変更の読み込みが終わるまで、古い画面からの編集を受けない', async () => {
	const opened = await open(VALID);
	let finishRead: () => void = () => undefined;
	jest.mocked(vscode.workspace.fs.readFile).mockImplementationOnce(() => new Promise((_resolve, reject) => {
		finishRead = () => reject(Object.assign(new Error('none'), { code: 'FileNotFound' }));
	}));
	opened.change('{');
	await opened.send({ type: 'edit', workbook: workbook('1') });
	expect(applyEdit).not.toHaveBeenCalled();
	finishRead();
	await flush();
	expect(opened.posted.at(-1)).toMatchObject({ type: 'invalid' });
});

it('CRLF の文書でも、自分の編集を外部変更と取り違えない', async () => {
	const opened = await open(VALID);
	opened.posted.length = 0;
	applyEdit.mockImplementationOnce(async (edit) => {
		opened.change(textOf([edit]).replace(/\n/g, '\r\n'));
		return true;
	});
	await opened.send({ type: 'edit', workbook: workbook('1') });
	await flush();
	expect(opened.posted).toEqual([]);
});

it('読み直した後に、古い画面の編集が遅れて届いても受けない', async () => {
	const opened = await open(VALID);
	const stale = opened.posted.find((m) => m.type === 'init')!.revision;
	const external = VALID.replace('"x"', '"外部"');
	opened.change(external);
	await flush();
	await opened.send({ type: 'edit', revision: stale, workbook: workbook('古い') });
	expect(applyEdit).not.toHaveBeenCalled();
	expect(vscode.window.showWarningMessage).toHaveBeenCalledTimes(1);

	await opened.send({ type: 'edit', workbook: workbook('新しい') });
	expect(applyEdit).toHaveBeenCalledTimes(1);
});
