import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ChangesProvider, ChangesFileItem } from '../providers/ChangesProvider';
import { resolveGitRootArg } from '../providers/changes/types';
import { TimelineProvider, TimelineItem } from '@anytime-markdown/vscode-common';
import { isMarkdownFile } from '../utils/markdownPath';
import { gitExec, GitExecError } from '../utils/gitExec';
import { GitLogger } from '../utils/GitLogger';

/** git の元コンテンツを提供する TextDocumentContentProvider */
export class GitOriginalContentProvider implements vscode.TextDocumentContentProvider {
	private contentMap = new Map<string, string>();

	setContent(uriString: string, content: string): void {
		this.contentMap.set(uriString, content);
	}

	provideTextDocumentContent(uri: vscode.Uri): string {
		return this.contentMap.get(uri.toString()) ?? '';
	}
}

/** Anytime Markdown の比較モードでファイルを開く（利用可能な場合） */
async function openWithMarkdownCompare(uri: vscode.Uri, originalContent: string): Promise<boolean> {
	const commands = await vscode.commands.getCommands(true);
	if (commands.includes('anytime-markdown.openCompareMode')) {
		await vscode.commands.executeCommand('anytime-markdown.openCompareMode', uri, originalContent);
		return true;
	}
	return false;
}

/** 作業ツリーのファイルがインデックスと同じ内容か。判定できないときは同じとして扱い、作業ツリーを表示する */
async function worktreeMatchesIndex(gitRoot: string, filePath: string): Promise<boolean> {
	try {
		// ファイル名の `:` や `[` を pathspec の記法として解釈させない
		await gitExec(['--literal-pathspecs', 'diff', '--quiet', '--', filePath], { cwd: gitRoot });
		return true;
	} catch (err) {
		if (err instanceof GitExecError && err.exitCode === 1) return false;
		GitLogger.warn(`Failed to compare the working tree with the index: ${filePath}`);
		return true;
	}
}

/** インデックスにある内容を返す。未マージのファイルはインデックスに確定した内容（stage 0）が無いので null を返す */
async function readIndexContent(gitRoot: string, filePath: string): Promise<string | null> {
	try {
		return (await gitExec(['show', `:${filePath}`], { cwd: gitRoot })).stdout;
	} catch {
		return null;
	}
}

/** エディタに未保存の編集があるか。保存前の編集はディスクに無いので、git の比較では見つからない */
function hasUnsavedEdits(uri: vscode.Uri): boolean {
	return vscode.workspace.textDocuments.some(doc => doc.isDirty && doc.uri.fsPath === uri.fsPath);
}

/** vscode.diff を使用して差分を表示する */
async function openWithVsCodeDiff(
	gitContentProvider: GitOriginalContentProvider,
	filePath: string,
	currentUri: vscode.Uri,
	originalContent: string,
	diffLabel: string,
): Promise<void> {
	const originalUri = vscode.Uri.parse(`anytime-history-original:${encodeURIComponent(filePath)}?ts=${Date.now()}`);
	gitContentProvider.setContent(originalUri.toString(), originalContent);
	await vscode.commands.executeCommand('vscode.diff', originalUri, currentUri, diffLabel);
}

export interface ChangesCommandsDeps {
	changesProvider: ChangesProvider;
	timelineProvider: TimelineProvider;
	gitContentProvider: GitOriginalContentProvider;
}

