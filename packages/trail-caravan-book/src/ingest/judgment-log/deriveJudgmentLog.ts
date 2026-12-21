import { hasUnansweredPoint } from './interpretEntry';
import type {
  AgentJudgment,
  ApprovalCitation,
  ApprovalDetail,
  ApprovalMaterials,
  ArtifactVersion,
  DoctrineVersion,
  GateSeverity,
  JudgmentCoverage,
  JudgmentLogBlock,
  JudgmentLogEntry,
  JudgmentLogWarning,
  ParsedJudgmentLog,
} from './types';

/**
 * 解析済みの判断ログ 1 ファイルから、取り込み先の行を組み立てる純粋関数（spec 31.trail/24 §1・FR-JL-2〜4）。
 * DB は触らない。書き込みは pipeline/judgmentLog/applyJudgmentLogFile が行う。
 *
 * ファイル全体から毎回作り直す（log.md は追記のみで、訂正も追記で表すため）。同じ対象への記入が
 * 複数ある場合は後のブロックが勝つ。例外は承認の論点で、後のブロックで書き落としても消えない（ラチェット）。
 */
export interface DerivedEntryRow {
  readonly sessionId: string;
  readonly entryAt: string;
  readonly label: JudgmentLogEntry['label'];
  readonly body: string;
  readonly childrenJson: string;
  readonly lineNo: number;
}

export interface DerivedInstruction {
  /** タスク ID（＝指示 ID） */
  readonly id: string;
  readonly summary: string;
  readonly originSessionId: string;
  readonly startedAt: string;
  readonly closedAt: string | null;
}

export interface DerivedInstructionSession {
  readonly sessionId: string;
  /** 1 始まり。ログに最初に現れた順 */
  readonly sequence: number;
  readonly declaredAt: string;
}

export type DerivedDecision =
  | { readonly kind: 'human'; readonly outcome: 'approve' | 'modified' | 'reject'; readonly decidedAt: string }
  | { readonly kind: 'delegated'; readonly delegatedAt: string }
  /** 条件を欠いた代行。人の判断も代行も無い「判断待ち」として残す（fail-closed。§4.3） */
  | { readonly kind: 'invalid_delegation' };

export interface DerivedPoint {
  readonly point: string;
  readonly answer: string | null;
  /** 回答が最初に書かれたブロックの時刻。回答が無ければ null */
  readonly answeredAt: string | null;
}

export interface DerivedJudgment {
  readonly sessionId: string;
  readonly subject: string;
  /** エージェント判断の子項目が無い承認は、人へ聞いた（escalate / silent）として扱う */
  readonly agentJudgment: AgentJudgment;
  readonly coverage: JudgmentCoverage;
  readonly agentJudgmentStated: boolean;
  readonly decision: DerivedDecision;
  readonly reason: string;
  readonly judgedAt: string;
  readonly gate: ApprovalDetail['gate'];
  readonly severity: GateSeverity | null;
  readonly operationKind: string | null;
  readonly targetPaths: readonly string[];
  readonly points: readonly DerivedPoint[];
  readonly citations: readonly ApprovalCitation[];
  readonly doctrineVersions: readonly DoctrineVersion[];
  readonly modelId: string | null;
  /** 判断の材料（根拠・却下案・想定失敗）。最新の承認の項目だけを使う（論点と違いラチェットしない） */
  readonly materials: ApprovalMaterials;
  readonly artifactVersions: readonly ArtifactVersion[];
  readonly lineNo: number;
}

export interface DerivedDriftResolution {
  readonly driftId: string;
  readonly kind: 'fixed' | 'accepted_deviation';
  readonly note: string;
  /** 記入したブロックの見出しの時刻（分単位） */
  readonly resolvedAt: string;
  readonly lineNo: number;
}

export interface DerivedReviewAddress {
  readonly findingId: string;
  readonly commitSha: string;
  readonly addressedAt: string;
  readonly lineNo: number;
}

export interface DerivedFlightCorrection {
  readonly sessionId: string;
  readonly outcome: 'achieved' | 'partial' | 'unachieved';
  readonly tags: readonly string[];
  readonly notes: string | null;
  readonly lineNo: number;
}

