import * as vscode from 'vscode';
import { TimelineProvider } from '@anytime-markdown/vscode-common';
import { GraphProvider } from './providers/GraphProvider';
import { ChangesProvider } from './providers/ChangesProvider';
import { SpecDocsProvider, SpecDocsDragAndDrop } from './providers/SpecDocsProvider';
import { registerSpecDocsCommands } from './commands/specDocsCommands';
import { registerChangesCommands, GitOriginalContentProvider } from './commands/changesCommands';
import { GitLogger } from './utils/GitLogger';
import { gitExec } from './utils/gitExec';
import { shouldFollowActiveEditor } from './utils/timelineFollow';

export async function activate(context: vscode.ExtensionContext) {
	// Git 元コンテンツプロバイダー（diff 表示用）
	const gitContentProvider = new GitOriginalContentProvider();
	context.subscriptions.push(
		vscode.workspace.registerTextDocumentContentProvider('anytime-history-original', gitContentProvider),
	);

	const changesProvider = new ChangesProvider();
	const changesTreeView = vscode.window.createTreeView('anytimeHistory.changes', {
		treeDataProvider: changesProvider,
	});

	// 変更ファイル数をサイドバーバッジに表示
	const updateChangesBadge = async () => {
		const count = await changesProvider.getChangesCount();
		changesTreeView.badge = count > 0
			? { value: count, tooltip: `${count} changes` }
			: undefined;
	};
	changesProvider.onDidChangeTreeData(() => { void updateChangesBadge(); });
	setTimeout(() => {
		void updateChangesBadge();
	}, 2000);

	const timelineProvider = new TimelineProvider(
		'anytime-history.compareWithCommit',
		async (args, cwd) => (await gitExec(args, { cwd })).stdout,
		(msg, err) => GitLogger.error(msg, err),
	);
	const timelineTreeView = vscode.window.createTreeView('anytimeHistory.timeline', {
		treeDataProvider: timelineProvider,
	});

	const graphProvider = new GraphProvider(context);
	const graphTreeView = vscode.window.createTreeView('anytimeHistory.graph', {
		treeDataProvider: graphProvider,
	});

	// アクティブテキストエディタ変更時にタイムラインを更新
	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor((editor) => {
			const uri = editor?.document.uri ?? null;
			if (shouldFollowActiveEditor({
				isExternalMode: timelineProvider.isExternalMode,
				currentFsPath: timelineProvider.currentFileUri?.fsPath ?? null,
			}, uri)) {
				timelineProvider.refresh(uri);
			}
		}),
	);

	// マークダウン管理パネル
	const specDocsProvider = new SpecDocsProvider(context);
	const specDocsDragAndDrop = new SpecDocsDragAndDrop(specDocsProvider);
	const specDocsTreeView = vscode.window.createTreeView('anytimeHistory.specDocs', {
		treeDataProvider: specDocsProvider,
		dragAndDropController: specDocsDragAndDrop,
	});

	// アクティブルート追跡
	let activeRoot: string | null = specDocsProvider.roots[0] ?? null;

	const setActiveRoot = (rootPath: string | null) => {
		activeRoot = rootPath;
		changesProvider.setPrimaryRoot(rootPath);
		void graphProvider.setTargetRoot(rootPath);
	};

	let previousRoots: string[] = [];
	specDocsProvider.onDidChangeTreeData(() => {
		const roots = specDocsProvider.roots;
		// ルート一覧が変わった場合のみ changesProvider を更新
		if (JSON.stringify(roots) !== JSON.stringify(previousRoots)) {
			previousRoots = roots;
			void changesProvider.setTargetRoots(roots);
		}
		if (roots.length === 0) {
			setActiveRoot(null);
		} else if (activeRoot && !roots.includes(activeRoot)) {
			setActiveRoot(roots[0]);
		} else if (!activeRoot) {
			setActiveRoot(roots[0]);
		}
	});

	// 初回: git 初期化を待ってからターゲットを設定
	setTimeout(() => {
		void changesProvider.setTargetRoots(specDocsProvider.roots);
		previousRoots = specDocsProvider.roots;
		setActiveRoot(activeRoot);
	}, 2000);

	// --- コマンド登録 ---
	registerSpecDocsCommands(context, {
		specDocsProvider,
		changesProvider,
		timelineProvider,
		setActiveRoot,
		getSelectedNode: () => specDocsTreeView.selection[0],
	});

	changesProvider.setMdOnlyGetter(() => specDocsProvider.mdOnly);

	const graphRefresh = vscode.commands.registerCommand(
		'anytime-history.graphRefresh', () => graphProvider.refresh()
	);

	registerChangesCommands(context, {
		changesProvider,
		timelineProvider,
		gitContentProvider,
	});

	// Git リポジトリが開かれている場合、自動的にフォルダを開く
	if (vscode.workspace.workspaceFolders?.length) {
		const autoOpenGitRoots = async () => {
			try {
				const folders = vscode.workspace.workspaceFolders;
				if (!folders) return;
				for (const folder of folders) {
					try {
						await gitExec(['rev-parse', '--git-dir'], { cwd: folder.uri.fsPath });
						specDocsProvider.addWorkspaceRoot(folder.uri.fsPath);
					} catch {
						// git リポジトリでないフォルダはスキップ — 正常系
					}
				}
			} catch (err) {
				GitLogger.error('Failed to auto-open git roots', err);
			}
		};
		setTimeout(autoOpenGitRoots, 1000);
	}

	// ファイル保存時にリフレッシュ
	context.subscriptions.push(
		vscode.workspace.onDidSaveTextDocument(() => changesProvider.refresh()),
		specDocsTreeView,
		{ dispose: () => specDocsProvider.dispose() },
		changesTreeView,
		{ dispose: () => changesProvider.dispose() },
		timelineTreeView,
		graphTreeView, graphRefresh,
	);
}

export function deactivate(): void {
	GitLogger.dispose();
}
