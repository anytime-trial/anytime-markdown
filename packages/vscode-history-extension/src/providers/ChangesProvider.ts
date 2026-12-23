import * as vscode from 'vscode';
import * as path from 'node:path';

import { GitLogger } from '../utils/GitLogger';
import { gitExec } from '../utils/gitExec';
import {
	ChangesRepoItem, ChangesGroupItem, ChangesFileItem, ChangesSyncItem, filterVisibleChanges,
} from './changes/types';
import type { ChangesTreeItem } from './changes/types';
import { getChanges, getSyncInfo, getRepoInfo } from './changes/GitStatusParser';
import * as GitOps from './changes/GitOperations';
import type { GitOperationsHost } from './changes/GitOperations';

export { ChangesRepoItem, ChangesGroupItem, ChangesFileItem, ChangesSyncItem } from './changes/types';
export type { ChangesTreeItem, ParsedChange } from './changes/types';

const REFRESH_DEBOUNCE_MS = 500;

export class ChangesProvider implements vscode.TreeDataProvider<ChangesTreeItem>, GitOperationsHost {
	private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

	private gitRootEntries: { rootPath: string; gitRoot: string }[] = [];
	private watchers: vscode.FileSystemWatcher[] = [];
	private _primaryGitRoot: string | null = null;
	private _mdOnlyGetter: (() => boolean) | null = null;
	private refreshTimer: ReturnType<typeof setTimeout> | null = null;
	/** setTargetRoots の世代。重なった呼び出しのうち、最後に始めたものだけを反映する */
	private targetRootsGeneration = 0;

	get targetGitRoot(): string | null { return this._primaryGitRoot; }
	get primaryGitRoot(): string | null { return this._primaryGitRoot; }

	setMdOnlyGetter(getter: () => boolean): void {
		this._mdOnlyGetter = getter;
	}

	get mdOnly(): boolean {
		return this._mdOnlyGetter ? this._mdOnlyGetter() : false;
	}

	/**
	 * マークダウン管理のルートパス一覧に基づく git リポジトリを設定する。
	 * await をまたぐので、結果はローカルに組み立ててから一度に差し替える。起動時のタイマーとルート変更が
	 * 重なっても、古い呼び出しが新しい一覧を上書きしない。
	 */
	async setTargetRoots(rootPaths: string[]): Promise<void> {
		const generation = ++this.targetRootsGeneration;
		const entries: { rootPath: string; gitRoot: string }[] = [];
		for (const rootPath of rootPaths) {
			try {
				const r = await gitExec(['rev-parse', '--show-toplevel'], { cwd: rootPath });
				const gitRoot = r.stdout.trim();
				// gitRoot の重複排除
				if (!entries.some(e => e.gitRoot === gitRoot)) { entries.push({ rootPath, gitRoot }); }
			} catch (err) {
				GitLogger.warn(`Not a git repo: ${rootPath} (${err instanceof Error ? err.message : String(err)})`);
			}
		}
		if (generation !== this.targetRootsGeneration) { return; }

		for (const w of this.watchers) { w.dispose(); }
		this.watchers = entries.map(e => this.createRefreshWatcher(e.gitRoot));
		this.gitRootEntries = entries;
		// 直前の primary が残っていれば保つ。先頭へ戻すと、操作中のリポジトリと Commit / Push の対象がずれる
		const previous = this._primaryGitRoot;
		this._primaryGitRoot = entries.some(e => e.gitRoot === previous) ? previous : (entries[0]?.gitRoot ?? null);
		this.refresh();
	}

