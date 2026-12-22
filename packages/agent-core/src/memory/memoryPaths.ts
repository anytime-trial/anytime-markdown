// memory/memoryPaths.ts — 記憶層が扱うファイルの場所を決める。

import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

const MAX_WALK_DEPTH = 64;
const TASK_LOG_PATH = /\/records\/tasks\/[^/]+\/log\.md$/;
const PROJECT_MEMORY_PATH = /^[^/]+\/memory\/.+/;
/** `- docsRoot: /path`。anytime-dev-cycle の preflight と同じ行を読む。 */
const DOCS_ROOT_LINE = /^- docsRoot:[ \t]*(\S.*)$/m;

const toPosix = (p: string): string => (sep === '\\' ? p.replaceAll('\\', '/') : p);

export function claudeProjectsDir(home: string = homedir()): string {
  return join(home, '.claude', 'projects');
}

/** Claude Code の長期記憶（`~/.claude/projects/<project>/memory/` 配下）か。 */
export function isProjectMemoryFile(filePath: string, home: string = homedir()): boolean {
  const base = `${toPosix(claudeProjectsDir(home))}/`;
  const target = toPosix(resolve(filePath));
  return target.startsWith(base) && PROJECT_MEMORY_PATH.test(target.slice(base.length));
}

/** タスクの記録（`records/tasks/<タスク ID>/log.md`）か。 */
export function isTaskLogFile(filePath: string): boolean {
  return TASK_LOG_PATH.test(toPosix(resolve(filePath)));
}

function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** startDir から親へ辿り、probe が値を返した最初の結果を返す。ホームかルートで打ち切る。 */
function walkUp<T>(startDir: string, home: string, probe: (dir: string) => T | null): T | null {
  let dir = resolve(startDir);
  for (let depth = 0; depth < MAX_WALK_DEPTH; depth += 1) {
    const found = probe(dir);
    if (found !== null) return found;
    const parent = dirname(dir);
    if (dir === home || parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * 最寄りの `.anytime/agent` を返す。ワーカーの起動有無は問わない
 * （退避は VS Code を閉じていても残したい）。
 */
export function findAgentHome(startDir: string, home: string = homedir()): string | null {
  return walkUp(startDir, home, (dir) => {
    const candidate = join(dir, '.anytime', 'agent');
    return isDirectory(candidate) ? candidate : null;
  });
}

function readDocsRoot(dir: string, onError?: (claudeMd: string, err: unknown) => void): string | null {
  const claudeMd = join(dir, 'CLAUDE.md');
  if (!existsSync(claudeMd)) return null;
  try {
    const value = DOCS_ROOT_LINE.exec(readFileSync(claudeMd, 'utf8'))?.[1].trim();
    if (!value) return null;
    return isAbsolute(value) ? value : resolve(dir, value);
  } catch (err) {
    onError?.(claudeMd, err);
    return null;
  }
}

/** 作業ツリーのルート。worktree では `.git` がファイルなので、種類は問わない。 */
function findGitRoot(startDir: string): string | null {
  // ホームでは打ち切らない（Trail のフックと同じ範囲を辿る）。
  return walkUp(startDir, '', (dir) => (existsSync(join(dir, '.git')) ? dir : null));
}

/**
 * タスクの記録を置く `records/tasks` を返す。優先順は環境変数 MEMORY_CORE_JUDGMENT_LOG_DIR、
 * git ルートの CLAUDE.md の docsRoot 行、git ルートの `docs`。Trail の取り込みと判断ログのフックも
 * 同じ規則を別々に持ち、agent 拡張の taskRecordsDirContract.test.ts が 3 つを比べる。
 *
 * 選んだ場所が無ければ null を返し、別の候補へは落とさない（Trail が読まない場所へ書かせない。
 * 置き場所を決めていないプロジェクトに、勝手にフォルダを作らせない）。docsRoot 行があるときは
 * docsRoot だけを確かめる。`records/tasks` は最初の記録のときに作ってよい。
 */
export function findTaskRecordsDir(
  startDir: string,
  onError?: (claudeMd: string, err: unknown) => void,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const fromEnv = env.MEMORY_CORE_JUDGMENT_LOG_DIR;
  if (fromEnv) return isDirectory(fromEnv) ? fromEnv : null;
  const gitRoot = findGitRoot(startDir);
  if (gitRoot === null) return null;
  const docsRoot = readDocsRoot(gitRoot, onError);
  if (docsRoot !== null) return isDirectory(docsRoot) ? join(docsRoot, 'records', 'tasks') : null;
  const local = join(gitRoot, 'docs', 'records', 'tasks');
  return isDirectory(local) ? local : null;
}
