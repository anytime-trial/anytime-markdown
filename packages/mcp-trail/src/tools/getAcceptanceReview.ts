import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { resolveDbPath, resolveCaravanDbPath, resolveWorkspacePath } from '../dbPath';
import { openCaravanDb, openTrailDb } from '../sqlite/openDb';
import { listDoctrineJudgmentsBySession, type DoctrineJudgmentView } from '../sqlite/doctrineJudgments';
import { summarizeGitDiff, type GitDiffSummary } from '../doctrine/gitDiffSummary';
import {
  buildAcceptanceReview,
  type AcceptanceReview,
  type AcceptanceTarget,
} from '../doctrine/acceptanceReview';
import { readDoctrineCatalog } from '../doctrine/doctrineCatalog';
import { readVerificationEvidence } from '../doctrine/verificationEvidence';
import type { MetaIncompleteReason } from '../meta/responseMeta';

const DEFAULT_BASE_REF = 'develop';
const DEFAULT_HEAD_REF = 'HEAD';

export const GetAcceptanceReviewInputSchema = z.object({
  session_id: z
    .string()
    .min(1)
    .optional()
    .describe('Session ID whose doctrine judgments are presented (same key as record_doctrine_judgment). Without it, judgments are not read (judgmentsScope = no_session)'),
  commit: z
    .string()
    .min(1)
    .optional()
    .describe('Review this single commit (base = commit^). Cannot be combined with branch, base_ref or head_ref'),
  branch: z
    .string()
    .min(1)
    .optional()
    .describe(`Review this branch against base_ref (defaults to ${DEFAULT_BASE_REF}). Cannot be combined with head_ref`),
  base_ref: z
    .string()
    .optional()
    .describe(`Baseline revision for the artifact diff (defaults to ${DEFAULT_BASE_REF})`),
  head_ref: z
    .string()
    .optional()
    .describe(`Target revision for the artifact diff (defaults to ${DEFAULT_HEAD_REF})`),
  include_diff: z
    .boolean()
    .optional()
    .describe('Set false to skip running git (when the diff is presented separately). Defaults to true'),
  workspacePath: workspacePathParam,
});

export type GetAcceptanceReviewInput = z.infer<typeof GetAcceptanceReviewInputSchema>;

function skippedDiff(baseRef: string, headRef: string): GitDiffSummary {
  return {
    available: false,
    baseRef,
    headRef,
    commits: [],
    files: [],
    degradedReason: 'include_diff=false のため git を実行していない',
  };
}

/**
 * 受け入れ確認インターフェース (DCT-13)。判断・接地条項・差分・エスカレーションを
 * 1 回の呼び出しで返す。読み取り専用 (判断の記録・更新は行わない)。
 */
/**
 * セッションの判断記録を読む。正は caravan-book.db（2026-08-07 移設）。
 * 移行過渡期（遅延移行の未実行・失敗）には activity.db 側に旧レコードが残るため、
 * **両方を読み subject の memory 優先で重複排除して結合**する — memory 側テーブルの
 * 実在だけで打ち切ると、移行失敗時に trail 残存分が受け入れ確認から消える。
 */
async function readJudgmentsForSession(
  workspacePath: string,
  sessionId: string,
  incomplete: MetaIncompleteReason[],
): Promise<ReadonlyArray<DoctrineJudgmentView>> {
  let caravanJudgments: ReadonlyArray<DoctrineJudgmentView> = [];
  try {
    const caravanDbPath = resolveCaravanDbPath({ workspacePath });
    const opened = await openCaravanDb(caravanDbPath, 'readonly');
    try {
      // listDoctrineJudgmentsBySession はテーブル不在で空配列（読み取り専用の縮退耐性）
      caravanJudgments = listDoctrineJudgmentsBySession(opened.db, sessionId);
    } finally {
      opened.close();
    }
  } catch (err) {
    recordReadFailure(incomplete, 'judgments:caravan-book', err, /^caravan-book\.db not found(?: at |: )/);
    // caravan-book.db 未作成（拡張未起動の環境）等。trail 側だけで提示を成立させる
    console.error(
      `[${new Date().toISOString()}] [ERROR] [mcp-trail] get_acceptance_review: caravan-book.db read failed (workspace=${workspacePath}); falling back to activity.db`,
      err instanceof Error ? err.stack : err,
    );
  }

  let trailJudgments: ReadonlyArray<DoctrineJudgmentView> = [];
  try {
    const trailDbPath = resolveDbPath({ workspacePath });
    const openedTrail = await openTrailDb(trailDbPath, 'readonly');
    try {
      trailJudgments = listDoctrineJudgmentsBySession(openedTrail.db, sessionId);
    } finally {
      openedTrail.close();
    }
  } catch (err) {
    recordReadFailure(incomplete, 'judgments:activity', err, /^activity\.db not found(?: at |: )/);
    console.error(
      `[${new Date().toISOString()}] [ERROR] [mcp-trail] get_acceptance_review: activity.db read failed (workspace=${workspacePath}); using caravan-book.db rows only`,
      err instanceof Error ? err.stack : err,
    );
  }

  const seen = new Set(caravanJudgments.map((j) => j.subject));
  return [...caravanJudgments, ...trailJudgments.filter((j) => !seen.has(j.subject))];
}

