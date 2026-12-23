import * as vscode from 'vscode';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { GitLogger } from '../../utils/GitLogger';
import { gitExec, GitExecError } from '../../utils/gitExec';

export interface SpecDocsGitOpsHost {
	readonly roots: string[];
	getRepoInfo(rootPath?: string): { repoName: string; branchName: string } | null;
	addRoot(dirPath: string): void;
	fireTreeDataChange(): void;
}

/** git リポジトリのルートディレクトリを返す */
export function findGitRoot(roots: string[], rootPath?: string): string | null {
	const target = rootPath ?? roots[0];
	if (!target) { return null; }
	let dir = target;
	while (dir !== path.dirname(dir)) {
		if (fs.existsSync(path.join(dir, '.git'))) { return dir; }
		dir = path.dirname(dir);
	}
	return null;
}

export async function switchBranch(host: SpecDocsGitOpsHost, rootPath?: string): Promise<void> {
	const gitRoot = findGitRoot(host.roots, rootPath);
	if (!gitRoot) {
		vscode.window.showWarningMessage('Git repository not found.');
		return;
	}

	// ローカル＋リモートブランチ一覧を取得
	let branches: string[];
	try {
		const r = await gitExec(['branch', '-a', '--no-color'], { cwd: gitRoot });
		branches = r.stdout.split('\n')
			.map(b => b.replace(/^\*?\s+/, '').trim())
			.filter(b => b && !b.includes('HEAD'))
			.map(b => b.replace(/^remotes\/origin\//, ''))
			.filter((b, i, arr) => arr.indexOf(b) === i); // 重複排除
	} catch {
		vscode.window.showErrorMessage('Failed to list branches.');
		return;
	}

	// 現在のブランチ
	const info = host.getRepoInfo(rootPath);
	const currentBranch = info?.branchName ?? '';

	const items = branches.map(b => ({
		label: b,
		description: b === currentBranch ? '(current)' : '',
	}));

	const selected = await vscode.window.showQuickPick(items, {
		placeHolder: 'Select branch to checkout',
	});
	if (!selected || selected.label === currentBranch) { return; }

	try {
		await gitExec(['checkout', selected.label], { cwd: gitRoot });
		host.fireTreeDataChange();
		vscode.window.showInformationMessage(`Switched to branch: ${selected.label}`);
	} catch (e: unknown) {
		const msg = e instanceof Error ? e.message : String(e);
		vscode.window.showErrorMessage(`Checkout failed: ${msg}`);
	}
}

/**
 * clone の引数を組み立てる。
 * - `--`: URL と保存先をオプションとして解釈させない（`--upload-pack=...` はコマンドを実行できる）
 * - `protocol.ext.allow=never`: `ext::` トランスポートは、URL に書いたコマンドをそのまま実行する
 */
export function buildCloneArgs(url: string, clonePath: string): string[] {
	return ['-c', 'protocol.ext.allow=never', 'clone', '--', url, clonePath];
}

/** URL からクローン先のフォルダ名を決める。保存先の外へ出る名前（`..` など）は使わない */
export function deriveRepoName(url: string): string {
	const segments = url.split(/[/\\:]/).filter(seg => seg.length > 0);
	const name = (segments.at(-1) ?? '').replace(/\.git$/, '');
	return name === '' || name === '.' || name === '..' ? 'repo' : name;
}

/** メッセージ中の URL に埋め込まれた認証情報（`user:token@`）を伏せる */
export function redactUrlCredentials(message: string): string {
	return message.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s'"]+@/gi, '$1***@');
}

function cloneErrorMessage(e: unknown): string {
	if (e instanceof GitExecError && e.stderr.trim()) { return e.stderr.trim(); }
	return e instanceof Error ? e.message : String(e);
}

export async function cloneRepository(host: SpecDocsGitOpsHost): Promise<void> {
	const input = await vscode.window.showInputBox({
		prompt: 'Git repository URL',
		placeHolder: 'https://github.com/user/repo.git',
	});
	const url = input?.trim();
	if (!url) return;

	const targetDirs = await vscode.window.showOpenDialog({
		canSelectFolders: true,
		canSelectFiles: false,
		canSelectMany: false,
		openLabel: 'Select Clone Destination',
	});
	if (!targetDirs || targetDirs.length === 0) return;

	const clonePath = path.join(targetDirs[0].fsPath, deriveRepoName(url));

	try {
		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: 'Cloning repository...' },
			() => gitExec(buildCloneArgs(url, clonePath)),
		);
	} catch (e: unknown) {
		const message = redactUrlCredentials(cloneErrorMessage(e));
		GitLogger.warn(`cloneRepository: clone failed (dest=${clonePath}): ${message}`);
		vscode.window.showErrorMessage(`Clone failed: ${message}`);
		return;
	}

	host.addRoot(clonePath);
}
