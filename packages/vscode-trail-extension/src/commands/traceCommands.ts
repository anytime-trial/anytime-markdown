import * as path from 'node:path';
import * as vscode from 'vscode';

import { TrailLogger } from '../utils/TrailLogger';
import { buildTraceInvocation } from './traceInvocation';

/**
 * trace 出力/読み取りディレクトリを解決する。writer (本コマンド) と reader (daemon の
 * TrailDataServer) で同一の値を使うため export する。`TRAIL_HOME` 優先、未設定時は
 * `<wsRoot>/.anytime/trail/trace`。
 */
export function getTraceOutputDir(wsRoot: string): string {
	const trailHome = process.env['TRAIL_HOME'] ?? path.join(wsRoot, '.anytime', 'trail');
	return path.join(trailHome, 'trace');
}

const TASK_NAME = 'Run with Trace';
const TASK_SOURCE = 'Anytime Trace';

/**
 * 実行はタスクに任せる。コマンド行の文字列を組み立ててターミナルへ `sendText` しない:
 * 引数の引用と環境変数の渡し方はシェルごとに違い（POSIX / PowerShell / cmd）、自前で組み立てると
 * スクリプト名やパスがシェルに解釈される。タスクの引用も値の中の引用符は逃がさないので、
 * 渡してよい文字は `buildTraceInvocation` が先に確かめる。作業ディレクトリも実行ごとに指定でき、前回の `cd` が残らない。
 * Dedicated パネルなので、実行のたびにターミナルが増えることもない。
 */
async function runWithTrace(filePath: unknown, target: unknown): Promise<void> {
	const folders = vscode.workspace.workspaceFolders;
	const primary = folders?.[0];
	if (!primary) {
		vscode.window.showWarningMessage('ワークスペースフォルダが見つかりません。');
		return;
	}
	// マルチルートでは、対象ファイルを含むフォルダを実行の基点にする。
	// trace の出力先は daemon が読む場所（先頭フォルダ）に合わせる。
	const owner = typeof filePath === 'string' ? vscode.workspace.getWorkspaceFolder(vscode.Uri.file(filePath)) : undefined;
	const folder = owner ?? primary;

	const result = buildTraceInvocation({
		wsRoot: folder.uri.fsPath,
		traceDir: getTraceOutputDir(primary.uri.fsPath),
		filePath,
		target,
	});
	if (result.kind === 'error') {
		if (result.reason === 'missing-file') {
			vscode.window.showWarningMessage(
				'テストファイルまたは package.json に表示される「Run with Trace」から実行してください。',
			);
		} else if (result.reason === 'unsafe-path') {
			TrailLogger.warn(`[trace] rejected path: ${JSON.stringify(filePath)}`);
			vscode.window.showWarningMessage(
				'パスに引用符（\' "）・改行・${ が含まれるため、トレース付きで実行できません。ファイルまたはフォルダの名前を変えてください。',
			);
		} else {
			TrailLogger.warn(`[trace] rejected script name: ${JSON.stringify(target)}`);
			vscode.window.showWarningMessage('このスクリプト名はトレース付きで実行できません（使える文字は英数字と _ : . -）。');
		}
		return;
	}

	const { cwd, command, args, env } = result.invocation;
	const task = new vscode.Task(
		{ type: 'shell' },
		folder,
		TASK_NAME,
		TASK_SOURCE,
		new vscode.ShellExecution(
			command,
			args.map((value) => ({ value, quoting: vscode.ShellQuoting.Strong })),
			{ cwd, env: { ...env } },
		),
	);
	task.presentationOptions = {
		reveal: vscode.TaskRevealKind.Always,
		panel: vscode.TaskPanelKind.Dedicated,
	};
	try {
		await vscode.tasks.executeTask(task);
	} catch (err) {
		TrailLogger.error(`[trace] failed to start: ${command} ${args.join(' ')} (cwd=${cwd})`, err);
		vscode.window.showErrorMessage('トレース付きの実行を開始できませんでした。Output パネルでログを確認してください。');
	}
}

export function registerTraceCommands(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.commands.registerCommand('anytime-trail.runWithTrace', runWithTrace),
	);
}
