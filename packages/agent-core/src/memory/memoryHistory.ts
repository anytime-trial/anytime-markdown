// memory/memoryHistory.ts — 長期記憶をローカル Git で履歴管理する。
//
// Git ディレクトリは memory/ の隣の `memory-history` に置く。memory/ の中に `.git` を作ると、
// Claude Code やエディタがそこを別のリポジトリと判定し得るため、名前と場所を分ける。
// リモートは設定しない。

import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { resolveGitExecutable } from '@anytime-markdown/trail-activity/gitExecutable';

import { findSecrets } from './secretScan';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const RECORD_MARK = '\u0001';
const DEFAULT_HISTORY_LIMIT = 100;
const FILE_MODE = '100644';
const NULL_SHA = '0'.repeat(40);

/** 利用者の設定（署名・フック・改行変換・除外）に左右されずに保存するための固定設定。 */
const FIXED_CONFIG = [
  'user.name=Anytime Agent',
  'user.email=anytime-agent@localhost',
  'commit.gpgSign=false',
  'core.hooksPath=/dev/null',
  'core.autocrlf=false',
  'core.fileMode=false',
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
  /** 履歴に入れなかったファイルと、その理由（秘密情報の値は含めない）。 */
  readonly skipped: readonly SkippedMemory[];
}

export interface SkippedMemory {
  readonly file: string;
  readonly reason: string;
}

export interface MemoryVersion {
  readonly sha: string;
  readonly committedAt: string;
  readonly file: string;
}

const hasHistory = (store: MemoryStore): boolean => existsSync(join(store.gitDir, 'HEAD'));

/** 記憶を持つプロジェクトを列挙する。記憶フォルダを失い、履歴だけが残るプロジェクトも含む。 */
export function listMemoryStores(projectsDir: string): MemoryStore[] {
  if (!existsSync(projectsDir)) return [];
  return readdirSync(projectsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => ({
      project: name,
      memoryDir: join(projectsDir, name, 'memory'),
      gitDir: join(projectsDir, name, 'memory-history'),
    }))
    .filter((store) => existsSync(store.memoryDir) || hasHistory(store));
}

/** GIT_DIR や GIT_INDEX_FILE を引き継ぐと、別のリポジトリへコミットしてしまう。 */
function cleanEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
}

async function git(store: MemoryStore, args: readonly string[], stdin?: Buffer | string): Promise<string> {
  const running = execFileAsync(
    resolveGitExecutable(),
    [
      '--literal-pathspecs',
      ...FIXED_CONFIG,
      `--git-dir=${store.gitDir}`,
      `--work-tree=${store.memoryDir}`,
      ...args,
    ],
    // 記憶フォルダを失っていても履歴を読めるよう、その親で実行する。
    { cwd: dirname(store.gitDir), env: cleanEnv(), timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES },
  );
  if (stdin !== undefined) {
    // git が先に終わると書き込みが EPIPE になる。原因は終了コード側の例外で伝わる。
    running.child.stdin?.on('error', () => undefined);
    running.child.stdin?.end(stdin);
  }
  return (await running).stdout;
}

/** 変更のあったファイル（memory/ からの相対パス）。 */
async function changedFiles(store: MemoryStore): Promise<string[]> {
  const out = await git(store, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames']);
  return out
    .split('\0')
    .filter(Boolean)
    .map((entry) => entry.slice(3));
}

type MemoryChange =
  | { readonly kind: 'deleted' }
  | { readonly kind: 'content'; readonly content: Buffer }
  | { readonly kind: 'skipped'; readonly reason: string };

/** 変更のあったファイルを読み、履歴に入れてよいかを決める。1 件の問題でほかの保存を止めない。 */
function readChange(path: string): MemoryChange {
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat === undefined) return { kind: 'deleted' };
    // リンクの先は memory/ の外を指し得るため、読まない。
    if (!stat.isFile()) return { kind: 'skipped', reason: '通常のファイルではありません' };
    const content = readFileSync(path);
    const findings = findSecrets(content.toString('utf8'));
    if (findings.length === 0) return { kind: 'content', content };
    const places = findings.map((f) => `${f.line} 行目 ${f.label}`).join('、');
    return { kind: 'skipped', reason: `秘密情報の疑いがあります（${places}）` };
  } catch (err) {
    return { kind: 'skipped', reason: `読み込めません（${String(err)}）` };
  }
}

/**
 * 記憶の変更を 1 コミットとして保存する（Git ディレクトリが無ければ作る）。
 * 秘密情報の疑いがあるファイルは、履歴に残ると消せなくなるため保存しない。
 *
 * `git add` を使わない理由: ファイルを読み直すため、検査の後に書き込まれた秘密情報が
 * 検査を通らずに保存され得る。検査したバイト列そのものを登録する。
 */
export async function commitMemoryChanges(store: MemoryStore): Promise<MemorySnapshotResult> {
  // フォルダごと無いのは消失とみなし、「全ファイルの削除」としては記録しない。
  if (!existsSync(store.memoryDir)) return { committed: 0, skipped: [] };
  if (!hasHistory(store)) await git(store, ['init', '--quiet']);
  const skipped: SkippedMemory[] = [];
  const indexEntries: string[] = [];
  for (const file of await changedFiles(store)) {
    const change = readChange(join(store.memoryDir, file));
    if (change.kind === 'skipped') {
      skipped.push({ file, reason: change.reason });
    } else if (change.kind === 'deleted') {
      indexEntries.push(`0 ${NULL_SHA}\t${file}\0`);
    } else {
      const sha = (await git(store, ['hash-object', '-w', '--stdin'], change.content)).trim();
      indexEntries.push(`${FILE_MODE} ${sha}\t${file}\0`);
    }
  }
  if (indexEntries.length > 0) {
    // 検査していない内容がインデックスに残っていると一緒に保存されるため、前回の版から組み立て直す。
    await git(store, ['read-tree', (await hasCommits(store)) ? 'HEAD' : '--empty']);
    await git(store, ['update-index', '--replace', '-z', '--index-info'], indexEntries.join(''));
    await git(store, ['commit', '--quiet', '--no-verify', '-m', `memory: ${indexEntries.length} files`]);
  }
  return { committed: indexEntries.length, skipped };
}

async function hasCommits(store: MemoryStore): Promise<boolean> {
  if (!hasHistory(store)) return false;
  return (await git(store, ['for-each-ref', '--count=1', 'refs/heads'])) !== '';
}

/** 保存済みの版を新しい順に返す。削除の記録は、戻す先にならないので含めない。 */
export async function listMemoryVersions(
  store: MemoryStore,
  limit: number = DEFAULT_HISTORY_LIMIT,
): Promise<MemoryVersion[]> {
  if (!(await hasCommits(store))) return [];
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

/** 記憶フォルダを失っていれば空で作る。フォルダが無いと、戻すコマンドは失敗する。 */
export function prepareMemoryRestore(store: MemoryStore): void {
  mkdirSync(store.memoryDir, { recursive: true });
}

/** その版へ戻すコマンドを組み立てる。実行はしない（今の内容を上書きするため、人に委ねる）。 */
export function memoryRestoreCommand(store: MemoryStore, version: MemoryVersion): string {
  return [
    `git -C ${shellQuote(store.memoryDir)} --literal-pathspecs -c core.autocrlf=false`,
    `--git-dir=${shellQuote(store.gitDir)}`,
    `--work-tree=${shellQuote(store.memoryDir)}`,
    `restore --source=${version.sha} --worktree -- ${shellQuote(version.file)}`,
  ].join(' ');
}
