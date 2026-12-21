import * as fs from 'node:fs';
import * as os from 'node:os';
import {
  deriveJudgmentLog,
  judgmentLogPathForTask,
  parseJudgmentLog,
  resolveJudgmentLogTasksDir,
  TASK_ID_PATTERN,
  type DerivedJudgment,
} from '@anytime-markdown/trail-caravan-book';
import { z } from 'zod';

import { workspacePathParam } from './workspaceParam';
import { resolveWorkspacePath } from '../dbPath';
import { evaluateCoverageGate, type CoverageGateResult } from '../doctrine/coverageGate';
import { resolveOddConfig } from '../doctrine/oddRoots';
import { readFileTyped } from '../doctrine/readFile';
import { resolveCitations, type ResolvedCitation } from '../doctrine/resolveCitations';

/**
 * What 承認の前に、代行できるかをカバレッジゲートで評価する（spec 31.trail/24 FR-JL-6〜8）。
 *
 * **DB にも log.md にも書かない。** 記録はエージェントが log.md へ `承認` を追記して終える。
 * 論点のラチェット（DCT-19）と解消済みの論点は、取り込みの遅れに左右されないよう
 * タスクの log.md を直接読んで決める（DB の取り込み結果は経由しない）。
 */
export const EvaluateDoctrineGateInputSchema = z.object({
  task_id: z
    .string()
    .regex(TASK_ID_PATTERN)
    .refine((id) => !id.includes('..'), 'task_id must not contain ..')
    .describe('Task ID (TASK-YYYYMMDD-<slug>) whose judgment log <docsRoot>/records/tasks/<task_id>/log.md this approval belongs to'),
  subject: z
    .string()
    .trim()
    .min(1)
    .describe('What approval this is for. Use the same subject you will write in the log.md 承認 entry: earlier 承認 entries with this subject drive the underspecified-points ratchet'),
  judgment: z.enum(['approve', 'reject', 'escalate']).describe('Agent judgment grounded in approved doctrine'),
  coverage: z
    .enum(['covered', 'silent', 'conflict', 'odd_out'])
    .describe('Doctrine coverage: covered / silent (no clause) / conflict (clauses disagree) / odd_out (outside ODD)'),
  citations: z
    .array(
      z.object({
        doc_path: z.string().describe('Absolute path to the doctrine document'),
        section: z.string().describe('Section heading the quote belongs to'),
        quote: z.string().describe('Verbatim quote from the document (whitespace differences tolerated)'),
      }),
    )
    .default([])
    .describe('Grounding citations. Each is resolution-checked (file exists + quote matches)'),
  target_paths: z
    .array(z.string())
    .optional()
    .describe('Absolute paths the decision affects. Omitted = ODD boundary undecidable → escalate (fail-closed)'),
  severity: z
    .enum(['low', 'medium', 'high'])
    .optional()
    .describe('Caller-declared severity. Omitted = undecidable → escalate (fail-closed)'),
  operation_kind: z
    .enum(['code_change', 'dependency_change', 'destructive_git', 'remote_push', 'production_release', 'persistent_data_write'])
    .optional()
    .describe('Operation kind. Omitted = undecidable → escalate. Everything except code_change always goes to the human'),
  underspecified_points: z
    .array(z.string())
    .optional()
    .describe(
      "Points the human's instruction does NOT determine (DCT-14). Omitted = undecidable → escalate (underspecified_unknown); pass [] to claim the instruction alone fixes the outcome. Points declared in earlier 承認 entries of the same subject in log.md cannot be dropped (they are unioned back, DCT-19); points answered there (論点: <点> → <回答>) count as resolved",
    ),
  tool_name: z
    .string()
    .min(1)
    .optional()
    .describe('MCP tool the approval covers when it is an always-irreversible tool call (informational; not stored)'),
  action_scope: z
    .string()
    .min(1)
    .optional()
    .describe('One line: what will be done to which target (informational; not stored)'),
  model_id: z.string().min(1).optional().describe('Model making the judgment. Not stored by this tool; it is echoed into howToRecord as the モデル child so the log.md entry records it'),
  workspacePath: workspacePathParam,
});

export type EvaluateDoctrineGateInput = z.infer<typeof EvaluateDoctrineGateInputSchema>;