/**
 * DB の読み取り失敗を incomplete に載せる（FR-23）。DB ファイルが未作成なのは拡張未起動の
 * ワークスペースの通常の縮退であり、失敗ではないので載せない。
 */
function recordReadFailure(
  incomplete: MetaIncompleteReason[],
  section: string,
  error: unknown,
  missing?: RegExp,
): void {
  // node:sqlite の例外は jest の realm を跨ぐと instanceof Error を満たさないため、message を直接読む
  const message = (error as { message?: unknown } | null)?.message;
  const detail = typeof message === 'string' ? message : String(error);
  if (missing?.test(detail) === true) {
    return;
  }
  incomplete.push({ kind: 'section_failed', sections: [section], detail });
}

// eslint-disable-next-line no-control-regex -- 制御文字の検出そのものが目的
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/**
 * ref は git のコマンド引数へそのまま入る。`-` で始まる値は ref ではなくオプションとして解釈され、
 * `git diff --output=<path>` のように任意のファイルを書かせられるため、入口で拒否する。
 * git 側の --end-of-options と -- は多層防御で、こちらを外さない。
 */
function rejectUnsafeRefs(input: GetAcceptanceReviewInput): void {
  for (const key of ['commit', 'branch', 'base_ref', 'head_ref'] as const) {
    const ref = input[key];
    if (ref === undefined) {
      continue;
    }
    if (ref.startsWith('-')) {
      throw new Error(`get_acceptance_review: ${key} must not start with "-"`);
    }
    // 改行などは git の診断を通って degradedReason と Markdown にそのまま反射し、報告の見出しを偽造できる
    if (CONTROL_CHARACTER.test(ref)) {
      throw new Error(`get_acceptance_review: ${key} must not contain a control character`);
    }
  }
}

export interface ResolvedAcceptanceTarget {
  readonly baseRef: string;
  readonly headRef: string;
  readonly target: AcceptanceTarget;
}

/**
 * 対象の指定を base/head に解く。commit は単体（base=commit^）、branch は base_ref からの差分。
 * 黙ってどちらかを優先すると、呼び出し側が意図と違う範囲を検証済みと読むため、衝突はエラーにする。
 */
export function resolveAcceptanceTarget(input: GetAcceptanceReviewInput): ResolvedAcceptanceTarget {
  rejectUnsafeRefs(input);
  if (input.commit !== undefined) {
    const conflicts = (['branch', 'base_ref', 'head_ref'] as const).filter((key) => input[key] !== undefined);
    if (conflicts.length > 0) {
      throw new Error(`get_acceptance_review: commit cannot be combined with ${conflicts.join(', ')}`);
    }
    return {
      baseRef: `${input.commit}^`,
      headRef: input.commit,
      target: { kind: 'commit', value: input.commit },
    };
  }
  if (input.branch !== undefined && input.head_ref !== undefined) {
    throw new Error('get_acceptance_review: branch cannot be combined with head_ref');
  }
  const baseRef = input.base_ref ?? DEFAULT_BASE_REF;
  if (input.branch !== undefined) {
    return { baseRef, headRef: input.branch, target: { kind: 'branch', value: input.branch } };
  }
  const headRef = input.head_ref ?? DEFAULT_HEAD_REF;
  const target: AcceptanceTarget =
    input.session_id === undefined
      ? { kind: 'refs', value: `${baseRef}..${headRef}` }
      : { kind: 'session', value: input.session_id };
  return { baseRef, headRef, target };
}

export async function handleGetAcceptanceReview(
  input: GetAcceptanceReviewInput,
): Promise<AcceptanceReview> {
  const { baseRef, headRef, target } = resolveAcceptanceTarget(input);
  // 既存 MCP ルート (buildRouteOpts) と同じ入口: 引数 > TRAIL_WORKSPACE_PATH > cwd
  const workspacePath = resolveWorkspacePath(input.workspacePath).path;
  const incomplete: MetaIncompleteReason[] = [];

  // 判断はセッションに紐づく。commit・branch から引く経路（activity_session_commits）は取込の
  // ラグで直後は空になるため使わず、session_id が無ければ読まない（判定 #136）
  const judgments =
    input.session_id === undefined
      ? []
      : await readJudgmentsForSession(workspacePath, input.session_id, incomplete);

  const diff =
    input.include_diff === false
      ? skippedDiff(baseRef, headRef)
      : await summarizeGitDiff({ cwd: workspacePath, baseRef, headRef });

  const verification = await readVerificationEvidence(workspacePath, diff, (error) =>
    recordReadFailure(incomplete, 'verification', error),
  );
  const doctrine = readDoctrineCatalog(workspacePath, judgments, undefined, (error) =>
    recordReadFailure(incomplete, 'doctrine', error),
  );

  return buildAcceptanceReview({
    sessionId: input.session_id ?? null,
    target,
    judgments,
    diff,
    verification,
    doctrine,
    incomplete,
  });
}
