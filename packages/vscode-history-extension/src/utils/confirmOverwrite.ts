import * as vscode from 'vscode';

/** 既存ファイルを上書きしてよいかをモーダルで確認する。同意したときだけ true を返す */
export async function confirmOverwrite(name: string): Promise<boolean> {
	const answer = await vscode.window.showWarningMessage(
		`"${name}" already exists. Overwrite?`,
		{ modal: true },
		'Overwrite',
	);
	return answer === 'Overwrite';
}
