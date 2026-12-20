// memory/memoryHistory.ts — 長期記憶をローカル Git で履歴管理する。
//
// Git ディレクトリは memory/ の隣の `memory-history` に置く。memory/ の中に `.git` を作ると、
// Claude Code やエディタがそこを別のリポジトリと判定し得るため、名前と場所を分ける。
// リモートは設定しない。

import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { resolveGitExecutable } from '@anytime-markdown/trail-activity/gitExecutable';

import { findSecrets, type SecretFinding } from './secretScan';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const RECORD_MARK = '\u0001';
const DEFAULT_HISTORY_LIMIT = 100;

/** 利用者の設定（署名・フック・改行変換・除外）に左右されずに保存するための固定設定。 */
const FIXED_CONFIG = [
  'user.name=Anytime Agent',
  'user.email=anytime-agent@localhost',
  'commit.gpgSign=false',
  'core.hooksPath=/dev/null',
  'core.autocrlf=false',
  'core.excludesFile=',
  'core.quotePath=false',
].flatMap((entry) => ['-c', entry]);

export interface MemoryStore {
  readonly project: string;
  readonly memoryDir: string;
  readonly gitDir: string;
}

export interface MemorySnapshotResult {
  /** 保存したファイル数。変更が無ければ 0。 */
  readonly committed: number;
  /** 秘密情報の疑いがあり、履歴に入れなかったファイル。 */
  readonly skipped: ReadonlyArray<{ readonly file: string; readonly findings: readonly SecretFinding[] }>;
}

export interface MemoryVersion {
  readonly sha: string;
  readonly committedAt: string;
  readonly file: string;
}

/** 記憶を持つプロジェクトを列挙する。 */
export function listMemoryStores(projectsDir: string): MemoryStore[] {
  if (!existsSync(projectsDir)) return [];
  return readdirSync(projectsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => ({
      project: name,
      memoryDir: join(projectsDir, name, 'memory'),
      gitDir: join(projectsDir, name, 'memory-history'),
    }))
    .filter((store) => existsSync(store.memoryDir));
}

/** GIT_DIR や GIT_INDEX_FILE を引き継ぐと、別のリポジトリへコミットしてしまう。 */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
}

async function git(store: MemoryStore, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync(
    resolveGitExecutable(),
    [
      '--literal-pathspecs',
      ...FIXED_CONFIG,
      `--git-dir=${store.gitDir}`,
      `--work-tree=${store.memoryDir}`,
      ...args,
    ],
    { cwd: store.memoryDir, env: cleanEnv(), timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES },
  );
  return stdout;
}

/** 変更のあったファイル（memory/ からの相対パス）。 */
async function changedFiles(store: MemoryStore): Promise<string[]> {
  const out = await git(store, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames']);
  return out
    .split('\0')
    .filter(Boolean)
    .map((entry) => entry.slice(3));
}

/**
 * 記憶の変更を 1 コミットとして保存する（Git ディレクトリが無ければ作る）。
 * 秘密情報の疑いがあるファイルは、履歴に残ると消せなくなるため保存しない。
 */
export async function commitMemoryChanges(store: MemoryStore): Promise<MemorySnapshotResult> {
  if (!existsSync(join(store.gitDir, 'HEAD'))) await git(store, ['init', '--quiet']);
  const skipped: Array<{ file: string; findings: SecretFinding[] }> = [];
  const clean: string[] = [];
  for (const file of await changedFiles(store)) {
    const path = join(store.memoryDir, file);
    const findings = existsSync(path) ? findSecrets(readFileSync(path, 'utf8')) : [];
    if (findings.length > 0) skipped.push({ file, findings });
    else clean.push(file);
  }
  if (clean.length > 0) {
    await git(store, ['add', '--all', '--', ...clean]);
    await git(store, ['commit', '--quiet', '--no-verify', '-m', `memory: ${clean.length} files`, '--', ...clean]);
  }
  return { committed: clean.length, skipped };
}

/** 保存済みの版を新しい順に返す。削除の記録は、戻す先にならないので含めない。 */
export async function listMemoryVersions(
  store: MemoryStore,
  limit: number = DEFAULT_HISTORY_LIMIT,
): Promise<MemoryVersion[]> {
  if (!existsSync(join(store.gitDir, 'HEAD'))) return [];
  const out = await git(store, [
    'log',
    `--max-count=${limit}`,
    '--no-renames',
    '--diff-filter=AM',
    '--name-only',
    '-z',
    `--format=${RECORD_MARK}%H %cI`,
  ]);
  return out.split(RECORD_MARK).filter(Boolean).flatMap((record) => {
    const [header, ...files] = record.split('\0').map((part) => part.replace(/^\n/, '')).filter(Boolean);
    const [sha, committedAt] = header.split(' ');
    return files.map((file) => ({ sha, committedAt, file }));
  });
}

const shellQuote = (value: string): string =>
  process.platform === 'win32' ? `"${value}"` : `'${value.replaceAll("'", String.raw`'\''`)}'`;

/** その版へ戻すコマンドを組み立てる。実行はしない（今の内容を上書きするため、人に委ねる）。 */
export function memoryRestoreCommand(store: MemoryStore, version: MemoryVersion): string {
  return [
    `git -C ${shellQuote(store.memoryDir)}`,
    `--git-dir=${shellQuote(store.gitDir)}`,
    `--work-tree=${shellQuote(store.memoryDir)}`,
    `restore --source=${version.sha} --worktree -- ${shellQuote(version.file)}`,
  ].join(' ');
}
