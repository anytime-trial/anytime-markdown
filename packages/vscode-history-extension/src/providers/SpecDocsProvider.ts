import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs';

import { GitLogger } from '../utils/GitLogger';
import {
	SpecDocsRootItem, SpecDocsItem, SpecDocsDragAndDrop,
	isMarkdownFile, findGitDir, readGitBranch,
} from './specdocs/types';
import type { SpecDocsNode } from './specdocs/types';
import * as FileOps from './specdocs/SpecDocsFileOps';
import type { Clipboard, SpecDocsFileOpsHost } from './specdocs/SpecDocsFileOps';
import * as GitOps from './specdocs/SpecDocsGitOps';
import type { SpecDocsGitOpsHost } from './specdocs/SpecDocsGitOps';

export { SpecDocsRootItem, SpecDocsItem, SpecDocsDragAndDrop } from './specdocs/types';
export type { SpecDocsNode } from './specdocs/types';

// globalState キー（移行元。新規保存には使わない）
const STORAGE_KEY = 'anytimeHistory.specDocsRoot';
const STORAGE_KEY_MULTI = 'anytimeHistory.specDocsRoots';
const MD_ONLY_KEY = 'anytimeHistory.mdOnly';
const STORAGE_FILENAME = 'anytime-history.json';
const REFRESH_DEBOUNCE_MS = 300;

export class SpecDocsProvider implements vscode.TreeDataProvider<SpecDocsNode>, SpecDocsFileOpsHost, SpecDocsGitOpsHost {
	private readonly _onDidChangeTreeData = new vscode.EventEmitter<SpecDocsNode | undefined>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

	private rootPaths: string[] = [];
	private _mdOnly: boolean;
	private clipboard: Clipboard | null = null;
	private watchers: Map<string, vscode.FileSystemWatcher> = new Map();
	private refreshTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * 「配下に表示できる Markdown があるか」の判定結果。フォルダごとに、次のツリー更新まで覚える。
	 * 覚えないと、フォルダを開くたびに配下全体を読み直す。
	 */
	private readonly markdownDirs = new Map<string, Promise<boolean>>();

	readonly context: vscode.ExtensionContext;

	constructor(ctx: vscode.ExtensionContext) {
		this.context = ctx;
		const fromFile = this.loadFromFile();
		if (fromFile) {
			this.rootPaths = fromFile.roots;
			this._mdOnly = fromFile.mdOnly;
		} else {
			// globalState からの一回限りのマイグレーション
			const savedMulti = ctx.globalState.get<string[]>(STORAGE_KEY_MULTI);
			if (savedMulti) {
				this.rootPaths = savedMulti.filter(p => fs.existsSync(p));
			} else {
				const savedSingle = ctx.globalState.get<string>(STORAGE_KEY);
				if (savedSingle && fs.existsSync(savedSingle)) {
					this.rootPaths = [savedSingle];
				}
			}
			this._mdOnly = ctx.globalState.get<boolean>(MD_ONLY_KEY, true);
			// ここではファイルへ写さない。起動しただけで、絶対パス入りの未追跡ファイルがワークスペースにできるため。
			// ファイルは利用者がルートや「Markdown のみ」を変えたときに作り、それまでは毎回 globalState を読む
		}
		for (const rootPath of this.rootPaths) {
			this.setupWatcher(rootPath);
		}
		this.initAsync();
	}

	private setupWatcher(rootPath: string): void {
		if (this.watchers.has(rootPath)) return;
		const pattern = new vscode.RelativePattern(rootPath, '**/*');
		const watcher = vscode.workspace.createFileSystemWatcher(pattern);
		const debouncedRefresh = () => {
			if (this.refreshTimer) clearTimeout(this.refreshTimer);
			this.refreshTimer = setTimeout(() => this.fireTreeRefresh(), REFRESH_DEBOUNCE_MS);
		};
		watcher.onDidCreate(debouncedRefresh);
		watcher.onDidDelete(debouncedRefresh);
		this.watchers.set(rootPath, watcher);
	}

