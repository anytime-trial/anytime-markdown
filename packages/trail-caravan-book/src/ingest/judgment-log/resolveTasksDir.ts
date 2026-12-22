import * as fs from 'node:fs';
import * as path from 'node:path';

import { resolveMainWorktreeRoot } from './mainWorktreeRoot';

/**
 * 判断ログの置き場所 `<docsRoot>/records/tasks` の解決（spec 31.trail/24 FR-JL-1・FR-JL-7）。
 *
 * 取り込み（CaravanDbSession.runJudgmentLog）と、ゲートの評価（mcp-trail evaluate_doctrine_gate）が
 * 同じ関数で求める。両者で置き場所が食い違うと、ゲートが読む log.md と取り込む log.md が別物になる。
 *
 * 優先順は env `MEMORY_CORE_JUDGMENT_LOG_DIR` > 明示の docsRoot（lep.json）> `<gitRoot>/CLAUDE.md` の
 * `- docsRoot:` 行 > `<gitRoot>/docs`。gitRoot が worktree なら本体のルートに読み替える（log.md は
 * リポジトリで 1 か所に集める）。agent 拡張の 2 つのフックも同じ規則を別々に持ち、同拡張の
 * taskRecordsDirContract.test.ts が 3 つを比べる。
 */
export const JUDGMENT_LOG_DIR_ENV = 'MEMORY_CORE_JUDGMENT_LOG_DIR';

const DOCS_ROOT_LINE = /^- docsRoot:[ \t]*(\S.*)$/m;

/**
 * `<dir>/CLAUDE.md` の `- docsRoot:` 行。無い・読めなければ null。
 * 相対パスは `dir` 基準で絶対化する。読めないときは onError に渡す（呼び出し側がログに残す）。
 */
export function readDocsRootFromClaudeMd(dir: string, onError?: (claudeMd: string, err: unknown) => void): string | null {
  const claudeMd = path.join(dir, 'CLAUDE.md');
  if (!fs.existsSync(claudeMd)) return null;
  try {
    const value = DOCS_ROOT_LINE.exec(fs.readFileSync(claudeMd, 'utf8'))?.[1].trim();
    if (!value) return null;
    return path.isAbsolute(value) ? value : path.resolve(dir, value);
  } catch (err) {
    onError?.(claudeMd, err);
    return null;
  }
}

export interface ResolveJudgmentLogTasksDirInput {
  /** 作業ツリーのルート（CLAUDE.md の置き場所・最後の既定の基準） */
  readonly gitRoot: string;
  /** lep.json の docsRoot。空・未指定なら CLAUDE.md へ進む */
  readonly docsRoot?: string;
  /** 既定は process.env。テスト用 */
  readonly env?: NodeJS.ProcessEnv;
  readonly onError?: (claudeMd: string, err: unknown) => void;
}

export function resolveJudgmentLogTasksDir(input: ResolveJudgmentLogTasksDirInput): string {
  const fromEnv = (input.env ?? process.env)[JUDGMENT_LOG_DIR_ENV];
  if (fromEnv) return fromEnv;
  const gitRoot = resolveMainWorktreeRoot(input.gitRoot);
  const docsRoot = input.docsRoot?.trim() || readDocsRootFromClaudeMd(gitRoot, input.onError);
  return path.join(docsRoot ?? path.join(gitRoot, 'docs'), 'records', 'tasks');
}

/**
 * タスク ID（`TASK-YYYYMMDD-<slug>`）の書式（parseJudgmentLog のディレクトリ名の判定と同じ）。
 * パスの組み立て前に検査し、区切り文字や `..` で tasksDir の外へ出させない。
 */
export const TASK_ID_PATTERN = /^TASK-\d{8}-[^\s/\\]+$/;

/** `<tasksDir>/<taskId>/log.md`。taskId が書式外なら null。 */
export function judgmentLogPathForTask(tasksDir: string, taskId: string): string | null {
  if (!TASK_ID_PATTERN.test(taskId) || taskId.includes('..')) return null;
  return path.join(tasksDir, taskId, 'log.md');
}