export interface EvaluateDoctrineGateResult {
  readonly gate: CoverageGateResult;
  /** gate が delegable かつ判断が approve。true のときだけ人に聞かずに進めてよい */
  readonly canDelegate: boolean;
  readonly citations: ReadonlyArray<ResolvedCitation>;
  /** ゲートが評価した論点（今回の申告と log.md の既出論点の和集合）。未申告は null */
  readonly effectiveUnderspecifiedPoints: readonly string[] | null;
  /** log.md で回答が書かれた論点 */
  readonly resolvedPoints: readonly string[];
  /** 今回の申告から落ちていたため和集合へ戻した論点（ラチェット） */
  readonly droppedPoints: readonly string[];
  /**
   * log.md に承認が在るのに、この主題の承認が 1 件も無いときの既存の主題。主題の書き違いでラチェットが
   * 効いていないことに気づくためのもの。一致する承認があるか、承認が無ければ空
   */
  readonly knownSubjects: readonly string[];
  readonly logPath: string | null;
  readonly logFound: boolean;
  /** log.md を読めなかった理由（不在以外）。読めたか不在なら null */
  readonly logError: string | null;
  /** log.md へ追記する `承認` 項目の雛形 */
  readonly howToRecord: string;
}

type LogRead = { readonly kind: 'ok'; readonly text: string } | { readonly kind: 'missing' } | { readonly kind: 'error'; readonly reason: string };

function readLog(logPath: string): LogRead {
  try {
    return { kind: 'ok', text: fs.readFileSync(logPath, 'utf8') };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    const reason = err instanceof Error ? err.message : String(err);
    console.error(`[${new Date().toISOString()}] [WARN] [mcp-trail] evaluate_doctrine_gate: failed to read ${logPath}: ${reason}`);
    return { kind: 'error', reason };
  }
}

/** 引用先の文書を読む。読めなければ null（引用の「解決不能」として結果に出る）。不在以外は原因をログに残す。 */
function readTextFile(path: string): string | null {
  try {
    return fs.readFileSync(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      const reason = err instanceof Error ? err.message : String(err);
      console.error(`[${new Date().toISOString()}] [WARN] [mcp-trail] evaluate_doctrine_gate: failed to read cited document ${path}: ${reason}`);
    }
    return null;
  }
}

interface PreviousApprovals {
  readonly judgment: DerivedJudgment | undefined;
  readonly knownSubjects: readonly string[];
}

function previousApprovals(text: string, logPath: string, subject: string): PreviousApprovals {
  const judgments = deriveJudgmentLog(parseJudgmentLog(text, logPath), { indexSummary: null })?.judgments ?? [];
  const judgment = judgments.find((j) => j.subject === subject);
  return { judgment, knownSubjects: judgment === undefined ? judgments.map((j) => j.subject) : [] };
}

interface PointState {
  readonly effective: readonly string[] | null;
  readonly resolved: readonly string[];
  readonly dropped: readonly string[];
}

/** DCT-19: 既出の論点は消せない（和集合）。回答のある論点は解消済み。 */
function ratchetPoints(declared: readonly string[] | undefined, previous: DerivedJudgment | undefined): PointState {
  const prior = previous?.points ?? [];
  const resolved = prior.filter((p) => p.answer !== null).map((p) => p.point);
  if (declared === undefined) return { effective: null, resolved, dropped: [] };
  const own = declared.map((p) => p.trim()).filter((p) => p !== '');
  const dropped = prior.map((p) => p.point).filter((p) => !own.includes(p));
  return { effective: [...own, ...dropped], resolved, dropped };
}

export async function handleEvaluateDoctrineGate(input: EvaluateDoctrineGateInput): Promise<EvaluateDoctrineGateResult> {
  const citations = resolveCitations(
    input.citations.map((c) => ({ docPath: c.doc_path, section: c.section, quote: c.quote })),
    readTextFile,
  );
  const workspacePath = resolveWorkspacePath(input.workspacePath).path ?? process.cwd();
  const tasksDir = resolveJudgmentLogTasksDir({
    gitRoot: workspacePath,
    onError: (claudeMd, err) =>
      console.error(`[${new Date().toISOString()}] [WARN] [mcp-trail] evaluate_doctrine_gate: failed to read docsRoot from ${claudeMd}`, err),
  });
  const logPath = judgmentLogPathForTask(tasksDir, input.task_id);
  const log: LogRead = logPath === null ? { kind: 'missing' } : readLog(logPath);
  const approvals: PreviousApprovals =
    log.kind === 'ok' && logPath !== null
      ? previousApprovals(log.text, logPath, input.subject)
      : { judgment: undefined, knownSubjects: [] };
  const previous = approvals.judgment;
  const points = ratchetPoints(input.underspecified_points, previous);
  const odd = resolveOddConfig({ workspacePath, homeDir: os.homedir(), readFile: readFileTyped });
  const gate = evaluateCoverageGate({
    coverage: input.coverage,
    taskLogFound: log.kind === 'ok',
    citations,
    targetPaths: input.target_paths,
    severity: input.severity,
    operationKind: input.operation_kind,
    underspecifiedPoints: points.effective ?? undefined,
    resolvedPoints: points.resolved,
    odd,
  });
  const canDelegate = gate.verdict === 'delegable' && input.judgment === 'approve';
  return {
    gate,
    canDelegate,
    citations,
    effectiveUnderspecifiedPoints: points.effective,
    resolvedPoints: points.resolved,
    droppedPoints: points.dropped,
    knownSubjects: approvals.knownSubjects,
    logPath,
    logFound: log.kind === 'ok',
    logError: log.kind === 'error' ? log.reason : null,
    howToRecord: buildHowToRecord({ input, gate, canDelegate, points, previous, logPath }),
  };
}

