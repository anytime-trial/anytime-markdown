import * as vscode from 'vscode';
import * as path from 'node:path';

import { isMarkdownFile } from '../../utils/markdownPath';

export const enum GitStatus {
	INDEX_MODIFIED = 0,
	INDEX_ADDED = 1,
	INDEX_DELETED = 2,
	INDEX_RENAMED = 3,
	MODIFIED = 5,
	DELETED = 6,
	UNTRACKED = 7,
}

export interface ParsedChange {
	filePath: string;
	absPath: string;
	status: number;
	group: 'staged' | 'changes';
	/** リネーム・コピーの元のパス。filePath は変更後のパスを指す */
	origPath?: string;
	/** 未マージ（コンフリクト中）のとき true */
	unmerged?: boolean;
}

/**
 * ツリーに表示する変更だけを返す。
 * 表示と一括操作（すべてステージ・解除・破棄）が同じ集合を見るよう、絞り込みはここに集約する。
 */
export function filterVisibleChanges(changes: readonly ParsedChange[], mdOnly: boolean): ParsedChange[] {
	return mdOnly ? changes.filter(c => isMarkdownFile(c.filePath)) : [...changes];
}

/**
 * ステージ済みリネームの元のパスを返す。
 * origPath はコピーでも入るが、コピー元は別の変更として残るので、リネームのときだけ返す。
 */
export function renamedFrom(change: ParsedChange): string | undefined {
	return change.group === 'staged' && change.status === GitStatus.INDEX_RENAMED ? change.origPath : undefined;
}

/** ステージの解除に渡すパス。リネームは、元のパス（削除側）も解除しないとステージに残る */
export function unstagePaths(change: { filePath: string; renamedFrom?: string }): string[] {
	return change.renamedFrom === undefined ? [change.filePath] : [change.filePath, change.renamedFrom];
}

/**
 * コマンド引数から gitRoot を取り出す。
 * view/item/context のインラインボタンはツリー要素を、TreeItem.command の arguments は文字列を渡す。
 */
export function resolveGitRootArg(arg: unknown): string | undefined {
	if (typeof arg === 'string') { return arg || undefined; }
	if (typeof arg !== 'object' || arg === null || !('gitRoot' in arg)) { return undefined; }
	const { gitRoot } = arg;
	return typeof gitRoot === 'string' && gitRoot ? gitRoot : undefined;
}

export type ChangesTreeItem = ChangesRepoItem | ChangesGroupItem | ChangesFileItem | ChangesSyncItem;

export class ChangesRepoItem extends vscode.TreeItem {
	constructor(
		public readonly gitRoot: string,
		repoName: string,
		branchName: string,
	) {
		const label = branchName ? `${repoName} / ${branchName}` : repoName;
		super(label, vscode.TreeItemCollapsibleState.Expanded);
		this.contextValue = 'changesRepo';
		this.iconPath = new vscode.ThemeIcon('repo');
	}
}

export class ChangesSyncItem extends vscode.TreeItem {
	constructor(ahead: number, behind: number, public readonly gitRoot?: string) {
		const parts: string[] = [];
		if (ahead > 0) { parts.push(`${ahead}↑`); }
		if (behind > 0) { parts.push(`${behind}↓`); }
		super(`Sync Changes (${parts.join(' ')})`, vscode.TreeItemCollapsibleState.None);
		this.iconPath = new vscode.ThemeIcon('sync');
		this.contextValue = 'changesSync';
		this.command = {
			command: 'anytime-history.syncChanges',
			title: 'Sync Changes',
			arguments: [gitRoot],
		};
	}
}

export class ChangesGroupItem extends vscode.TreeItem {
	constructor(
		public readonly group: 'staged' | 'changes',
		count: number,
		public readonly gitRoot: string,
	) {
		const label = group === 'staged' ? 'Staged Changes' : 'Changes';
		super(label, vscode.TreeItemCollapsibleState.Expanded);
		this.description = `${count}`;
		this.contextValue = group === 'staged' ? 'changesGroupStaged' : 'changesGroupChanges';
		this.iconPath = new vscode.ThemeIcon(group === 'staged' ? 'check' : 'edit');
	}
}

export class ChangesFileItem extends vscode.TreeItem {
	public readonly filePath: string;
	public readonly absPath: string;
	public readonly group: 'staged' | 'changes';
	public readonly gitRoot: string;
	public readonly unmerged: boolean;
	/** git status が未追跡と報告したファイルか */
	public readonly untracked: boolean;
	/** ステージ済みリネームの元のパス。リネーム以外では undefined */
	public readonly renamedFrom: string | undefined;

