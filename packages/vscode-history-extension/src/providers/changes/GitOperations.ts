import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs';

import type { ChangesFileItem, ParsedChange } from './types';
import { filterVisibleChanges, GitStatus, renamedFrom, unstagePaths } from './types';
import { getChanges, getChangesOrThrow, getSyncInfo } from './GitStatusParser';
import { gitExec } from '../../utils/gitExec';
import { GitLogger } from '../../utils/GitLogger';

export interface GitOperationsHost {
	readonly primaryGitRoot: string | null;
	/** Markdown だけを表示中か。一括操作の対象を表示中のファイルに揃えるために使う */
	readonly mdOnly: boolean;
	refresh(): void;
}

/** 1 回の git 呼び出しに渡すパス数の上限（コマンドライン長の上限を超えないため） */
const PATHSPEC_CHUNK_SIZE = 200;

/**
 * 明示したパスだけを対象に git を実行する。
 * ファイル名の `[` `*` などを glob として解釈させないため、--literal-pathspecs を付ける。
 */
async function gitExecOnPaths(subcommand: readonly string[], paths: readonly string[], cwd: string): Promise<void> {
	for (let i = 0; i < paths.length; i += PATHSPEC_CHUNK_SIZE) {
		const chunk = paths.slice(i, i + PATHSPEC_CHUNK_SIZE);
		await gitExec(['--literal-pathspecs', ...subcommand, '--', ...chunk], { cwd });
	}
}

/** ツリーに表示中の変更（mdOnly なら Markdown だけ）を返す。取得に失敗したら投げる */
async function getVisibleChanges(
	host: GitOperationsHost,
	gitRoot: string,
): Promise<{ staged: ParsedChange[]; unstaged: ParsedChange[] }> {
	const { staged, unstaged } = await getChangesOrThrow(gitRoot);
	return {
		staged: filterVisibleChanges(staged, host.mdOnly),
		unstaged: filterVisibleChanges(unstaged, host.mdOnly),
	};
}

export async function stageFile(host: GitOperationsHost, item: ChangesFileItem): Promise<void> {
	try {
		await gitExec(['add', '--', item.filePath], { cwd: item.gitRoot });
		host.refresh();
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Stage failed: ${msg}`);
	}
}

export async function unstageFile(host: GitOperationsHost, item: ChangesFileItem): Promise<void> {
	try {
		await gitExecOnPaths(['reset', '-q', 'HEAD'], unstagePaths(item), item.gitRoot);
		host.refresh();
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Unstage failed: ${msg}`);
	}
}

export async function stageAll(host: GitOperationsHost, gitRoot?: string): Promise<void> {
	const target = gitRoot ?? host.primaryGitRoot;
	if (!target) return;
	try {
		if (host.mdOnly) {
			// 表示していないファイルを巻き込まないよう、表示中のパスだけを渡す
			const { unstaged } = await getVisibleChanges(host, target);
			await gitExecOnPaths(['add', '-A'], unstaged.map(c => c.filePath), target);
		} else {
			await gitExec(['add', '-A'], { cwd: target });
		}
		host.refresh();
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Stage all failed: ${msg}`);
	}
}

export async function unstageAll(host: GitOperationsHost, gitRoot?: string): Promise<void> {
	const target = gitRoot ?? host.primaryGitRoot;
	if (!target) return;
	try {
		if (host.mdOnly) {
			const { staged } = await getVisibleChanges(host, target);
			const paths = staged.flatMap(c => unstagePaths({ filePath: c.filePath, renamedFrom: renamedFrom(c) }));
			await gitExecOnPaths(['reset', '-q', 'HEAD'], paths, target);
		} else {
			await gitExec(['reset', 'HEAD'], { cwd: target });
		}
		host.refresh();
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Unstage all failed: ${msg}`);
	}
}

