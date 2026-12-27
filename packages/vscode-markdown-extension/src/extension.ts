import * as vscode from 'vscode';
import * as path from 'node:path';
import { MarkdownEditorProvider } from './providers/MarkdownEditorProvider';
import { LinkValidationProvider } from './providers/LinkValidationProvider';
import { TimelineProvider, TimelineItem } from '@anytime-trial/vscode-common';
import { EditStatusWatcher } from './claude/EditStatusWatcher';
import { WorkerStatusSource } from './claude/WorkerStatusSource';
import { McpMarkdownServerProvider } from './providers/McpMarkdownServerProvider';
import { registerMcpRegistrationCommand } from './commands/mcpRegistrationCommand';
import { MarkdownLogger } from './utils/MarkdownLogger';
import { runGit } from './utils/gitRunner';
import { DocIndexRunner } from './docCore/DocIndexRunner';
import { DocIndexScheduler } from './docCore/docIndexScheduler';
import { registerWorkspaceIntegration } from './claude/workspaceIntegration';
import { registerSelectPlantUmlJarCommand } from './plantuml/plantUmlHost';
import { hostLocale } from './utils/hostLocale';
import { hostText } from './utils/hostText';
import { registerSetAsDefaultEditorCommand } from './commands/defaultEditorCommand';

