import * as vscode from 'vscode';
import * as path from 'node:path';
import { SpecDocsProvider, SpecDocsItem, SpecDocsRootItem } from '../providers/SpecDocsProvider';
import { ChangesProvider } from '../providers/ChangesProvider';
import { TimelineProvider } from '@anytime-markdown/vscode-common';
import { isMarkdownFile } from '../utils/markdownPath';

export interface SpecDocsCommandsDeps {
	specDocsProvider: SpecDocsProvider;
	changesProvider: ChangesProvider;
	timelineProvider: TimelineProvider;
	setActiveRoot: (rootPath: string | null) => void;
	getSelectedNode: () => SpecDocsRootItem | SpecDocsItem | undefined;
}

export function registerSpecDocsCommands(
	context: vscode.ExtensionContext,
	deps: SpecDocsCommandsDeps,
): void {
	const { specDocsProvider, changesProvider, timelineProvider, setActiveRoot, getSelectedNode } = deps;
	const getFileItem = (arg: unknown): SpecDocsItem | undefined => {
		const item = arg instanceof SpecDocsItem ? arg : getSelectedNode();
		return item instanceof SpecDocsItem ? item : undefined;
	};

	// ダブルクリック検出用
	let lastSpecClickUri: string | null = null;
	let lastSpecClickTime = 0;

	const specDocsOpenFile = vscode.commands.registerCommand(
		'anytime-history.specDocsOpenFile',
		async (uri: vscode.Uri) => {
			if (!uri) return;
			const now = Date.now();
			const isDoubleClick = lastSpecClickUri === uri.toString() && (now - lastSpecClickTime) < 500;
			lastSpecClickUri = uri.toString();
			lastSpecClickTime = now;

			if (isMarkdownFile(uri.fsPath)) {
				const commands = await vscode.commands.getCommands(true);
				if (commands.includes('anytime-markdown.openEditorWithFile')) {
					await vscode.commands.executeCommand('anytime-markdown.openEditorWithFile', uri);
				} else {
					await vscode.commands.executeCommand('vscode.open', uri, { preview: !isDoubleClick });
				}
			} else {
				await vscode.commands.executeCommand('vscode.open', uri, { preview: !isDoubleClick });
			}

			// ファイルのルートを判定して activeRoot を更新
			const fileRoot = specDocsProvider.findRootForPath(uri.fsPath);
			if (fileRoot) {
				setActiveRoot(fileRoot);
			}

			// git history を更新
			const fileGitRoot = changesProvider.findGitRootForPath(uri.fsPath);
			if (fileGitRoot) {
				timelineProvider.refreshWithGitRoot(uri.fsPath, fileGitRoot);
			}
		}
	);

	const specDocsOpenFolder = vscode.commands.registerCommand(
		'anytime-history.specDocsOpenFolder', () => specDocsProvider.openFolder()
	);
	const specDocsCloneRepo = vscode.commands.registerCommand(
		'anytime-history.specDocsCloneRepo', () => specDocsProvider.cloneRepository()
	);
	const specDocsClose = vscode.commands.registerCommand(
		'anytime-history.specDocsClose', () => specDocsProvider.closeFolder()
	);
	const specDocsRefresh = vscode.commands.registerCommand(
		'anytime-history.specDocsRefresh', () => specDocsProvider.refresh()
	);
	const switchBranch = vscode.commands.registerCommand(
		'anytime-history.switchBranch', (item?: SpecDocsRootItem) => {
			specDocsProvider.switchBranch(item?.rootPath);
		}
	);
	const toggleMdOnly = vscode.commands.registerCommand(
		'anytime-history.toggleMdOnly', () => {
			specDocsProvider.toggleMdOnly();
			changesProvider.refresh();
		}
	);

	// ファイル/フォルダ操作
	const specDocsCreateFile = vscode.commands.registerCommand(
		'anytime-history.specDocsCreateFile', (item?: SpecDocsRootItem | SpecDocsItem) =>
			specDocsProvider.createFile(item ?? getSelectedNode())
	);
	const specDocsCreateFolder = vscode.commands.registerCommand(
		'anytime-history.specDocsCreateFolder', (item?: SpecDocsRootItem | SpecDocsItem) =>
			specDocsProvider.createFolder(item ?? getSelectedNode())
	);
	const specDocsDelete = vscode.commands.registerCommand(
		'anytime-history.specDocsDelete', (arg?: unknown) => {
			const item = getFileItem(arg);
			if (item) return specDocsProvider.deleteItem(item);
		}
	);
	const specDocsRename = vscode.commands.registerCommand(
		'anytime-history.specDocsRename', (arg?: unknown) => {
			const item = getFileItem(arg);
			if (item) return specDocsProvider.renameItem(item);
		}
	);
	const specDocsRemoveRoot = vscode.commands.registerCommand(
		'anytime-history.specDocsRemoveRoot', (arg?: unknown) => {
			const item = arg instanceof SpecDocsRootItem ? arg : getSelectedNode();
			if (item instanceof SpecDocsRootItem) specDocsProvider.removeRoot(item.rootPath);
		}
	);
	const specDocsCopyPath = vscode.commands.registerCommand(
		'anytime-history.specDocsCopyPath', (arg?: unknown) => {
			const item = getFileItem(arg);
			if (item) {
				vscode.env.clipboard.writeText(item.resourceUri.fsPath);
			}
		}
	);
	const specDocsCopyFileName = vscode.commands.registerCommand(
		'anytime-history.specDocsCopyFileName', (arg?: unknown) => {
			const item = getFileItem(arg);
			if (item) {
				vscode.env.clipboard.writeText(path.basename(item.resourceUri.fsPath));
			}
		}
	);
	const specDocsImportFiles = vscode.commands.registerCommand(
		'anytime-history.specDocsImportFiles', (item?: SpecDocsRootItem | SpecDocsItem) =>
			specDocsProvider.importFiles(item ?? getSelectedNode())
	);
	const specDocsCut = vscode.commands.registerCommand(
		'anytime-history.specDocsCut', (arg?: unknown) => {
			const item = getFileItem(arg);
			if (item) return specDocsProvider.cut(item);
		}
	);
	const specDocsCopy = vscode.commands.registerCommand(
		'anytime-history.specDocsCopy', (arg?: unknown) => {
			const item = getFileItem(arg);
			if (item) return specDocsProvider.copy(item);
		}
	);
	const specDocsPaste = vscode.commands.registerCommand(
		'anytime-history.specDocsPaste', (item?: SpecDocsRootItem | SpecDocsItem) =>
			specDocsProvider.paste(item ?? getSelectedNode())
	);

	context.subscriptions.push(
		specDocsOpenFile, specDocsOpenFolder, specDocsCloneRepo, specDocsClose, specDocsRefresh,
		switchBranch, toggleMdOnly,
		specDocsCreateFile, specDocsCreateFolder, specDocsDelete, specDocsRename,
		specDocsRemoveRoot, specDocsCopyPath, specDocsCopyFileName,
		specDocsImportFiles, specDocsCut, specDocsCopy, specDocsPaste,
	);
}
