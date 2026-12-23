import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as vscode from 'vscode';

import { createFile, renameItem } from '../SpecDocsFileOps';
import type { SpecDocsFileOpsHost } from '../SpecDocsFileOps';
import { SpecDocsDragAndDrop, SpecDocsItem } from '../types';

const INTERNAL_MIME = 'application/vnd.code.tree.anytimehistory.specdocs';

describe('SpecDocs のファイル操作は既存ファイルを無確認で上書きしない', () => {
	let dir: string;
	let host: SpecDocsFileOpsHost & { refresh: jest.Mock };
	const showInputBox = vscode.window.showInputBox as unknown as jest.Mock;
	const showWarningMessage = vscode.window.showWarningMessage as unknown as jest.Mock;
	const showErrorMessage = vscode.window.showErrorMessage as unknown as jest.Mock;

	const p = (...rel: string[]): string => path.join(dir, ...rel);
	const fileItem = (abs: string): SpecDocsItem =>
		({ resourceUri: vscode.Uri.file(abs), isDirectory: false, label: path.basename(abs) }) as unknown as SpecDocsItem;

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-fileops-'));
		fs.writeFileSync(p('README.md'), 'keep me');
		fs.writeFileSync(p('other.md'), 'other');
		fs.mkdirSync(p('sub'));
		fs.writeFileSync(p('sub', 'README.md'), 'from sub');
		host = {
			roots: [dir],
			mdOnly: false,
			context: {} as vscode.ExtensionContext,
			refresh: jest.fn(),
			fireTreeDataChange: jest.fn(),
		};
		showInputBox.mockReset();
		showWarningMessage.mockReset();
		showErrorMessage.mockReset();
	});

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	describe('createFile', () => {
		it('既存ファイルと同じ名前では作成せず、中身を残してエラーを出す', async () => {
			showInputBox.mockResolvedValue('README.md');

			await createFile(host);

			expect(fs.readFileSync(p('README.md'), 'utf-8')).toBe('keep me');
			expect(showErrorMessage).toHaveBeenCalledTimes(1);
			expect(showErrorMessage.mock.calls[0][0]).toContain('README.md');
		});

		it('新しい名前なら空のファイルを作る', async () => {
			showInputBox.mockResolvedValue('new.md');

			await createFile(host);

			expect(fs.readFileSync(p('new.md'), 'utf-8')).toBe('');
			expect(host.refresh).toHaveBeenCalled();
		});
	});

	describe('renameItem', () => {
		it('同名の既存ファイルがあれば確認し、断られたら両方を残す', async () => {
			showInputBox.mockResolvedValue('README.md');
			showWarningMessage.mockResolvedValue(undefined);

			await renameItem(host, fileItem(p('other.md')));

			expect(showWarningMessage).toHaveBeenCalledTimes(1);
			expect(fs.readFileSync(p('README.md'), 'utf-8')).toBe('keep me');
			expect(fs.readFileSync(p('other.md'), 'utf-8')).toBe('other');
		});

		it('上書きに同意したら置き換える', async () => {
			showInputBox.mockResolvedValue('README.md');
			showWarningMessage.mockResolvedValue('Overwrite');

			await renameItem(host, fileItem(p('other.md')));

			expect(fs.readFileSync(p('README.md'), 'utf-8')).toBe('other');
			expect(fs.existsSync(p('other.md'))).toBe(false);
		});

		it('衝突が無ければ確認せずにリネームする', async () => {
			showInputBox.mockResolvedValue('renamed.md');

			await renameItem(host, fileItem(p('other.md')));

			expect(showWarningMessage).not.toHaveBeenCalled();
			expect(fs.readFileSync(p('renamed.md'), 'utf-8')).toBe('other');
		});

		it('大文字小文字だけが違う別のファイルがあれば、確認する', async () => {
			fs.writeFileSync(p('OTHER.md'), 'another');
			// 大文字小文字を区別しないファイルシステムでは 2 つが共存できないので、前提が成り立つときだけ確かめる
			if (fs.readFileSync(p('other.md'), 'utf-8') !== 'other') return;
			showInputBox.mockResolvedValue('OTHER.md');
			showWarningMessage.mockResolvedValue(undefined);

			await renameItem(host, fileItem(p('other.md')));

			expect(showWarningMessage).toHaveBeenCalledTimes(1);
			expect(fs.readFileSync(p('OTHER.md'), 'utf-8')).toBe('another');
			expect(fs.readFileSync(p('other.md'), 'utf-8')).toBe('other');
		});

		it('変更先が変更元を指す symlink でも、確認する', async () => {
			fs.symlinkSync(p('other.md'), p('link.md'));
			showInputBox.mockResolvedValue('link.md');
			showWarningMessage.mockResolvedValue(undefined);

			await renameItem(host, fileItem(p('other.md')));

			expect(showWarningMessage).toHaveBeenCalledTimes(1);
			expect(fs.lstatSync(p('link.md')).isSymbolicLink()).toBe(true);
		});

		it('大文字小文字だけを変えるリネームは確認しない', async () => {
			showInputBox.mockResolvedValue('OTHER.md');

			await renameItem(host, fileItem(p('other.md')));

			expect(showWarningMessage).not.toHaveBeenCalled();
			expect(fs.readFileSync(p('OTHER.md'), 'utf-8')).toBe('other');
		});
	});

	describe('内部ドラッグ移動', () => {
		const drop = async (srcAbs: string): Promise<void> => {
			const controller = new SpecDocsDragAndDrop({ roots: [dir], refresh: jest.fn() });
			const dataTransfer = {
				get: (mime: string) => (mime === INTERNAL_MIME ? { value: [srcAbs] } : undefined),
			} as unknown as vscode.DataTransfer;
			await controller.handleDrop(undefined, dataTransfer);
		};

		it('移動先に同名ファイルがあれば確認し、断られたら両方を残す', async () => {
			showWarningMessage.mockResolvedValue(undefined);

			await drop(p('sub', 'README.md'));

			expect(showWarningMessage).toHaveBeenCalledTimes(1);
			expect(fs.readFileSync(p('README.md'), 'utf-8')).toBe('keep me');
			expect(fs.readFileSync(p('sub', 'README.md'), 'utf-8')).toBe('from sub');
		});

		it('上書きに同意したら移動する', async () => {
			showWarningMessage.mockResolvedValue('Overwrite');

			await drop(p('sub', 'README.md'));

			expect(fs.readFileSync(p('README.md'), 'utf-8')).toBe('from sub');
			expect(fs.existsSync(p('sub', 'README.md'))).toBe(false);
		});
	});
});