export function activate(context: vscode.ExtensionContext) {
	// 拡張全体のログ出力先（webview からのエディタエラー転送・Timeline 等で共有）
	const timelineOutput = vscode.window.createOutputChannel('Anytime Markdown');
	context.subscriptions.push(timelineOutput);
	MarkdownLogger.init(timelineOutput);

	// 同梱した mcp-markdown サーバーを VS Code ネイティブ MCP 探索へ登録し、
	// `.mcp.json` 書き出しコマンドも提供する（trail 拡張と同等の配線）。
	const extensionDistPath = path.join(context.extensionUri.fsPath, 'dist');
	const mcpMarkdownServerProvider = new McpMarkdownServerProvider(extensionDistPath);
	context.subscriptions.push(
		mcpMarkdownServerProvider,
		vscode.lm.registerMcpServerDefinitionProvider(
			'anytime-markdown.mcp',
			mcpMarkdownServerProvider,
		),
	);
	registerMcpRegistrationCommand(context, extensionDistPath);
	// .mcp.json・スキル・点検フックの自動配置（信頼済みワークスペースのみ）
	registerWorkspaceIntegration(context, extensionDistPath);
	context.subscriptions.push(registerSelectPlantUmlJarCommand());

	// docsRoot 配下のフォルダ索引（index.<lang>.md）を、起動時と一定間隔で生成する。docsRoot 未設定なら無効。
	// 未信頼ワークスペースでは起動しない: 悪意ある `.vscode/settings.json` が docsRoot を任意パスへ向けると、
	// フォルダを開いただけでワークスペース外の再帰読取と索引ファイルの書込が成立するため。
	const DOC_INDEX_INTERVAL_MS = 30 * 60 * 1000;
	const readDocsRoot = (): string => (vscode.workspace.getConfiguration('anytimeMarkdown').get<string>('docsRoot') ?? '').trim();
	const docIndexScheduler = new DocIndexScheduler(
		(docsRoot) => new DocIndexRunner(path.join(extensionDistPath, 'doc-index.js'), docsRoot),
		DOC_INDEX_INTERVAL_MS,
	);
	context.subscriptions.push(docIndexScheduler);
	// initialRun: 生成直後に 1 回流すか。コマンドハンドラは自分で runOnce するので false にする
	// （初回実行を流すと running ガードに当たり、ハンドラ側の runOnce が空振りする）。
	const startDocIndex = (initialRun = true): DocIndexRunner | undefined => {
		return docIndexScheduler.update({
			docsRoot: readDocsRoot(),
			trusted: vscode.workspace.isTrusted,
			workspaceRoot: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
		}, initialRun);
	};
	if (vscode.workspace.isTrusted) startDocIndex();
	else if (readDocsRoot() && vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) MarkdownLogger.info('doc-index スキップ: ワークスペース未信頼（信頼付与後に再評価）');
	context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => startDocIndex()));
	context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
		if (event.affectsConfiguration('anytimeMarkdown.docsRoot')) startDocIndex();
	}));

	/** doc 系コマンド共通の前提確認（信頼済みワークスペース + docsRoot 設定済み）。 */
	const ensureDocPreconditions = (): boolean => {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(hostText(hostLocale(), 'docIndexUntrusted'));
			return false;
		}
		if (!readDocsRoot() || !vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) {
			vscode.window.showWarningMessage(hostText(hostLocale(), 'docsRootMissing'));
			return false;
		}
		return true;
	};

	context.subscriptions.push(
		vscode.commands.registerCommand('anytime-markdown.regenerateDocIndexes', async () => {
			if (!ensureDocPreconditions()) { return; }
			const result = await startDocIndex(false)?.runOnce();
			if (!result) {
				vscode.window.showWarningMessage(hostText(hostLocale(), 'docIndexFailed'));
				return;
			}
			vscode.window.showInformationMessage(
				hostText(hostLocale(), 'docIndexDone', result.docIndexes.written, result.docIndexes.unchanged, result.docIndexes.skipped),
			);
		}),
	);

	context.subscriptions.push(
		MarkdownEditorProvider.register(context, (line) => timelineOutput.appendLine(line)),
		// リンク検証（壊れたリンクの波線警告）
		new LinkValidationProvider(),
	);
	const timelineProvider = new TimelineProvider(
		'anytime-markdown.compareWithCommit',
		runGit,
		(msg, err) => {
			const ts = new Date().toISOString();
			const errStr = err instanceof Error
				? `${err.message}\n${err.stack ?? ''}`
				: String(err);
			timelineOutput.appendLine(`[${ts}] [ERROR] ${msg}: ${errStr}`);
		},
	);
	const timelineTreeView = vscode.window.createTreeView('anytimeMarkdown.timeline', {
		treeDataProvider: timelineProvider,
	});

	const updateTimelineForUri = (uri: vscode.Uri | null) => {
		timelineProvider.refresh(uri);
	};

	const isMarkdownPath = (uri: vscode.Uri): boolean => {
		const lower = uri.path.toLowerCase();
		return lower.endsWith('.md') || lower.endsWith('.markdown');
	};

	// 通常テキストエディタ経由の markdown
	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor((editor) => {
			if (editor && editor.document.languageId === 'markdown') {
				updateTimelineForUri(editor.document.uri);
			} else if (editor) {
				updateTimelineForUri(null);
			}
			// editor が undefined のときはカスタムエディタ側の polling に任せる
		}),
	);

	// 初期表示: 現在アクティブなテキストエディタが markdown なら反映
	const initialEditor = vscode.window.activeTextEditor;
	if (initialEditor && initialEditor.document.languageId === 'markdown') {
		updateTimelineForUri(initialEditor.document.uri);
	}

	// コンテキストの初期値を設定（editor/title メニュー表示に必要）
	vscode.commands.executeCommand('setContext', 'anytimeMarkdown.autoReload', true);
	vscode.commands.executeCommand('setContext', 'anytimeMarkdown.editorMode', 'wysiwyg');

	// ステータスバーアイテム（右側、テキストエディタと同等の位置）
	const cursorStatusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
	const charCountItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
	const lineCountItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 98);
	const lineEndingItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 97);
	const encodingItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 96);
	const statusBarItems = [cursorStatusItem, charCountItem, lineCountItem, lineEndingItem, encodingItem];

	const updateStatusBar = (status: { line: number; col: number; charCount: number; lineCount: number; lineEnding: string; encoding: string }) => {
		const locale = hostLocale();
		cursorStatusItem.text = hostText(locale, 'cursorPosition', status.line, status.col);
		charCountItem.text = hostText(locale, 'charCount', status.charCount.toLocaleString(locale));
		lineCountItem.text = hostText(locale, 'lineCount', status.lineCount.toLocaleString(locale));
		lineEndingItem.text = status.lineEnding;
		encodingItem.text = status.encoding;
		statusBarItems.forEach(item => item.show());
	};

	const hideStatusBar = () => {
		statusBarItems.forEach(item => item.hide());
	};

	// Webview からの変更通知を反映
	const provider = MarkdownEditorProvider.getInstance();
	if (provider) {
		provider.onStatusChanged = (status) => {
			updateStatusBar(status);
		};
	}

	// カスタムエディタのアクティブ変更を監視
	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor(() => {
			// テキストエディタがアクティブになった場合、Anytime のステータスバーを非表示
			if (vscode.window.activeTextEditor) {
				hideStatusBar();
			}
		}),
	);

	// activeDocumentUri の変更を検出するためのポーリング
	let lastActiveUri: string | null = null;
	const intervalId = setInterval(() => {
		const p = MarkdownEditorProvider.getInstance();
		const currentUri = p?.activeDocumentUri?.toString() ?? null;
		if (currentUri !== lastActiveUri) {
			lastActiveUri = currentUri;
			if (!currentUri) {
				hideStatusBar();
				// カスタムエディタが閉じてテキストエディタも未選択なら Timeline をクリア
				if (!vscode.window.activeTextEditor) {
					updateTimelineForUri(null);
				}
			} else {
				const customUri = p?.activeDocumentUri;
				if (customUri && isMarkdownPath(customUri)) {
					updateTimelineForUri(customUri);
				}
			}
		}
		// コールバックの再設定（Provider 再生成時の対応）
		const currentProvider = MarkdownEditorProvider.getInstance();
		if (currentProvider && !currentProvider.onStatusChanged) {
			currentProvider.onStatusChanged = (status) => {
				updateStatusBar(status);
			};
		}
	}, 500);
	context.subscriptions.push({ dispose: () => clearInterval(intervalId) });

	context.subscriptions.push(registerSetAsDefaultEditorCommand(MarkdownEditorProvider.viewType));

	const openEditorWithFile = vscode.commands.registerCommand(
		'anytime-markdown.openEditorWithFile',
		(uri?: vscode.Uri) => {
			const fileUri = uri ?? vscode.window.activeTextEditor?.document.uri;
			if (fileUri) {
				vscode.commands.executeCommand(
					'vscode.openWith',
					fileUri,
					MarkdownEditorProvider.viewType
				);
			}
		}
	);

	const compareCmd = vscode.commands.registerCommand(
		'anytime-markdown.compareWithMarkdownEditor',
		async (uri?: vscode.Uri) => {
			const fileUri = uri ?? vscode.window.activeTextEditor?.document.uri;
			if (!fileUri) { return; }
			const p = MarkdownEditorProvider.getInstance();
			if (!p) { return; }
			// 文書として開き、VS Code が判定したエンコーディングを保存先と一緒に覚える
			const compareDoc = await vscode.workspace.openTextDocument(fileUri);
			const content = compareDoc.getText();
			// 比較は今表示しているタブで始まる（loadCompareFile はアクティブなパネルへ送る）
			const activeUri = p.activeDocumentUri;
			if (!activeUri) { return; }
			p.compareTargets.for(activeUri.toString()).startWithFile(
				fileUri,
				compareDoc.encoding,
				compareDoc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
			);
			p.postMessageToActivePanel({
				type: 'loadCompareFile',
				content,
			});
		}
	);

	// Anytime Git 拡張機能からの比較モード連携コマンド
	const openCompareMode = vscode.commands.registerCommand(
		'anytime-markdown.openCompareMode',
		async (uri: vscode.Uri, originalContent: string) => {
			const p = MarkdownEditorProvider.getInstance();
			if (p) {
				// 省略の指定は、新しく開くパネルの resolve が取り出す。既に開いているタブでは resolve が
				// 走らず指定が残るので、立てない
				if (!p.hasPanel(uri)) { p.diffDetectionSkips.request(uri.toString()); }
				// コミットの内容は保存先を持たない。前回のファイル比較の保存先を残すと、右側の保存がそれを上書きする
				p.compareTargets.for(uri.toString()).startWithContent(originalContent);
			}
			try {
				await vscode.commands.executeCommand('vscode.openWith', uri, MarkdownEditorProvider.viewType);
			} catch (err) {
				p?.diffDetectionSkips.cancel(uri.toString());
				throw err;
			}
			// 既に開いているタブの場合、初回の setContent で渡されていない → 直接送信
			if (p?.compareTargets.for(uri.toString()).takePendingContent() != null) {
				await p.waitForReady(uri);
				p.postMessageToPanel(uri, { type: 'loadCompareFile', content: originalContent });
			}
		}
	);

	// エディタモード切替（VS Code ツールバー）
	const switchToReview = vscode.commands.registerCommand(
		'anytime-markdown.switchToReview',
		() => { MarkdownEditorProvider.getInstance()?.switchMode('review'); }
	);
	const switchToWysiwyg = vscode.commands.registerCommand(
		'anytime-markdown.switchToWysiwyg',
		() => { MarkdownEditorProvider.getInstance()?.switchMode('wysiwyg'); }
	);
	const switchToSource = vscode.commands.registerCommand(
		'anytime-markdown.switchToSource',
		() => { MarkdownEditorProvider.getInstance()?.switchMode('source'); }
	);

	const compareWithCommit = vscode.commands.registerCommand(
		'anytime-markdown.compareWithCommit',
		async (item: TimelineItem) => {
			const content = await timelineProvider.getCommitContent(item);
			if (content === null) {
				vscode.window.showErrorMessage(hostText(hostLocale(), 'commitLoadFailed'));
				return;
			}
			await vscode.commands.executeCommand(
				'anytime-markdown.openCompareMode',
				item.fileUri,
				content,
			);
		},
	);

	// Claude Code 編集通知: agent-status ワーカーを監視してエディタをロックする。
	// フック登録・ワーカー起動は agent 拡張が一元管理する。markdown 拡張は consumer として
	// ワーカー HTTP を読むだけ（SQLite 非依存）。ワーカー未起動時は editing 表示が出ない（欠落許容）。
	const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	const claudeSubscriptions: vscode.Disposable[] = [];
	if (wsRoot) {
		const logError = (msg: string): void => timelineOutput.appendLine(msg);
		const watcher = new EditStatusWatcher(new WorkerStatusSource(wsRoot, undefined, logError), logError);
		watcher.onStatusChange((editing, filePath) => {
			const p = MarkdownEditorProvider.getInstance();
			if (!p) return;
			p.handleClaudeStatus(editing, filePath);
		});
		claudeSubscriptions.push(watcher);
	}

	context.subscriptions.push(
		...statusBarItems,
		openEditorWithFile, compareCmd, openCompareMode,
		switchToReview, switchToWysiwyg, switchToSource,
		timelineTreeView, compareWithCommit,
		...claudeSubscriptions,
	);
}

export function deactivate() {
  // Intentionally empty – VS Code requires this export but no cleanup is needed.
}
