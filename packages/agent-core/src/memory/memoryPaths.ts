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

function readDocsRoot(dir: string): string | null {
  const claudeMd = join(dir, 'CLAUDE.md');
  if (!existsSync(claudeMd)) return null;
  const value = DOCS_ROOT_LINE.exec(readFileSync(claudeMd, 'utf8'))?.[1].trim();
  if (!value) return null;
  return isAbsolute(value) ? value : resolve(dir, value);
}

/**
 * タスクの記録を置く `records/tasks` を返す。CLAUDE.md の docsRoot を優先し、
 * 無ければリポジトリ内の `docs/records/tasks` を使う。どちらも無ければ null
 * （記録の置き場所を決めていないプロジェクトへ、勝手にフォルダを作らせない）。
 */
export function findTaskRecordsDir(startDir: string, home: string = homedir()): string | null {
  return walkUp(startDir, home, (dir) => {
    const docsRoot = readDocsRoot(dir);
    if (docsRoot !== null && isDirectory(docsRoot)) return join(docsRoot, 'records', 'tasks');
    const local = join(dir, 'docs', 'records', 'tasks');
    return isDirectory(local) ? local : null;
  });
}
