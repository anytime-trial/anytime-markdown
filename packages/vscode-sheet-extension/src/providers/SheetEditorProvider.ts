import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { resolveLocale } from '@anytime-trial/vscode-common';
import type { WorkbookSnapshot } from '@anytime-trial/spreadsheet-core';

import { parseSheetDocument, serializeWorkbook, type SheetParseResult } from '../sheetDocument';
import { LatestEditQueue } from './latestEditQueue';

/** チャート定義の型（spreadsheet-viewer との共有型。ビルド時のみ使用）。 */
interface ChartDefinition {
  readonly id: string;
  readonly kind: string;
  readonly range: unknown;
  readonly options?: unknown;
}

type SheetFormat = 'sheet' | 'csv' | 'tsv';

function formatOf(uri: vscode.Uri): SheetFormat {
	const ext = path.extname(uri.fsPath).toLowerCase();
	if (ext === '.csv') return 'csv';
	if (ext === '.tsv') return 'tsv';
	return 'sheet';
}

function currentLocale(): 'ja' | 'en' {
	return resolveLocale(undefined, vscode.env.language);
}

const MESSAGES = {
	en: {
		'invalid-json': 'This .sheet file is not valid JSON, so it cannot be edited here. Reopen it with the text editor to fix it.',
		'unsupported-structure': 'This .sheet file has an unsupported structure, so it cannot be edited here. Reopen it with the text editor to check it.',
		editFailed: 'The sheet edit could not be written to the document. Edit it again before closing.',
		reloaded: 'The sheet was changed outside this editor and has been reloaded. Your last edit may not have been applied.',
	},
	ja: {
		'invalid-json': 'この .sheet ファイルは JSON として読めないため、ここでは編集できません。テキストエディタで開き直して修正してください。',
		'unsupported-structure': 'この .sheet ファイルは対応していない構造のため、ここでは編集できません。テキストエディタで開き直して確認してください。',
		editFailed: 'シートの編集を文書へ書き込めませんでした。閉じる前に、もう一度編集してください。',
		reloaded: 'シートが外部で変更されたため、読み直しました。直前の編集は反映されていないことがあります。',
	},
} as const;

function invalidMessage(result: Extract<SheetParseResult, { ok: false }>): string {
	return MESSAGES[currentLocale()][result.reason];
}

export class SheetEditorProvider implements vscode.CustomTextEditorProvider {
	public static readonly viewTypeSheet = 'anytimeSheet';
	public static readonly viewTypeCsv = 'anytimeSheet.csv';

	public static register(context: vscode.ExtensionContext): vscode.Disposable[] {
		const provider = new SheetEditorProvider(context);
		return [
			vscode.window.registerCustomEditorProvider(
				SheetEditorProvider.viewTypeSheet,
				provider,
				{ supportsMultipleEditorsPerDocument: false, webviewOptions: { retainContextWhenHidden: true } },
			),
			vscode.window.registerCustomEditorProvider(
				SheetEditorProvider.viewTypeCsv,
				provider,
				{ supportsMultipleEditorsPerDocument: false, webviewOptions: { retainContextWhenHidden: true } },
			),
		];
	}

	private constructor(private readonly context: vscode.ExtensionContext) {}

	public async resolveCustomTextEditor(
		document: vscode.TextDocument,
		webviewPanel: vscode.WebviewPanel,
		_token: vscode.CancellationToken,
	): Promise<void> {
		webviewPanel.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
		};