	constructor(
		change: ParsedChange,
		gitRoot: string,
	) {
		const fileName = path.basename(change.filePath);
		super(fileName, vscode.TreeItemCollapsibleState.None);

		this.filePath = change.filePath;
		this.absPath = change.absPath;
		this.group = change.group;
		this.gitRoot = gitRoot;
		this.unmerged = change.unmerged === true;
		this.untracked = change.group === 'changes' && change.status === GitStatus.UNTRACKED;
		this.renamedFrom = renamedFrom(change);

		const dir = path.dirname(change.filePath);
		const statusLabel = getStatusLabel(change.status, change.group);

		this.description = dir === '.' ? statusLabel : `${dir}  ${statusLabel}`;
		this.tooltip = change.filePath;
		this.resourceUri = vscode.Uri.file(change.absPath);
		this.contextValue = change.group === 'staged' ? 'changesFileStaged' : 'changesFileUnstaged';
		this.iconPath = new vscode.ThemeIcon(
			getStatusIcon(change.status, change.group),
			getStatusColor(change.status, change.group),
		);

		const isMd = isMarkdownFile(fileName);
		// 未マージ（UD・DU）は片側の削除を表すだけで、作業ツリーには競合中の内容が残る
		const deleted = !this.unmerged && (change.group === 'staged'
			? change.status === GitStatus.INDEX_DELETED
			: change.status === GitStatus.DELETED);
		this.command = {
			command: 'anytime-history.changesOpenFile',
			title: 'Open Changes',
			arguments: [
				gitRoot, change.filePath, change.group, this.resourceUri, isMd,
				`${fileName} (${statusLabel})`, this.renamedFrom, deleted,
			],
		};
	}
}

export function getStatusLabel(status: number, group: 'staged' | 'changes'): string {
	if (group === 'staged') {
		switch (status) {
			case GitStatus.INDEX_MODIFIED: return 'M';
			case GitStatus.INDEX_ADDED: return 'A';
			case GitStatus.INDEX_DELETED: return 'D';
			case GitStatus.INDEX_RENAMED: return 'R';
			default: return 'M';
		}
	}
	switch (status) {
		case GitStatus.MODIFIED: return 'M';
		case GitStatus.DELETED: return 'D';
		case GitStatus.UNTRACKED: return 'U';
		default: return 'M';
	}
}

export function getStatusIcon(status: number, group: 'staged' | 'changes'): string {
	if (group === 'changes' && status === GitStatus.UNTRACKED) { return 'diff-added'; }
	if (group === 'changes' && status === GitStatus.DELETED) { return 'diff-removed'; }
	if (group === 'staged' && status === GitStatus.INDEX_ADDED) { return 'diff-added'; }
	if (group === 'staged' && status === GitStatus.INDEX_DELETED) { return 'diff-removed'; }
	return 'diff-modified';
}

export function getStatusColor(status: number, group: 'staged' | 'changes'): vscode.ThemeColor | undefined {
	if (group === 'changes' && status === GitStatus.UNTRACKED) {
		return new vscode.ThemeColor('gitDecoration.untrackedResourceForeground');
	}
	if (group === 'changes' && status === GitStatus.DELETED) {
		return new vscode.ThemeColor('gitDecoration.deletedResourceForeground');
	}
	if (group === 'staged' && status === GitStatus.INDEX_ADDED) {
		return new vscode.ThemeColor('gitDecoration.addedResourceForeground');
	}
	if (group === 'staged' && status === GitStatus.INDEX_DELETED) {
		return new vscode.ThemeColor('gitDecoration.deletedResourceForeground');
	}
	return new vscode.ThemeColor('gitDecoration.modifiedResourceForeground');
}

export function parseStatusCode(code: string, group: 'staged' | 'changes'): number {
	if (group === 'staged') {
		switch (code) {
			case 'M': return GitStatus.INDEX_MODIFIED;
			case 'A': return GitStatus.INDEX_ADDED;
			case 'D': return GitStatus.INDEX_DELETED;
			case 'R': return GitStatus.INDEX_RENAMED;
			default: return GitStatus.INDEX_MODIFIED;
		}
	}
	switch (code) {
		case 'M': return GitStatus.MODIFIED;
		case 'D': return GitStatus.DELETED;
		case '?': return GitStatus.UNTRACKED;
		default: return GitStatus.MODIFIED;
	}
}