export function registerChangesCommands(
	context: vscode.ExtensionContext,
	deps: ChangesCommandsDeps,
): void {
	const { changesProvider, timelineProvider, gitContentProvider } = deps;

	const changesRefresh = vscode.commands.registerCommand(
		'anytime-history.changesRefresh', () => changesProvider.refresh()
	);
	const stageFile = vscode.commands.registerCommand(
		'anytime-history.stageFile', (item?: unknown) => {
			if (item instanceof ChangesFileItem) return changesProvider.stageFile(item);
		}
	);
	const unstageFile = vscode.commands.registerCommand(
		'anytime-history.unstageFile', (item?: unknown) => {
			if (item instanceof ChangesFileItem) return changesProvider.unstageFile(item);
		}
	);
	// インラインボタンはツリー要素を渡すので、gitRoot は resolveGitRootArg で取り出す
	const stageAll = vscode.commands.registerCommand(
		'anytime-history.stageAll', (arg?: unknown) => changesProvider.stageAll(resolveGitRootArg(arg))
	);
	const unstageAll = vscode.commands.registerCommand(
		'anytime-history.unstageAll', (arg?: unknown) => changesProvider.unstageAll(resolveGitRootArg(arg))
	);
	const discardAll = vscode.commands.registerCommand(
		'anytime-history.discardAll', (arg?: unknown) => changesProvider.discardAll(resolveGitRootArg(arg))
	);
	const discardChanges = vscode.commands.registerCommand(
		'anytime-history.discardChanges', (item?: unknown) => {
			if (item instanceof ChangesFileItem) return changesProvider.discardChanges(item);
		}
	);

	// 変更: シングルクリックでプレビュー、ダブルクリックで固定タブ
	let lastChangesClickUri: string | null = null;
	let lastChangesClickTime = 0;
	const changesOpenFile = vscode.commands.registerCommand(
		'anytime-history.changesOpenFile',
		async (
			gitRoot: string, filePath: string, group: 'staged' | 'changes', currentUri: vscode.Uri,
			isMd: boolean, diffLabel: string, renamedFrom?: string, deleted = false,
		) => {
			if (!gitRoot || !filePath || !group || !currentUri || isMd === undefined || diffLabel === undefined) return;
			const now = Date.now();
			const uriStr = currentUri.toString();
			const _isDoubleClick = lastChangesClickUri === uriStr && (now - lastChangesClickTime) < 500;
			lastChangesClickUri = uriStr;
			lastChangesClickTime = now;

			// git コマンドで変更前コンテンツを取得
			let originalContent: string;
			try {
				const r = group === 'staged'
					// ステージ済みリネームの比較元は、HEAD にある元のパスから読む
					? await gitExec(['show', `HEAD:${renamedFrom ?? filePath}`], { cwd: gitRoot })
					: await gitExec(['show', `:${filePath}`], { cwd: gitRoot });
				originalContent = r.stdout;
			} catch {
				originalContent = '';
			}

			const virtualUri = (side: string) =>
				vscode.Uri.parse(`anytime-history-original:${encodeURIComponent(filePath)}?side=${side}&ts=${Date.now()}`);
			const existsInWorktree = fs.existsSync(currentUri.fsPath);
			// ステージ済みの差分は HEAD とインデックスの差である。ステージ後に編集・削除した作業ツリーを
			// 右側に出すと、ステージしていない変更が混ざるので、そのときはインデックスの内容を出す
			const worktreeIsStaged = group !== 'staged' || deleted || (
				existsInWorktree && !hasUnsavedEdits(currentUri) && await worktreeMatchesIndex(gitRoot, filePath)
			);
			const indexContent = worktreeIsStaged ? null : await readIndexContent(gitRoot, filePath);
			if (deleted || (!existsInWorktree && indexContent === null)) {
				await openWithVsCodeDiff(gitContentProvider, filePath, virtualUri('deleted'), originalContent, diffLabel);
			} else if (indexContent !== null) {
				const indexUri = virtualUri('index');
				gitContentProvider.setContent(indexUri.toString(), indexContent);
				await openWithVsCodeDiff(gitContentProvider, filePath, indexUri, originalContent, diffLabel);
			} else if (isMd && isMarkdownFile(currentUri.fsPath)) {
				const opened = await openWithMarkdownCompare(currentUri, originalContent);
				if (!opened) {
					await openWithVsCodeDiff(gitContentProvider, filePath, currentUri, originalContent, diffLabel);
				}
			} else {
				await openWithVsCodeDiff(gitContentProvider, filePath, currentUri, originalContent, diffLabel);
			}

			// git history を更新
			timelineProvider.refreshWithGitRoot(currentUri.fsPath, gitRoot);
		}
	);

	const commitChanges = vscode.commands.registerCommand(
		'anytime-history.commitChanges', () => changesProvider.commit()
	);
	const syncChanges = vscode.commands.registerCommand(
		'anytime-history.syncChanges', (gitRoot?: string) => changesProvider.sync(gitRoot)
	);
	const pushChanges = vscode.commands.registerCommand(
		'anytime-history.pushChanges', () => changesProvider.push()
	);

	// Timeline: コミットとの比較
	const compareWithCommit = vscode.commands.registerCommand(
		'anytime-history.compareWithCommit',
		async (item?: TimelineItem) => {
			if (!(item instanceof TimelineItem)) return;
			const content = await timelineProvider.getCommitContent(item);
			if (content == null) {
				vscode.window.showWarningMessage('Could not load file content for this commit.');
				return;
			}

			if (isMarkdownFile(item.fileUri.fsPath)) {
				const opened = await openWithMarkdownCompare(item.fileUri, content);
				if (!opened) {
					const shortHash = item.commit.hash.substring(0, 7);
					const label = `${path.basename(item.fileUri.fsPath)} (${shortHash} vs Working)`;
					await openWithVsCodeDiff(gitContentProvider, item.fileUri.fsPath, item.fileUri, content, label);
				}
			} else {
				const shortHash = item.commit.hash.substring(0, 7);
				const label = `${path.basename(item.fileUri.fsPath)} (${shortHash} vs Working)`;
				await openWithVsCodeDiff(gitContentProvider, item.fileUri.fsPath, item.fileUri, content, label);
			}
		}
	);

	context.subscriptions.push(
		changesRefresh, stageFile, unstageFile, stageAll, unstageAll,
		discardAll, discardChanges, changesOpenFile,
		commitChanges, syncChanges, pushChanges,
		compareWithCommit,
	);
}