		const locale = currentLocale();
		const format = formatOf(document.uri);
		webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview, locale);

		/** チャート定義の sidecar ファイルパス（`<docPath>.charts.json`）。 */
		const chartsUri = vscode.Uri.file(document.uri.fsPath + '.charts.json');

		/** sidecar から ChartDefinition[] を読む。ファイルがなければ [] を返す。 */
		const readCharts = async (): Promise<ChartDefinition[]> => {
			try {
				const bytes = await vscode.workspace.fs.readFile(chartsUri);
				const text = Buffer.from(bytes).toString('utf8');
				const parsed = JSON.parse(text) as unknown;
				if (Array.isArray(parsed)) return parsed as ChartDefinition[];
				return [];
			} catch (err: unknown) {
				// ファイル不存在（FileNotFound）は正常なので info ログは不要。それ以外はエラー報告。
				const code = (err as { code?: string })?.code;
				if (code !== 'FileNotFound' && code !== 'ENOENT') {
					console.error(`[SheetEditorProvider] charts sidecar read failed: ${chartsUri.fsPath}`, err);
				}
				return [];
			}
		};

		/** チャート定義を sidecar に書き込む。空配列の場合はファイルを削除する。 */
		const writeCharts = async (charts: ChartDefinition[]): Promise<void> => {
			try {
				if (charts.length === 0) {
					await vscode.workspace.fs.delete(chartsUri, { useTrash: false }).then(
						() => undefined,
						() => undefined, // ファイルが存在しなくてもエラーにしない
					);
				} else {
					const content = Buffer.from(JSON.stringify(charts, null, 2), 'utf8');
					await vscode.workspace.fs.writeFile(chartsUri, content);
				}
			} catch (err: unknown) {
				console.error(`[SheetEditorProvider] charts sidecar write failed: ${chartsUri.fsPath}`, err);
			}
		};

		/** 今の本文を画面へ渡せたか。渡せていない画面からの編集は、読めなかった内容を消すので受けない。 */
		let editable = false;
		/** 画面へ渡した本文の世代。古い本文から作られた編集が遅れて届いても、受けないために使う。 */
		let revision = 0;

		const sendSnapshot = async () => {
			// 今の画面は古いので、渡し終えるまで編集を受けない
			editable = false;
			revision += 1;
			const current = revision;
			const charts = await readCharts();
			// 待つ間に次の読み直しが始まっていれば、そちらに任せる
			if (current !== revision) return;
			if (format !== 'sheet') {
				editable = true;
				webviewPanel.webview.postMessage({ type: 'init', revision, format, text: document.getText(), charts });
				return;
			}
			const result = parseSheetDocument(document.getText());
			editable = result.ok;
			if (result.ok) {
				webviewPanel.webview.postMessage({ type: 'init', revision, format, workbook: result.workbook, charts });
			} else {
				webviewPanel.webview.postMessage({ type: 'invalid', message: invalidMessage(result) });
			}
		};

		const sendTheme = () => {
			const kind = vscode.window.activeColorTheme.kind;
			const isDark = kind === vscode.ColorThemeKind.Dark || kind === vscode.ColorThemeKind.HighContrast;
			webviewPanel.webview.postMessage({ type: 'theme', kind: isDark ? 'dark' : 'light' });
		};

		const sendLocale = () => {
			webviewPanel.webview.postMessage({ type: 'locale', locale: currentLocale() });
		};

		const edits = new LatestEditQueue(
			async (text) => {
				const edit = new vscode.WorkspaceEdit();
				edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), text);
				// applyEdit は拒否されても例外を投げず false を返す
				if (!(await vscode.workspace.applyEdit(edit))) {
					throw new Error(`applyEdit was rejected: ${document.uri.fsPath}`);
				}
			},
			(error) => {
				console.error(`[SheetEditorProvider] edit failed: ${document.uri.fsPath}`, error);
				// 外部の変更で拒否されたときは読み直すので、再編集を促さない
				if (!editable) return;
				vscode.window.showErrorMessage(MESSAGES[currentLocale()].editFailed);
			},
		);

		webviewPanel.webview.onDidReceiveMessage(async (message) => {
			switch (message.type) {
				case 'ready':
					sendLocale();
					await sendSnapshot();
					sendTheme();
					break;
				case 'edit': {
					if (message.revision !== revision) {
						vscode.window.showWarningMessage(MESSAGES[currentLocale()].reloaded);
						break;
					}
					if (!editable) break;
					const text = format === 'sheet'
						? serializeWorkbook(message.workbook as WorkbookSnapshot)
						: message.text as string;
					await edits.push(text);
					break;
				}
				case 'chartsChange': {
					const charts = Array.isArray(message.charts) ? (message.charts as ChartDefinition[]) : [];
					await writeCharts(charts);
					break;
				}
			}
		});

		const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument((e) => {
			if (e.document.uri.toString() === document.uri.toString() && e.contentChanges.length > 0 && !edits.isOwnChange(document.getText())) {
				if (edits.isBusy) {
					// 待っている編集は古い表から作られている。適用すると外部の変更が消える
					edits.discardPending();
					vscode.window.showWarningMessage(MESSAGES[currentLocale()].reloaded);
				}
				void sendSnapshot();
			}
		});

		const themeSubscription = vscode.window.onDidChangeActiveColorTheme(() => sendTheme());

		webviewPanel.onDidDispose(() => {
			changeDocumentSubscription.dispose();
			themeSubscription.dispose();
		});
	}

	private getHtmlForWebview(webview: vscode.Webview, locale: 'ja' | 'en'): string {
		const scriptUri = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js'),
		);
		const nonce = randomBytes(16).toString('hex');

		return `<!DOCTYPE html>
<html lang="${locale}">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline';">
	<title>Sheet Editor</title>
	<style>
		html, body, #root {
			margin: 0;
			padding: 0;
			width: 100%;
			height: 100vh;
			overflow: hidden;
			background: var(--vscode-editor-background);
			color: var(--vscode-editor-foreground);
			font-family: var(--vscode-font-family);
		}
	</style>
</head>
<body>
	<div id="root"></div>
	<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
	}
}