export async function discardAll(host: GitOperationsHost, gitRoot?: string): Promise<void> {
	const target = gitRoot ?? host.primaryGitRoot;
	if (!target) return;
	let visible: ParsedChange[];
	try {
		visible = (await getVisibleChanges(host, target)).unstaged;
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Discard all failed: ${msg}`);
		return;
	}
	if (visible.length === 0) {
		// 0 件で確認を出すと、同意したときに「何も無い」表示のまま全体を破棄し得る
		vscode.window.showInformationMessage('No changes to discard.');
		return;
	}
	const scope = host.mdOnly ? ' (Markdown files only)' : '';
	const answer = await vscode.window.showWarningMessage(
		`Discard all changes in ${visible.length} file(s)${scope}? This cannot be undone.`,
		{ modal: true },
		'Discard All',
	);
	if (answer !== 'Discard All') return;
	try {
		if (host.mdOnly) {
			await discardVisibleChanges(visible, target);
		} else {
			await discardWholeWorkTree(target);
		}
		host.refresh();
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Discard all failed: ${msg}`);
	}
}

/** 表示中の未ステージ変更だけを破棄する（追跡済みはインデックスの内容へ戻し、未追跡は削除する） */
async function discardVisibleChanges(visible: readonly ParsedChange[], gitRoot: string): Promise<void> {
	// 未マージのパスはインデックスから復元できず、同じ呼び出しの他のパスまで失敗させるので除く
	const unmerged = visible.filter(c => c.unmerged);
	const resolvable = visible.filter(c => !c.unmerged);
	const untracked = resolvable.filter(c => c.status === GitStatus.UNTRACKED);
	const tracked = resolvable.filter(c => c.status !== GitStatus.UNTRACKED);
	await gitExecOnPaths(['checkout'], tracked.map(c => c.filePath), gitRoot);
	for (const change of untracked) {
		fs.rmSync(change.absPath, { force: true });
		await closeTab(change.absPath);
	}
	if (unmerged.length > 0) {
		vscode.window.showWarningMessage(
			`Skipped ${unmerged.length} file(s) with merge conflicts. Resolve or discard them individually.`,
		);
	}
}

/** リポジトリ全体の未ステージ変更と未追跡ファイルを破棄する */
async function discardWholeWorkTree(gitRoot: string): Promise<void> {
	// clean -fd で物理削除される untracked ファイルのタブだけ事前収集
	const untrackedAbsPaths: string[] = [];
	try {
		const r = await gitExec(['ls-files', '--others', '--exclude-standard', '-z'], { cwd: gitRoot });
		for (const rel of r.stdout.split('\0')) {
			if (rel) { untrackedAbsPaths.push(path.join(gitRoot, rel)); }
		}
	} catch (err) {
		GitLogger.warn(`discardAll: failed to enumerate untracked files in ${gitRoot}: ${err instanceof Error ? err.message : String(err)}`);
	}
	await gitExec(['checkout', '--', '.'], { cwd: gitRoot });
	// 未追跡ファイルも削除
	await gitExec(['clean', '-fd'], { cwd: gitRoot });
	for (const p of untrackedAbsPaths) { await closeTab(p); }
}

export async function commit(host: GitOperationsHost, gitRoot?: string): Promise<void> {
	const target = gitRoot ?? host.primaryGitRoot;
	if (!target) {
		vscode.window.showWarningMessage('No Git repository found.');
		return;
	}
	const { staged } = await getChanges(target);
	if (staged.length === 0) {
		vscode.window.showWarningMessage('No staged changes to commit.');
		return;
	}
	const message = await vscode.window.showInputBox({
		prompt: 'Commit message',
		placeHolder: 'Enter commit message',
	});
	if (!message) return;
	try {
		await gitExec(['commit', '-m', message], { cwd: target });
		vscode.window.showInformationMessage(`Committed: ${message}`);
		host.refresh();
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Commit failed: ${msg}`);
	}
}

export async function push(host: GitOperationsHost, gitRoot?: string): Promise<void> {
	const target = gitRoot ?? host.primaryGitRoot;
	if (!target) {
		vscode.window.showWarningMessage('No Git repository found.');
		return;
	}
	try {
		await gitExec(['push'], { cwd: target });
		vscode.window.showInformationMessage('Push completed.');
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Push failed: ${msg}`);
	}
}

