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

const SCHEME_URL = /^[a-z][a-z0-9+.-]{0,30}:\/\//i;
/** scp 形式（[user@]host:path）。1 文字のホストは Windows のドライブ文字（C:\...）なので除く */
const SCP_LIKE_URL = /^(?:[^/\\@]+@)?[^/\\:@]{2,}:(.*)$/;
/** Windows でフォルダ名に使えない文字 */
const INVALID_NAME_CHARS = /[<>:"|?*\u0000-\u001f]/g;

const MAX_REPO_NAME_CHARS = 255;

/** URL のうち、リポジトリのパスに当たる部分を返す。認証情報・ホスト・クエリは含めない */
function repoPathOf(url: string): string {
	if (SCHEME_URL.test(url)) {
		try {
			return new URL(url).pathname;
		} catch {
			// URL として解釈できない入力からは名前を作らない（呼び出し側が既定名にする）
			return '';
		}
	}
	return SCP_LIKE_URL.exec(url)?.[1] ?? url;
}

/**
 * URL からクローン先のフォルダ名を決める。
 * 保存先の外へ出る名前（`..`）と、保存先を git リポジトリに見せる名前（`.git`）は使わない。
 */
export function deriveRepoName(url: string): string {
	const segments = repoPathOf(url).split(/[/\\]/).filter(seg => seg.length > 0);
	const name = (segments.at(-1) ?? '')
		// フォルダ名の上限（多くのファイルシステムで 255）。後続の正規表現に長い入力を渡さない
		.slice(0, MAX_REPO_NAME_CHARS)
		.replace(/(?:\.git)+$/i, '')
		.replaceAll(INVALID_NAME_CHARS, '_')
		// Windows は末尾の空白とドットを無視するので、落としてから判定する
		.replace(/[. ]+$/, '');
	return name === '' || name === '.' || name === '..' || name.toLowerCase() === '.git' ? 'repo' : name;
}

/** 伏せる対象のメッセージの上限。git の stderr はサーバーが送る文字列を含み、巨大になり得る */
const MAX_ERROR_MESSAGE_CHARS = 4000;

const TRUNCATED_MESSAGE = '(git output was too long and has been omitted)';

/** メッセージの末尾を、行の区切りで上限まで残す（git の致命的なエラーは末尾に出る） */
function tailOfMessage(message: string): string {
	if (message.length <= MAX_ERROR_MESSAGE_CHARS) { return message; }
	const tail = message.slice(-MAX_ERROR_MESSAGE_CHARS);
	const firstBreak = tail.indexOf('\n');
	// 行の途中から残すと、URL の認証情報が途中から始まり、伏せる処理が一致しない。切れ目の行は捨てる
	return firstBreak >= 0 ? tail.slice(firstBreak + 1) : TRUNCATED_MESSAGE;
}

/** 入力した URL の、認証情報とクエリを除いた表示用の形 */
function displayUrl(url: string): string {
	if (!SCHEME_URL.test(url)) { return url; }
	try {
		const parsed = new URL(url);
		const hadCredentials = parsed.username !== '' || parsed.password !== '';
		return `${parsed.protocol}//${hadCredentials ? '***@' : ''}${parsed.host}${parsed.pathname}`;
	} catch {
		return '<url>';
	}
}

/**
 * メッセージ中の URL に埋め込まれた認証情報を伏せる。
 * 入力した URL が分かっていれば、まずその文字列を表示用の形へ置き換える（エンコードされていない
 * `@` や `/` を含むパスワードは、正規表現だけでは境界を決められない）。残りは、空白までの最後の `@` までを
 * 伏せる。伏せ過ぎる側へ倒している。
 */
export function redactUrlCredentials(message: string, inputUrl?: string): string {
	const tail = tailOfMessage(message);
	// 置換は関数で渡す。文字列で渡すと、URL に含まれる `$&` などが置換パターンとして展開される
	const safeUrl = inputUrl ? displayUrl(inputUrl) : '';
	const withoutInput = inputUrl ? tail.replaceAll(inputUrl, () => safeUrl) : tail;
	return withoutInput.replace(/([a-z][a-z0-9+.-]{0,30}:\/\/)\S*@/gi, '$1***@');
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
		const message = redactUrlCredentials(cloneErrorMessage(e), url);
		GitLogger.warn(`cloneRepository: clone failed (dest=${clonePath}): ${message}`);
		vscode.window.showErrorMessage(`Clone failed: ${message}`);
		return;
	}

	host.addRoot(clonePath);
}