	private disposeWatcher(rootPath: string): void {
		const watcher = this.watchers.get(rootPath);
		if (watcher) {
			watcher.dispose();
			this.watchers.delete(rootPath);
		}
	}

	dispose(): void {
		for (const watcher of this.watchers.values()) {
			watcher.dispose();
		}
		this.watchers.clear();
		this.markdownDirs.clear();
		if (this.refreshTimer) { clearTimeout(this.refreshTimer); }
	}

	/** ツリー全体を更新する。判定結果は必ず一緒に捨てる（発火だけすると、古い判定でフォルダが出たり消えたりする） */
	private fireTreeRefresh(): void {
		this.markdownDirs.clear();
		this._onDidChangeTreeData.fire(undefined);
	}

	/** コンストラクタから呼び出す非同期初期化（Thenable を返す操作を分離） */
	private initAsync(): void {
		if (this.rootPaths.length > 0) {
			void vscode.commands.executeCommand('setContext', 'anytimeHistory.specDocsHasRoot', true);
		}
		void vscode.commands.executeCommand('setContext', 'anytimeHistory.mdOnly', this._mdOnly);
	}

	get mdOnly(): boolean { return this._mdOnly; }
	get roots(): string[] { return [...this.rootPaths]; }

	private getStorageFilePath(): string | null {
		const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder) return null;
		return path.join(workspaceFolder.uri.fsPath, '.anytime', STORAGE_FILENAME);
	}

	private loadFromFile(): { roots: string[]; mdOnly: boolean } | null {
		const filePath = this.getStorageFilePath();
		if (!filePath || !fs.existsSync(filePath)) return null;
		try {
			const raw = fs.readFileSync(filePath, 'utf-8');
			const data = JSON.parse(raw) as { specDocsRoots?: unknown; mdOnly?: unknown };
			return {
				roots: Array.isArray(data.specDocsRoots)
					? (data.specDocsRoots as unknown[]).filter((p): p is string => typeof p === 'string' && fs.existsSync(p))
					: [],
				mdOnly: typeof data.mdOnly === 'boolean' ? data.mdOnly : true,
			};
		} catch {
			return null;
		}
	}

	private saveToFile(): void {
		const filePath = this.getStorageFilePath();
		if (!filePath) return;
		try {
			const storageDir = path.dirname(filePath);
			if (!fs.existsSync(storageDir)) { fs.mkdirSync(storageDir, { recursive: true }); }
			const data = {
				specDocsRoots: this.rootPaths.length > 0 ? this.rootPaths : undefined,
				mdOnly: this._mdOnly,
			};
			fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
		} catch (err) {
			GitLogger.error(`[${new Date().toISOString()}] anytime-history.json の保存に失敗: ${String(err)}`);
		}
	}

	private saveRootPaths(): void {
		this.saveToFile();
		vscode.commands.executeCommand('setContext', 'anytimeHistory.specDocsHasRoot', this.rootPaths.length > 0);
	}

	/** 指定ルートパスのリポジトリ名とブランチ名を返す */
	getRepoInfo(rootPath?: string): { repoName: string; branchName: string } | null {
		const target = rootPath ?? this.rootPaths[0];
		if (!target) { return null; }
		const gitPath = findGitDir(target);
		if (!gitPath) {
			return { repoName: path.basename(target), branchName: '' };
		}
		const repoName = path.basename(path.dirname(gitPath));
		const branchName = readGitBranch(gitPath);
		return { repoName, branchName };
	}

	/** ファイルパスが属するルートを返す */
	findRootForPath(filePath: string): string | null {
		// 最も長いマッチを返す（ネストしたルート対応）
		let best: string | null = null;
		for (const root of this.rootPaths) {
			const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
			if ((filePath === root || filePath.startsWith(normalizedRoot)) && (!best || root.length > best.length)) {
				best = root;
			}
		}
		return best;
	}

	getTreeItem(element: SpecDocsNode): vscode.TreeItem {
		return element;
	}

	private getRootLabel(rootPath: string): string {
		const info = this.getRepoInfo(rootPath);
		if (!info) return path.basename(rootPath);
		return info.branchName ? `${info.repoName} / ${info.branchName}` : info.repoName;
	}

	async getChildren(element?: SpecDocsNode): Promise<SpecDocsNode[]> {
		if (!element) {
			return this.rootPaths.map(rootPath => new SpecDocsRootItem(rootPath, this.getRootLabel(rootPath)));
		}
		if (element instanceof SpecDocsRootItem) {
			return this.getFileChildren(element.rootPath);
		}
		return this.getFileChildren(element.resourceUri.fsPath);
	}

	private isVisibleDir(entry: fs.Dirent): boolean {
		return entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules';
	}

	private isVisibleFile(entry: fs.Dirent): boolean {
		if (!entry.isFile() || entry.name.startsWith('.')) return false;
		return !this._mdOnly || isMarkdownFile(entry.name);
	}

	/**
	 * フォルダの中身を読む。読めないフォルダは空として扱う（1 つ読めないだけで、ツリー全体を空にしない）。
	 * 同期の読み取りにしない: 大きなリポジトリの再帰走査で拡張ホストが止まる。
	 */
	private async readEntries(dirPath: string): Promise<fs.Dirent[]> {
		try {
			return await fs.promises.readdir(dirPath, { withFileTypes: true });
		} catch (err) {
			// 削除直後の再描画では、消えたフォルダを読みに来る。正常系なので記録しない
			const missing = err instanceof Error && 'code' in err && err.code === 'ENOENT';
			if (!missing) { GitLogger.error(`Failed to read directory: ${dirPath}`, err); }
			return [];
		}
	}

	private async getFileChildren(dirPath: string): Promise<SpecDocsItem[]> {
		const entries = await this.readEntries(dirPath);
		const dirs = await this.getDirItems(entries, dirPath);
		const files = this.getFileItems(entries, dirPath);
		return [...dirs, ...files];
	}

	private async getDirItems(entries: fs.Dirent[], dirPath: string): Promise<SpecDocsItem[]> {
		const dirPaths = entries.filter(entry => this.isVisibleDir(entry)).map(entry => path.join(dirPath, entry.name));
		const shown = this._mdOnly
			? await Promise.all(dirPaths.map(fullPath => this.containsMarkdown(fullPath)))
			: dirPaths.map(() => true);
		return dirPaths
			.filter((_, i) => shown[i])
			.map(fullPath => new SpecDocsItem(
				path.basename(fullPath), vscode.Uri.file(fullPath), true, vscode.TreeItemCollapsibleState.Collapsed,
			));
	}

	private getFileItems(entries: fs.Dirent[], dirPath: string): SpecDocsItem[] {
		const items: SpecDocsItem[] = [];
		for (const entry of entries) {
			if (!this.isVisibleFile(entry)) continue;
			items.push(new SpecDocsItem(
				entry.name, vscode.Uri.file(path.join(dirPath, entry.name)), false, vscode.TreeItemCollapsibleState.None,
			));
		}
		return items;
	}

	/** 配下に、一覧へ出せる Markdown があるか。結果は次のツリー更新まで覚える */
	private containsMarkdown(dirPath: string): Promise<boolean> {
		let found = this.markdownDirs.get(dirPath);
		if (!found) {
			found = this.scanForMarkdown(dirPath);
			this.markdownDirs.set(dirPath, found);
		}
		return found;
	}

	private async scanForMarkdown(dirPath: string): Promise<boolean> {
		const entries = await this.readEntries(dirPath);
		// 一覧と同じ規則で数える。隠しファイルを数えると、開いても空のフォルダが出る
		if (entries.some(entry => entry.isFile() && !entry.name.startsWith('.') && isMarkdownFile(entry.name))) {
			return true;
		}
		// 下位は 1 つずつ見て、見つけた時点で打ち切る。並べて走らせると、不要な配下まで読み切る
		for (const entry of entries) {
			if (this.isVisibleDir(entry) && await this.containsMarkdown(path.join(dirPath, entry.name))) {
				return true;
			}
		}
		return false;
	}

	// --- Folder management ---

	async openFolder(): Promise<void> {
		const uris = await vscode.window.showOpenDialog({
			canSelectFolders: true,
			canSelectFiles: false,
			canSelectMany: false,
			openLabel: 'Select Folder',
		});
		if (uris && uris.length > 0) {
			this.addRoot(uris[0].fsPath);
		}
	}

	closeFolder(): void {
		this.rootPaths = [];
		this.saveRootPaths();
		this.fireTreeRefresh();
	}

	/** ルートを足し、設定ファイルへ保存する（利用者の操作用） */
	addRoot(dirPath: string): void {
		if (!this.appendRoot(dirPath)) return;
		this.saveRootPaths();
		this.fireTreeRefresh();
	}

	/**
	 * ワークスペースのフォルダを、保存せずにルートへ足す（起動時の自動登録用）。
	 * 保存しない: 起動のたびにワークスペースから求め直せるので、書くと起動しただけで設定ファイルができる。
	 */
	addWorkspaceRoot(dirPath: string): void {
		if (!this.appendRoot(dirPath)) return;
		void vscode.commands.executeCommand('setContext', 'anytimeHistory.specDocsHasRoot', true);
		this.fireTreeRefresh();
	}

	/** 未登録のルートを一覧へ足す。足したら true */
	private appendRoot(dirPath: string): boolean {
		if (this.rootPaths.includes(dirPath)) return false;
		this.rootPaths.push(dirPath);
		this.setupWatcher(dirPath);
		return true;
	}

	removeRoot(rootPath: string): void {
		const idx = this.rootPaths.indexOf(rootPath);
		if (idx === -1) return;
		this.rootPaths.splice(idx, 1);
		this.disposeWatcher(rootPath);
		this.saveRootPaths();
		this.fireTreeRefresh();
	}

	refresh(): void {
		this.fireTreeRefresh();
	}

	fireTreeDataChange(): void {
		this.fireTreeRefresh();
	}

	// --- File Operations (delegated) ---

	async createFile(item?: SpecDocsNode): Promise<void> { return FileOps.createFile(this, item); }
	async deleteItem(item: SpecDocsItem): Promise<void> { return FileOps.deleteItem(this, item); }
	async renameItem(item: SpecDocsItem): Promise<void> { return FileOps.renameItem(this, item); }
	async createFolder(item?: SpecDocsNode): Promise<void> { return FileOps.createFolder(this, item); }
	async importFiles(item?: SpecDocsNode): Promise<void> { return FileOps.importFiles(this, item); }

	toggleMdOnly(): void {
		this._mdOnly = !this._mdOnly;
		this.saveToFile();
		vscode.commands.executeCommand('setContext', 'anytimeHistory.mdOnly', this._mdOnly);
		this.fireTreeRefresh();
	}

	cut(item: SpecDocsItem): void {
		this.clipboard = FileOps.cut(item);
	}

	copy(item: SpecDocsItem): void {
		this.clipboard = FileOps.copy(item);
	}

	async paste(item?: SpecDocsNode): Promise<void> {
		this.clipboard = await FileOps.paste(this, this.clipboard, item);
	}

	// --- Git Operations (delegated) ---

	async cloneRepository(): Promise<void> { return GitOps.cloneRepository(this); }
	async switchBranch(rootPath?: string): Promise<void> { return GitOps.switchBranch(this, rootPath); }
}
