import * as vscode from 'vscode';

import { TrailLogger } from './utils/TrailLogger';

const NO_WORKSPACE_MESSAGE = 'Open a folder to use Anytime Trail.';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** 拡張の package.json が `contributes.commands` で宣言するコマンド ID。 */
export function contributedCommandIds(packageJson: unknown): string[] {
	if (!isRecord(packageJson) || !isRecord(packageJson.contributes)) return [];
	const commands = packageJson.contributes.commands;
	if (!Array.isArray(commands)) return [];
	return commands.flatMap((entry: unknown) =>
		isRecord(entry) && typeof entry.command === 'string' ? [entry.command] : [],
	);
}

/**
 * フォルダを開いていないウィンドウ向けに、まだ登録されていない宣言済みコマンドを案内へ置き換える。
 *
 * activity.db と daemon はワークスペースの下に置くため、フォルダが無いと作れない。カレント
 * ディレクトリで代用すると、無関係な場所に DB ができるか、保護領域の検査で起動が途中で失敗する。
 * フォルダを開くと Extension Host が起動し直されるので、ここで登録した案内が残ることはない。
 *
 * @returns 案内へ置き換えたコマンド ID
 */
export async function registerNoWorkspaceFallback(context: vscode.ExtensionContext): Promise<string[]> {
	const registered = new Set(await vscode.commands.getCommands(true));
	const pending = contributedCommandIds(context.extension.packageJSON).filter((id) => !registered.has(id));
	for (const id of pending) {
		context.subscriptions.push(
			vscode.commands.registerCommand(id, () => {
				void vscode.window.showWarningMessage(NO_WORKSPACE_MESSAGE);
			}),
		);
	}
	TrailLogger.info(
		`No workspace folder is open. Trail database and daemon are not started (${pending.length} command(s) show a notice instead).`,
	);
	return pending;
}