export interface JudgmentLogDerivation {
  readonly taskId: string;
  readonly entries: readonly DerivedEntryRow[];
  /** ブロックが 1 つも無ければ null（指示を作らない） */
  readonly instruction: DerivedInstruction | null;
  readonly sessions: readonly DerivedInstructionSession[];
  readonly judgments: readonly DerivedJudgment[];
  readonly driftResolutions: readonly DerivedDriftResolution[];
  readonly reviewAddresses: readonly DerivedReviewAddress[];
  readonly flightCorrections: readonly DerivedFlightCorrection[];
  /** ブロックをまたいで初めて分かる問題（引き継いだ未回答の論点による代行の不成立）。項目単位の警告は parsed 側 */
  readonly warnings: readonly JudgmentLogWarning[];
}

export interface DeriveJudgmentLogOptions {
  /** `目的` が無いときの summary（index.md の行の説明。FR-JL-4）。無ければ null */
  readonly indexSummary: string | null;
}

/** タスク ID が取れないログは導出しない（指示 ID が決まらない）。呼び出し側は警告だけを残す。 */
export function deriveJudgmentLog(
  parsed: ParsedJudgmentLog,
  options: DeriveJudgmentLogOptions,
): JudgmentLogDerivation | null {
  if (parsed.taskId === null) return null;
  const acc = new DerivationAccumulator();
  for (const block of parsed.blocks) acc.addBlock(block);
  const warnings: JudgmentLogWarning[] = [];
  const judgments = [...acc.judgments.values()].map((draft) => finishJudgment(draft, warnings));
  return {
    taskId: parsed.taskId,
    entries: acc.entries,
    instruction: acc.instruction(parsed.taskId, options.indexSummary),
    sessions: acc.sessions(),
    judgments,
    driftResolutions: [...acc.drifts.values()],
    reviewAddresses: [...acc.reviews.values()],
    flightCorrections: [...acc.flights.values()],
    warnings,
  };
}

interface JudgmentDraft {
  latest: { readonly block: JudgmentLogBlock; readonly entry: JudgmentLogEntry; readonly detail: ApprovalDetail };
  /** 論点の和集合。挿入順を保つ */
  readonly points: Map<string, { answer: string | null; answeredAt: string | null }>;
}

class DerivationAccumulator {
  readonly entries: DerivedEntryRow[] = [];
  readonly judgments = new Map<string, JudgmentDraft>();
  readonly drifts = new Map<string, DerivedDriftResolution>();
  readonly reviews = new Map<string, DerivedReviewAddress>();
  readonly flights = new Map<string, DerivedFlightCorrection>();
  private readonly sessionOrder = new Map<string, string>();
  private first: JudgmentLogBlock | null = null;
  private purpose: string | null = null;
  private closedAt: string | null = null;

  addBlock(block: JudgmentLogBlock): void {
    this.first ??= block;
    if (!this.sessionOrder.has(block.sessionId)) this.sessionOrder.set(block.sessionId, block.headingAt);
    for (const entry of block.entries) {
      this.entries.push({
        sessionId: block.sessionId,
        entryAt: block.headingAt,
        label: entry.label,
        body: entry.body,
        childrenJson: JSON.stringify(entry.children),
        lineNo: entry.lineNo,
      });
      this.addEntry(block, entry);
    }
  }

  private addEntry(block: JudgmentLogBlock, entry: JudgmentLogEntry): void {
    const detail = entry.detail;
    switch (detail.kind) {
      case 'purpose':
        // 「タスクの最初のブロックに 1 回だけ」。2 回目以降は訂正とみなさず、最初の要約を使う
        this.purpose ??= entry.body;
        return;
      case 'completion':
        this.closedAt = block.headingAt;
        return;
      case 'approval':
        this.addApproval(block, entry, detail);
        return;
      case 'drift_resolution':
        this.drifts.set(detail.driftId, {
          driftId: detail.driftId,
          kind: detail.resolutionKind,
          note: detail.reason,
          resolvedAt: block.headingAt,
          lineNo: entry.lineNo,
        });
        return;
      case 'review_address':
        this.reviews.set(detail.findingId, {
          findingId: detail.findingId,
          commitSha: detail.commitSha,
          addressedAt: block.headingAt,
          lineNo: entry.lineNo,
        });
        return;
      case 'flight_review_correction':
        this.flights.set(detail.sessionId, {
          sessionId: detail.sessionId,
          outcome: detail.outcome,
          tags: detail.tags,
          notes: detail.notes,
          lineNo: entry.lineNo,
        });
        return;
      case 'note':
      case 'emergency':
      case 'invalid':
        // 決定・却下・訂正・残り・緊急操作は項目表だけに入る。緊急操作の理由は activity.db にあり、
        // この DB からは書けないので、読み手が項目表から引く（query/judgmentLogEmergencyReasons）
        return;
      default: {
        const exhaustive: never = detail;
        return exhaustive;
      }
    }
  }