const JUDGMENT_WORDS = { approve: '承認', reject: '差し戻し', escalate: 'エスカレート' } as const;
const COVERAGE_WORDS = { covered: '網羅', silent: '沈黙', conflict: '矛盾', odd_out: 'ODD 外' } as const;

interface HowToRecordInput {
  readonly input: EvaluateDoctrineGateInput;
  readonly gate: CoverageGateResult;
  readonly canDelegate: boolean;
  readonly points: PointState;
  readonly previous: DerivedJudgment | undefined;
  readonly logPath: string | null;
}

/** 成果物版の雛形。対象を申告していれば対象ごとに 1 行、無ければ 1 行の雛形。 */
function artifactVersionLines(targetPaths: readonly string[] | undefined): string[] {
  const version = '<コミット SHA | sha256:<先頭 12 桁>>';
  if (targetPaths === undefined || targetPaths.length === 0) return [`  - 成果物版: <絶対パス>@${version}`];
  return targetPaths.map((p) => `  - 成果物版: ${p}@${version}`);
}

/** 判断ログ定義書 §4 の書式で、追記する `承認` 項目の雛形を組み立てる。 */
function buildHowToRecord(h: HowToRecordInput): string {
  const { input, gate, canDelegate, points } = h;
  const answers = new Map((h.previous?.points ?? []).map((p) => [p.point, p.answer]));
  const lines = [
    canDelegate
      ? `- 承認: ${input.subject}（代行: 承認）。<理由>`
      : `- 承認: ${input.subject}（人: <承認 | 修正して承認 | 差し戻し>）。<人の理由>`,
    `  - エージェント判断: ${JUDGMENT_WORDS[input.judgment]} / ${COVERAGE_WORDS[input.coverage]}`,
    `  - ゲート: ${gate.verdict === 'delegable' ? 'delegable' : `escalate（${gate.reasons.join(', ')}）`}`,
    ...(input.severity === undefined ? [] : [`  - 重大度: ${input.severity}`]),
    ...(input.operation_kind === undefined ? [] : [`  - 操作: ${input.operation_kind}`]),
    ...(input.target_paths === undefined || input.target_paths.length === 0 ? [] : [`  - 対象: ${input.target_paths.join(', ')}`]),
    ...(points.effective ?? []).map((p) => {
      const answer = answers.get(p) ?? null;
      return answer === null ? `  - 論点: ${p}` : `  - 論点: ${p} → ${answer}`;
    }),
    ...input.citations.map((c) => `  - 引用: ${c.doc_path} §${c.section} 「${c.quote}」`),
    ...(canDelegate ? ['  - 規範版: <文書>@<その文書を含むリポジトリの HEAD のコミット SHA>'] : []),
    // 判断の材料と成果物版は人の承認か代行かを問わず必須（欠けた代行は不成立、人の承認は missing_materials）
    '  - 根拠: <承認してよいとした根拠>',
    '  - 却下案: <代替案>。理由: <却下理由>（案ごとに 1 行。無ければ「なし」）',
    '  - 想定失敗: <起こり得る失敗と、その兆候>',
    ...artifactVersionLines(input.target_paths),
    ...(input.model_id === undefined ? [] : [`  - モデル: ${input.model_id}`]),
  ];
  const where = h.logPath ?? '<docsRoot>/records/tasks/<task_id>/log.md';
  const lead = canDelegate
    ? 'Delegable and your judgment is approve: proceed without asking the human, then append this 承認 entry'
    : 'Not delegable: ask the human, then append this 承認 entry with their decision (answers to 論点 as "論点: <点> → <回答>")';
  return `${lead} under a "## YYYY-MM-DD HH:MM 判断ログ" block (UTC) with "セッション ID: <uuid>" in ${where}:\n${lines.join('\n')}`;
}
