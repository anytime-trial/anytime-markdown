import * as vscode from 'vscode';
import * as path from 'node:path';

import { GitLogger } from '../utils/GitLogger';
import { gitExec } from '../utils/gitExec';
import {
	ChangesRepoItem, ChangesGroupItem, ChangesFileItem, ChangesSyncItem, filterVisibleChanges,
} from './changes/types';
import type { ChangesTreeItem } from './changes/types';
import { getChangesOrThrow, getSyncInfo, getRepoInfo } from './changes/GitStatusParser';
import * as GitOps from './changes/GitOperations';
import type { GitOperationsHost } from './changes/GitOperations';

export { ChangesRepoItem, ChangesGroupItem, ChangesFileItem, ChangesSyncItem } from './changes/types';
export type { ChangesTreeItem, ParsedChange } from './changes/types';

const REFRESH_DEBOUNCE_MS = 500;

/** 対象を明示しない操作の、対象リポジトリの決まり方 */
type OperationRootChoice =
	| { readonly kind: 'target'; readonly gitRoot: string }
	| { readonly kind: 'cancelled' }
	| { readonly kind: 'none' };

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
	/** 進行中の setTargetRoots。Commit / Push / Sync は、これが済んでから対象を決める */
	private targetRootsSettled: Promise<void> = Promise.resolve();
	/**
	 * 表示用の変更一覧。リポジトリごとに、次の refresh まで共有する。
	 * VS Code はリポジトリノードと各グループの子を別々に取りに来て、バッジも件数を数えるので、
	 * 共有しないと 1 回の更新で status が何度も走る。一括操作（GitOperations）は共有せず、常に最新を読む。
	 */
	private readonly changesByRoot = new Map<string, ReturnType<typeof getChangesOrThrow>>();
	/** refresh の回数。操作が自分で refresh したかを、操作の前後で比べて知る */
	private refreshCount = 0;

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
		// 呼び出し側は結果を待たずに呼ぶ（void）ので、失敗は投げずにここで記録する
		const settled = this.applyTargetRoots(rootPaths).catch((err: unknown) => {
			GitLogger.error('setTargetRoots failed', err);
		});
		this.targetRootsSettled = settled;
		return settled;
	}

	private async applyTargetRoots(rootPaths: string[]): Promise<void> {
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

		// watcher を作れなかったルートは、自動リフレッシュが効かないだけで操作はできる。一覧は必ず最新にする
		// （失敗で旧一覧を残すと、外したリポジトリが Commit / Push の対象に残る）
		const created: vscode.FileSystemWatcher[] = [];
		for (const e of entries) {
			try {
				created.push(this.createRefreshWatcher(e.gitRoot));
			} catch (err) {
				GitLogger.error(`Failed to watch ${e.gitRoot}`, err);
			}
		}
		for (const w of this.watchers) { w.dispose(); }
		this.watchers = created;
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
	 * 取り消しと「リポジトリが無い」は、後で一覧を読み直さずに区別できるよう、戻り値で分ける。
	 */
	private async pickOperationRoot(action: string): Promise<OperationRootChoice> {
		// ルートの解決中は、外したリポジトリが一覧に残っている。済むまで待つ
		await this.waitForTargetRoots();
		const roots = this.gitRootEntries.map(e => e.gitRoot);
		if (roots.length === 0) { return { kind: 'none' }; }
		if (roots.length === 1) { return { kind: 'target', gitRoot: roots[0] }; }
		const ordered = [...roots].sort((x, y) => Number(y === this._primaryGitRoot) - Number(x === this._primaryGitRoot));
		const picked = await vscode.window.showQuickPick(
			ordered.map(gitRoot => ({ label: path.basename(gitRoot), description: gitRoot, gitRoot })),
			{ placeHolder: `Select the repository to ${action}` },
		);
		if (!picked) { return { kind: 'cancelled' }; }
		// 選んでいる間に始まったルートの更新も、済むまで待ってから確かめる
		await this.waitForTargetRoots();
		// 選んでいる間に一覧から外れたリポジトリは対象にしない
		if (!this.gitRootEntries.some(e => e.gitRoot === picked.gitRoot)) {
			vscode.window.showWarningMessage(`The repository is no longer open: ${picked.gitRoot}`);
			return { kind: 'cancelled' };
		}
		return { kind: 'target', gitRoot: picked.gitRoot };
	}

	private async waitForTargetRoots(): Promise<void> {
		let seen: Promise<void>;
		do {
			seen = this.targetRootsSettled;
			await seen;
		} while (seen !== this.targetRootsSettled);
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
		this.refreshCount++;
		this.changesByRoot.clear();
		this._onDidChangeTreeData.fire();
	}

	private getSharedChanges(gitRoot: string): ReturnType<typeof getChangesOrThrow> {
		const shared = this.changesByRoot.get(gitRoot);
		if (shared) { return shared; }
		const changes = getChangesOrThrow(gitRoot).catch((err: unknown) => {
			// 失敗は覚えない。覚えると、一時的な失敗（ロック中など）の空の一覧を次の refresh まで出し続ける
			if (this.changesByRoot.get(gitRoot) === changes) { this.changesByRoot.delete(gitRoot); }
			GitLogger.warn(`getChanges: git status failed in ${gitRoot}: ${err instanceof Error ? err.message : String(err)}`);
			return { staged: [], unstaged: [] };
		});
		this.changesByRoot.set(gitRoot, changes);
		return changes;
	}

	/**
	 * git の操作を実行する。操作が refresh しなかったとき（途中で失敗したときなど）は、共有中の変更一覧を捨てる。
	 * 途中まで進んだ操作は状態を変えているので、残すと古い一覧を出し続ける。
	 * 常に refresh はしない: 成功時は操作が自分で refresh しており、重ねると status が 2 回走る。
	 */
	private async runGitOperation(operation: () => Promise<void>): Promise<void> {
		const before = this.refreshCount;
		try {
			await operation();
		} finally {
			if (this.refreshCount === before) { this.changesByRoot.clear(); }
		}
	}

	/** 変更ファイルの総数を返す（全リポジトリ合計） */
	async getChangesCount(): Promise<number> {
		let count = 0;
		for (const entry of this.gitRootEntries) {
			const { staged, unstaged } = await this.getSharedChanges(entry.gitRoot);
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
			const { staged, unstaged } = await this.getSharedChanges(element.gitRoot);
			const changes = filterVisibleChanges(element.group === 'staged' ? staged : unstaged, this.mdOnly);
			return changes.map(c => new ChangesFileItem(c, element.gitRoot));
		}

		return [];
	}

	private async getGroupItems(gitRoot: string): Promise<ChangesTreeItem[]> {
		const { staged, unstaged } = await this.getSharedChanges(gitRoot);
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

	async stageFile(item: ChangesFileItem): Promise<void> { return this.runGitOperation(() => GitOps.stageFile(this, item)); }
	async unstageFile(item: ChangesFileItem): Promise<void> { return this.runGitOperation(() => GitOps.unstageFile(this, item)); }
	async stageAll(gitRoot?: string): Promise<void> { return this.runGitOperation(() => GitOps.stageAll(this, gitRoot)); }
	async unstageAll(gitRoot?: string): Promise<void> { return this.runGitOperation(() => GitOps.unstageAll(this, gitRoot)); }
	async discardAll(gitRoot?: string): Promise<void> { return this.runGitOperation(() => GitOps.discardAll(this, gitRoot)); }
	async commit(gitRoot?: string): Promise<void> { return this.runOnOperationRoot('commit', gitRoot, GitOps.commit); }
	async push(gitRoot?: string): Promise<void> { return this.runOnOperationRoot('push', gitRoot, GitOps.push); }

	private async runOnOperationRoot(
		action: string,
		gitRoot: string | undefined,
		operation: (host: GitOperationsHost, gitRoot?: string) => Promise<void>,
	): Promise<void> {
		if (gitRoot) { return this.runGitOperation(() => operation(this, gitRoot)); }
		const choice = await this.pickOperationRoot(action);
		// 取り消したときは、primary へ落とさずに何もしない
		if (choice.kind === 'cancelled') { return; }
		// リポジトリが無いときの案内は、各操作に任せる
		return this.runGitOperation(() => operation(this, choice.kind === 'target' ? choice.gitRoot : undefined));
	}
	async sync(gitRoot?: string): Promise<void> { return this.runOnOperationRoot('sync', gitRoot, GitOps.sync); }
	async discardChanges(item: ChangesFileItem): Promise<void> { return this.runGitOperation(() => GitOps.discardChanges(this, item)); }

	dispose(): void {
		// 進行中の setTargetRoots を無効にする。破棄の後に watcher を作らせない
		this.targetRootsGeneration++;
		for (const w of this.watchers) { w.dispose(); }
		this.watchers = [];
		this.changesByRoot.clear();
		if (this.refreshTimer) { clearTimeout(this.refreshTimer); }
	}
}