	/** ファイル変更を監視して自動リフレッシュする watcher を作る */
	private createRefreshWatcher(gitRoot: string): vscode.FileSystemWatcher {
		const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(gitRoot, '**/*'));
		const debouncedRefresh = () => {
			if (this.refreshTimer) { clearTimeout(this.refreshTimer); }
			this.refreshTimer = setTimeout(() => this.refresh(), REFRESH_DEBOUNCE_MS);
		};
		watcher.onDidChange(debouncedRefresh);
		watcher.onDidCreate(debouncedRefresh);
		watcher.onDidDelete(debouncedRefresh);
		return watcher;
	}

	/**
	 * 対象を明示しない Commit / Push の対象リポジトリを決める。
	 * リポジトリが複数あるときは選ばせる（primary を黙って使うと、意図しないリポジトリへ push し得る）。
	 * @returns 対象の gitRoot。選択を取り消したら undefined
	 */
	private async pickOperationRoot(action: string): Promise<string | undefined> {
		const roots = this.gitRootEntries.map(e => e.gitRoot);
		if (roots.length <= 1) { return roots[0]; }
		const ordered = [...roots].sort((x, y) => Number(y === this._primaryGitRoot) - Number(x === this._primaryGitRoot));
		const picked = await vscode.window.showQuickPick(
			ordered.map(gitRoot => ({ label: path.basename(gitRoot), description: gitRoot, gitRoot })),
			{ placeHolder: `Select the repository to ${action}` },
		);
		return picked?.gitRoot;
	}

	/** アクティブルート変更時に primary を切り替える */
	setPrimaryRoot(rootPath: string | null): void {
		if (!rootPath) {
			this._primaryGitRoot = this.gitRootEntries[0]?.gitRoot ?? null;
			return;
		}
		const entry = this.gitRootEntries.find(e => e.rootPath === rootPath);
		if (entry) {
			this._primaryGitRoot = entry.gitRoot;
		}
	}

	/** ファイルパスに対応する gitRoot を返す */
	findGitRootForPath(filePath: string): string | null {
		for (const entry of this.gitRootEntries) {
			const normalized = entry.gitRoot.endsWith(path.sep) ? entry.gitRoot : entry.gitRoot + path.sep;
			if (filePath === entry.gitRoot || filePath.startsWith(normalized)) {
				return entry.gitRoot;
			}
		}
		return this._primaryGitRoot;
	}

	refresh(): void {
		this._onDidChangeTreeData.fire();
	}

	/** 変更ファイルの総数を返す（全リポジトリ合計） */
	async getChangesCount(): Promise<number> {
		let count = 0;
		for (const entry of this.gitRootEntries) {
			const { staged, unstaged } = await getChanges(entry.gitRoot);
			count += staged.length + unstaged.length;
		}
		return count;
	}

	getTreeItem(element: ChangesTreeItem): vscode.TreeItem {
		return element;
	}

	async getChildren(element?: ChangesTreeItem): Promise<ChangesTreeItem[]> {
		if (this.gitRootEntries.length === 0) { return []; }

		if (!element) {
			// 常にリポジトリノードを表示
			const items: ChangesRepoItem[] = [];
			for (const entry of this.gitRootEntries) {
				const info = await getRepoInfo(entry.gitRoot);
				items.push(new ChangesRepoItem(entry.gitRoot, info.repoName, info.branchName));
			}
			return items;
		}

		if (element instanceof ChangesRepoItem) {
			return await this.getGroupItems(element.gitRoot);
		}

		if (element instanceof ChangesGroupItem) {
			const { staged, unstaged } = await getChanges(element.gitRoot);
			const changes = filterVisibleChanges(element.group === 'staged' ? staged : unstaged, this.mdOnly);
			return changes.map(c => new ChangesFileItem(c, element.gitRoot));
		}

		return [];
	}

	private async getGroupItems(gitRoot: string): Promise<ChangesTreeItem[]> {
		const { staged, unstaged } = await getChanges(gitRoot);
		const filteredStaged = filterVisibleChanges(staged, this.mdOnly);
		const filteredUnstaged = filterVisibleChanges(unstaged, this.mdOnly);
		const items: ChangesTreeItem[] = [];
		if (filteredStaged.length > 0) {
			items.push(new ChangesGroupItem('staged', filteredStaged.length, gitRoot));
		}
		if (filteredUnstaged.length > 0) {
			items.push(new ChangesGroupItem('changes', filteredUnstaged.length, gitRoot));
		}
		// ローカル変更がない場合、リモートとの差分を表示
		if (items.length === 0) {
			const { ahead, behind } = await getSyncInfo(gitRoot);
			if (ahead > 0 || behind > 0) {
				items.push(new ChangesSyncItem(ahead, behind, gitRoot));
			}
		}
		return items;
	}

	// --- Git Operations (delegated) ---

	async stageFile(item: ChangesFileItem): Promise<void> { return GitOps.stageFile(this, item); }
	async unstageFile(item: ChangesFileItem): Promise<void> { return GitOps.unstageFile(this, item); }
	async stageAll(gitRoot?: string): Promise<void> { return GitOps.stageAll(this, gitRoot); }
	async unstageAll(gitRoot?: string): Promise<void> { return GitOps.unstageAll(this, gitRoot); }
	async discardAll(gitRoot?: string): Promise<void> { return GitOps.discardAll(this, gitRoot); }
	async commit(gitRoot?: string): Promise<void> { return this.runOnOperationRoot('commit', gitRoot, GitOps.commit); }
	async push(gitRoot?: string): Promise<void> { return this.runOnOperationRoot('push', gitRoot, GitOps.push); }

	private async runOnOperationRoot(
		action: string,
		gitRoot: string | undefined,
		operation: (host: GitOperationsHost, gitRoot?: string) => Promise<void>,
	): Promise<void> {
		const target = gitRoot ?? await this.pickOperationRoot(action);
		// 複数リポジトリで選択を取り消したときは、primary へ落とさずに何もしない
		if (!target && this.gitRootEntries.length > 1) { return; }
		return operation(this, target);
	}
	async sync(gitRoot?: string): Promise<void> { return GitOps.sync(this, gitRoot); }
	async discardChanges(item: ChangesFileItem): Promise<void> { return GitOps.discardChanges(this, item); }

	dispose(): void {
		for (const w of this.watchers) { w.dispose(); }
		if (this.refreshTimer) { clearTimeout(this.refreshTimer); }
	}
}
