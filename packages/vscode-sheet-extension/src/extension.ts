import * as vscode from 'vscode';
import { SheetEditorProvider } from './providers/SheetEditorProvider';
import { createEmptyWorkbook, serializeWorkbook } from './sheetDocument';

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(...SheetEditorProvider.register(context));

	context.subscriptions.push(
		vscode.commands.registerCommand('anytime-sheet.newSheet', async () => {
			const workspaceFolders = vscode.workspace.workspaceFolders;
			if (!workspaceFolders) {
				vscode.window.showErrorMessage('Please open a workspace first.');
				return;
			}

			const input = await vscode.window.showInputBox({
				prompt: 'Sheet file name',
				value: 'untitled',
				// ワークスペース外への書き込みを防ぐ。joinPath は `..` を正規化して外へ出る。
				validateInput: (value) => {
					const trimmed = value.trim();
					if (!trimmed) return 'File name is required.';
					if (/[\\/]/.test(trimmed)) return 'File name must not contain a path separator.';
					if (trimmed.startsWith('..') || trimmed === '.') return 'Invalid file name.';
					return null;
				},
			});
			const name = input?.trim();
			if (!name) return;

			const fileName = name.endsWith('.sheet') ? name : `${name}.sheet`;
			const uri = vscode.Uri.joinPath(workspaceFolders[0].uri, fileName);

			// 既存ファイルを無確認で空のシートに置き換えない
			const existing = await vscode.workspace.fs.stat(uri).then(() => true, (error: unknown) => {
				// 権限などの理由で確かめられないときは中止する。無いものとして書くと上書きになる
				if ((error as { code?: string } | null)?.code === 'FileNotFound') return false;
				throw error;
			});
			if (existing) {
				const overwrite = await vscode.window.showWarningMessage(
					`${fileName} already exists. Overwrite it with an empty sheet?`,
					{ modal: true },
					'Overwrite',
				);
				if (overwrite !== 'Overwrite') return;
			}

			await vscode.workspace.fs.writeFile(uri, Buffer.from(serializeWorkbook(createEmptyWorkbook()), 'utf-8'));
			await vscode.commands.executeCommand('vscode.openWith', uri, 'anytimeSheet');
		}),
	);
}

export function deactivate() {}
