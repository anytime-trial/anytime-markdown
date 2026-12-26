import * as path from 'node:path';

import type { ParsedChange } from './types';
import { parseStatusCode } from './types';
import { GitLogger } from '../../utils/GitLogger';
import { gitExec } from '../../utils/gitExec';

type ChangeSet = { staged: ParsedChange[]; unstaged: ParsedChange[] };

/** 未マージ（コンフリクト中）を表す XY の組 */
const UNMERGED_CODES: ReadonlySet<string> = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/** リネーム・コピーの XY は、`-z` の出力で元のパスを次のエントリに持つ */
function hasOrigPath(x: string, y: string): boolean {
	return x === 'R' || x === 'C' || y === 'R' || y === 'C';
}

/**
 * `git status --porcelain -z` の 1 エントリ（`XY <path>`）をパースして staged/unstaged に振り分ける。
 * パスは加工しない（先頭・末尾の空白もファイル名の一部である）。
 */
export function parseStatusLine(line: string, gitRoot: string, origPath?: string): { staged?: ParsedChange; unstaged?: ParsedChange } {
	const x = line[0]; // index status
	const y = line[1]; // working tree status
	const filePath = line.substring(3);
	const result: { staged?: ParsedChange; unstaged?: ParsedChange } = {};
	const common = {
		filePath,
		absPath: path.join(gitRoot, filePath),
		...(origPath === undefined ? {} : { origPath }),
		...(UNMERGED_CODES.has(x + y) ? { unmerged: true } : {}),
	};

	if (x !== ' ' && x !== '?') {
		result.staged = { ...common, status: parseStatusCode(x, 'staged'), group: 'staged' };
	}
	if (y !== ' ' || x === '?') {
		result.unstaged = {
			...common,
			status: x === '?' ? parseStatusCode('?', 'changes') : parseStatusCode(y, 'changes'),
			group: 'changes',
		};
	}
	return result;
}

/**
 * `git status --porcelain -z` の出力全体をパースする。
 * 未追跡ディレクトリ（`?? dir/`）は中身を別に列挙する必要があるので、パスだけを返す。
 */
export function parseStatusOutput(output: string, gitRoot: string): ChangeSet & { untrackedDirs: string[] } {
	const staged: ParsedChange[] = [];
	const unstaged: ParsedChange[] = [];
	const untrackedDirs: string[] = [];
	const entries = output.split('\0');

	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		if (entry.length < 4) continue;
		// リネーム・コピーは、元のパスが次のエントリに入る
		const origPath = hasOrigPath(entry[0], entry[1]) ? entries[++i] : undefined;

		if (entry.startsWith('??') && entry.endsWith('/')) {
			untrackedDirs.push(entry.substring(3));
			continue;
		}
		const parsed = parseStatusLine(entry, gitRoot, origPath);
		if (parsed.staged) staged.push(parsed.staged);
		if (parsed.unstaged) unstaged.push(parsed.unstaged);
	}
	return { staged, unstaged, untrackedDirs };
}

async function listUntrackedInDir(gitRoot: string, dirPath: string): Promise<ParsedChange[]> {
	const { stdout } = await gitExec(
		['ls-files', '--others', '--exclude-standard', '-z', '--', dirPath],
		{ cwd: gitRoot },
	);
	return stdout.split('\0')
		.filter(f => f.length > 0)
		.map(f => ({
			filePath: f,
			absPath: path.join(gitRoot, f),
			status: parseStatusCode('?', 'changes'),
			group: 'changes' as const,
		}));
}

/** 未追跡ディレクトリ内のファイルを個別に展開する。失敗したら空を返す（表示用） */
export async function expandUntrackedDir(gitRoot: string, dirPath: string): Promise<ParsedChange[]> {
	try {
		return await listUntrackedInDir(gitRoot, dirPath);
	} catch (err) {
		GitLogger.warn(`expandUntrackedDir: failed in ${gitRoot} (${dirPath}): ${err instanceof Error ? err.message : String(err)}`);
		return [];
	}
}

/**
 * 変更一覧を取得する。git の失敗は呼び出し元へ投げる。
 * 破棄などの一括操作は、取得に失敗した状態を「変更なし」と取り違えないよう、こちらを使う。
 */
export async function getChangesOrThrow(gitRoot: string): Promise<ChangeSet> {
	// -z: パスをクォートさせず NUL 区切りで受ける（空白・日本語・リネームを正しく扱うため）
	const r = await gitExec(['status', '--porcelain', '-z'], { cwd: gitRoot });
	const { staged, unstaged, untrackedDirs } = parseStatusOutput(r.stdout, gitRoot);
	for (const dir of untrackedDirs) {
		unstaged.push(...await listUntrackedInDir(gitRoot, dir));
	}
	return { staged, unstaged };
}

/** 変更一覧を取得する。失敗したら空を返す（ツリーの表示用） */
export async function getChanges(gitRoot: string): Promise<ChangeSet> {
	try {
		return await getChangesOrThrow(gitRoot);
	} catch (err) {
		GitLogger.warn(`getChanges: git status failed in ${gitRoot}: ${err instanceof Error ? err.message : String(err)}`);
		return { staged: [], unstaged: [] };
	}
}

/** リモートとの差分（ahead/behind）を取得 */
export async function getSyncInfo(gitRoot: string): Promise<{ ahead: number; behind: number }> {
	let ahead = 0;
	let behind = 0;
	try {
		const r = await gitExec(['rev-list', '@{u}..HEAD', '--count'], { cwd: gitRoot });
		ahead = Number.parseInt(r.stdout.trim(), 10) || 0;
	} catch { /* no upstream */ }
	try {
		const r = await gitExec(['rev-list', 'HEAD..@{u}', '--count'], { cwd: gitRoot });
		behind = Number.parseInt(r.stdout.trim(), 10) || 0;
	} catch { /* no upstream */ }
	return { ahead, behind };
}

/** gitRoot のリポジトリ名とブランチ名を取得 */
export async function getRepoInfo(gitRoot: string): Promise<{ repoName: string; branchName: string }> {
	const repoName = path.basename(gitRoot);
	let branchName = '';
	try {
		const r = await gitExec(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: gitRoot });
		branchName = r.stdout.trim();
	} catch (err) { GitLogger.warn(`Failed to get branch name for ${gitRoot}`); }
	return { repoName, branchName };
}