async function hasUpstream(gitRoot: string): Promise<boolean> {
	try {
		await gitExec(['rev-parse', '--abbrev-ref', '@{u}'], { cwd: gitRoot });
		return true;
	} catch {
		return false;
	}
}

export async function sync(host: GitOperationsHost, gitRoot?: string): Promise<void> {
	const target = gitRoot ?? host.primaryGitRoot;
	if (!target) { return; }
	try {
		// upstream が無いと ahead / behind を数えられず、何もしないまま完了と表示することになる
		if (!(await hasUpstream(target))) {
			vscode.window.showWarningMessage('Sync skipped: the current branch has no upstream branch.');
			return;
		}
		// 手元の追跡ブランチは最後に取得した時点のままなので、取得してから差を数える
		await gitExec(['fetch'], { cwd: target });
		// fetch.prune が有効だと、リモートで削除されたブランチの追跡ブランチは今の fetch で消える
		if (!(await hasUpstream(target))) {
			vscode.window.showWarningMessage('Sync skipped: the upstream branch no longer exists on the remote.');
			return;
		}
		const { ahead, behind } = await getSyncInfo(target);
		if (behind > 0) {
			await gitExec(['pull'], { cwd: target });
		}
		if (ahead > 0) {
			await gitExec(['push'], { cwd: target });
		}
		vscode.window.showInformationMessage('Sync completed.');
		host.refresh();
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Sync failed: ${msg}`);
	}
}

/**
 * 今のインデックスにあるパスか。一覧の表示後にステージされたファイルを、未追跡として削除しないために確かめる。
 * git の失敗は投げる。失敗を「未追跡」と見なすと、追跡済みのファイルを削除してしまう。
 */
async function isTracked(item: ChangesFileItem): Promise<boolean> {
	const { stdout } = await gitExec(
		['--literal-pathspecs', 'ls-files', '-z', '--', item.filePath],
		{ cwd: item.gitRoot },
	);
	return stdout !== '';
}

export async function discardChanges(host: GitOperationsHost, item: ChangesFileItem): Promise<void> {
	const fileName = path.basename(item.filePath);
	const answer = await vscode.window.showWarningMessage(
		item.unmerged
			? `"${fileName}" has merge conflicts. Discard them and restore the last committed version?`
			: `Are you sure you want to discard changes in "${fileName}"?`,
		{ modal: true },
		'Discard',
	);
	if (answer !== 'Discard') { return; }
	try {
		const isUntracked = item.untracked && !(await isTracked(item));
		if (isUntracked) {
			fs.unlinkSync(item.absPath);
			// untracked は物理削除されるためタブも閉じる
			await closeTab(item.absPath);
		} else {
			// 未ステージ側の破棄はインデックスの内容へ戻す。`checkout HEAD` はインデックスも HEAD へ
			// 戻すので、同じファイルのステージ済み変更まで消える。タブは残し、エディタの再読込に任せる
			// 未マージのパスはインデックスから復元できないので、HEAD の内容へ戻す（確認文言で明示している）
			const source = item.group === 'staged' || item.unmerged ? ['HEAD'] : [];
			await gitExecOnPaths(['checkout', ...source], [item.filePath], item.gitRoot);
		}
		host.refresh();
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Discard failed: ${msg}`);
	}
}

/** 指定パスのファイルタブを閉じる */
export async function closeTab(absPath: string): Promise<void> {
	const uri = vscode.Uri.file(absPath);
	for (const group of vscode.window.tabGroups.all) {
		for (const tab of group.tabs) {
			const input = tab.input;
			if (input && typeof input === 'object' && 'uri' in input) {
				const tabUri = (input as { uri: vscode.Uri }).uri;
				if (tabUri.fsPath === uri.fsPath) {
					await vscode.window.tabGroups.close(tab);
					return;
				}
			}
		}
	}
}