  private addApproval(block: JudgmentLogBlock, entry: JudgmentLogEntry, detail: ApprovalDetail): void {
    const draft = this.judgments.get(detail.subject);
    const points = draft?.points ?? new Map<string, { answer: string | null; answeredAt: string | null }>();
    for (const p of detail.points) {
      const known = points.get(p.point);
      if (known === undefined) {
        points.set(p.point, { answer: p.answer, answeredAt: p.answer === null ? null : block.headingAt });
      } else if (p.answer !== null && p.answer !== known.answer) {
        // 回答の書き直しは後が勝つ。回答の無い再掲は既存の回答を消さない
        known.answer = p.answer;
        known.answeredAt ??= block.headingAt;
      }
    }
    this.judgments.set(detail.subject, { latest: { block, entry, detail }, points });
  }

  instruction(taskId: string, indexSummary: string | null): DerivedInstruction | null {
    if (this.first === null) return null;
    return {
      id: taskId,
      summary: this.purpose ?? indexSummary ?? '',
      originSessionId: this.first.sessionId,
      startedAt: this.first.headingAt,
      closedAt: this.closedAt,
    };
  }

  sessions(): DerivedInstructionSession[] {
    return [...this.sessionOrder.entries()].map(([sessionId, declaredAt], i) => ({
      sessionId,
      sequence: i + 1,
      declaredAt,
    }));
  }
}

/**
 * 最新の承認から判断の行を作る。代行の可否は最新の項目だけでなく、引き継いだ論点の和集合でも確かめる。
 * 前のブロックの未回答の論点を最新の項目が書き落としても、曖昧点は解消していないため（fail-closed）。
 */
function finishJudgment(draft: JudgmentDraft, warnings: JudgmentLogWarning[]): DerivedJudgment {
  const { block, entry, detail } = draft.latest;
  const points = [...draft.points.entries()].map(([point, v]) => ({ point, answer: v.answer, answeredAt: v.answeredAt }));
  let decision = toDecision(detail, block.headingAt);
  if (decision.kind === 'delegated' && hasUnansweredPoint(points)) {
    decision = { kind: 'invalid_delegation' };
    const open = points.filter((p) => p.answer === null).map((p) => p.point);
    warnings.push({
      lineNo: entry.lineNo,
      kind: 'invalid_delegation',
      message: `代行の条件を満たしません（前の記入の論点に回答がありません: ${open.join('、')}）。代行として数えません`,
    });
  }
  return {
    sessionId: block.sessionId,
    subject: detail.subject,
    agentJudgment: detail.agentJudgment ?? 'escalate',
    coverage: detail.coverage ?? 'silent',
    agentJudgmentStated: detail.agentJudgment !== null,
    decision,
    reason: detail.reason,
    judgedAt: block.headingAt,
    gate: detail.gate,
    severity: detail.severity,
    operationKind: detail.operationKind,
    targetPaths: detail.targetPaths,
    points,
    citations: detail.citations,
    doctrineVersions: detail.doctrineVersions,
    modelId: detail.modelId,
    materials: detail.materials,
    artifactVersions: detail.artifactVersions,
    lineNo: entry.lineNo,
  };
}

function toDecision(detail: ApprovalDetail, at: string): DerivedDecision {
  switch (detail.decision.kind) {
    case 'human':
      return { kind: 'human', outcome: detail.decision.outcome, decidedAt: at };
    case 'delegated':
      return { kind: 'delegated', delegatedAt: at };
    case 'invalid_delegation':
      return { kind: 'invalid_delegation' };
    default: {
      const exhaustive: never = detail.decision;
      return exhaustive;
    }
  }
}

/** index.md の `- [<タスク ID>](<タスク ID>/log.md): <説明>` からタスク ID → 説明を作る。 */
export function parseTaskIndex(markdown: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^- \[(TASK-\d{8}-[^\]]+)\]\([^)]*\):\s*(.+)$/.exec(line.trimEnd());
    if (m) map.set(m[1], m[2].trim());
  }
  return map;
}
