import { OPERATION_KINDS, type OperationKind } from '@anytime-markdown/trail-activity';

import {
  applyMaterial,
  emptyMaterials,
  hasMaterial,
  isApprovalMaterialKey,
  type MaterialsAccumulator,
  missingMaterials,
} from './approvalMaterials';
import {
  APPROVAL_MATERIAL_KEYS,
  EMERGENCY_EVENT_KINDS,
  type AgentJudgment,
  type ApprovalCitation,
  type ApprovalDecision,
  type ApprovalDetail,
  type DelegationDefect,
  type DoctrineVersion,
  type EmergencyEventKind,
  type GateSeverity,
  type JudgmentCoverage,
  type JudgmentLogChild,
  type JudgmentLogDetail,
  type JudgmentLogRawEntry,
  type JudgmentLogWarning,
  type JudgmentLogWarningKind,
  type UnderspecifiedPoint,
} from './types';

/**
 * 項目 1 件をラベルごとに解釈する純粋関数（spec 31.trail/24 §2.2・§2.3）。
 * 書式外の本文は `{ kind: 'invalid' }` と警告にし、throw しない（§4.3 fail-open）。
 * 代行の承認だけは fail-closed で、条件を満たさなければ `invalid_delegation` にする。
 */
export interface InterpretedEntry {
  readonly detail: JudgmentLogDetail;
  readonly warnings: readonly JudgmentLogWarning[];
}

/** ラベルごとに受け付ける子項目のキー。ここに無いキーは `unknown_child_key`。 */
export const CHILD_KEYS_BY_LABEL: Readonly<Record<JudgmentLogRawEntry['label'], readonly string[]>> = {
  目的: [],
  完了: [],
  承認: [
    'エージェント判断',
    'ゲート',
    '重大度',
    '操作',
    '対象',
    '論点',
    '引用',
    '規範版',
    ...APPROVAL_MATERIAL_KEYS,
    'モデル',
  ],
  決定: [],
  却下: [],
  訂正: [],
  残り: [],
  'drift 解決': [],
  レビュー対処: [],
  緊急操作: [],
  振り返り訂正: ['タグ', 'メモ'],
};

/** 本文を省けるラベル（`- 完了:` だけでも指示の完了として読む）。 */
const BODY_OPTIONAL_LABELS: ReadonlySet<string> = new Set(['完了']);

export function interpretEntry(entry: JudgmentLogRawEntry): InterpretedEntry {
  if (entry.body === '' && !BODY_OPTIONAL_LABELS.has(entry.label)) {
    return invalid(entry, `「${entry.label}」の本文が空です`);
  }
  switch (entry.label) {
    case '目的':
      return ok({ kind: 'purpose' });
    case '完了':
      return ok({ kind: 'completion' });
    case '決定':
    case '却下':
    case '訂正':
    case '残り':
      return ok({ kind: 'note', label: entry.label });
    case '承認':
      return interpretApproval(entry);
    case 'drift 解決':
      return interpretDriftResolution(entry);
    case 'レビュー対処':
      return interpretReviewAddress(entry);
    case '緊急操作':
      return interpretEmergency(entry);
    case '振り返り訂正':
      return interpretFlightReviewCorrection(entry);
    default: {
      const exhaustive: never = entry.label;
      return exhaustive;
    }
  }
}

function ok(detail: JudgmentLogDetail, warnings: readonly JudgmentLogWarning[] = []): InterpretedEntry {
  return { detail, warnings };
}

function invalid(entry: JudgmentLogRawEntry, message: string): InterpretedEntry {
  return {
    detail: { kind: 'invalid', message },
    warnings: [{ lineNo: entry.lineNo, kind: 'invalid_body', message }],
  };
}

function warning(lineNo: number, kind: JudgmentLogWarningKind, message: string): JudgmentLogWarning {
  return { lineNo, kind, message };
}

// ── 承認 ──────────────────────────────────────────────────────────

/** `<主題>（<判断者>: <結果>）。<理由>`。主題に全角括弧を含めても最初の判断者の括弧で区切る。 */
const APPROVAL_BODY = /^(.+?)（(人|代行): (承認|修正して承認|差し戻し)）(?:。(.*))?$/;

const AGENT_JUDGMENT_WORDS: Readonly<Record<string, AgentJudgment>> = {
  承認: 'approve',
  approve: 'approve',
  差し戻し: 'reject',
  reject: 'reject',
  エスカレート: 'escalate',
  escalate: 'escalate',
};

const COVERAGE_WORDS: Readonly<Record<string, JudgmentCoverage>> = {
  網羅: 'covered',
  covered: 'covered',
  沈黙: 'silent',
  silent: 'silent',
  矛盾: 'conflict',
  conflict: 'conflict',
  'ODD 外': 'odd_out',
  odd_out: 'odd_out',
};

const SEVERITIES: readonly GateSeverity[] = ['low', 'medium', 'high'];
const GATE_VALUE = /^(delegable|escalate)(?:（(.*)）)?$/;
/** パスと節名は空白を含み得る（`1. Scope` など）。区切りは最初の ` §` と、その後の最初の ` 「`。 */
const CITATION_VALUE = /^(\/.*?) §(.+?) 「(.+)」$/;
const DOCTRINE_VERSION_VALUE = /^(.+)@([0-9a-fA-F]{7,40})$/;
const POINT_ARROW = ' → ';

/** 解釈途中の子項目。1 回だけ書くキーは最初の有効値を使う。 */
interface ApprovalChildren extends MaterialsAccumulator {
  agentJudgment: AgentJudgment | null;
  coverage: JudgmentCoverage | null;
  gate: ApprovalDetail['gate'];
  severity: GateSeverity | null;
  operationKind: OperationKind | null;
  targetPaths: readonly string[] | null;
  readonly points: UnderspecifiedPoint[];
  readonly citations: ApprovalCitation[];
  readonly doctrineVersions: DoctrineVersion[];
  modelId: string | null;
}

function interpretApproval(entry: JudgmentLogRawEntry): InterpretedEntry {
  const m = APPROVAL_BODY.exec(entry.body);
  if (!m) {
    return invalid(entry, '承認の本文は「<主題>（人: 承認 | 人: 修正して承認 | 人: 差し戻し | 代行: 承認）。<理由>」です');
  }
  const [, subject, who, result, reason] = m;
  if (who === '代行' && result !== '承認') {
    return invalid(entry, `代行できるのは承認だけです（代行: ${result}）`);
  }
  const warnings: JudgmentLogWarning[] = [];
  const children = readApprovalChildren(entry.children, warnings);
  const decision = decideApproval(who === '代行', result, children);
  if (decision.kind === 'invalid_delegation') {
    warnings.push(
      warning(entry.lineNo, 'invalid_delegation', `代行の条件を満たしません（${decision.missing.join('、')}）。代行として数えません`),
    );
  } else if (decision.kind === 'human') {
    const missing = missingMaterials(children, children.targetPaths);
    if (missing.length > 0) {
      warnings.push(
        warning(entry.lineNo, 'missing_materials', `承認の材料が欠けています（${missing.join('、')}）。承認は取り込みます`),
      );
    }
  }
  return ok(
    {
      kind: 'approval',
      subject: subject.trim(),
      decision,
      reason: (reason ?? '').trim(),
      agentJudgment: children.agentJudgment,
      coverage: children.coverage,
      gate: children.gate,
      severity: children.severity,
      operationKind: children.operationKind,
      targetPaths: children.targetPaths ?? [],
      points: children.points,
      citations: children.citations,
      doctrineVersions: children.doctrineVersions,
      modelId: children.modelId,
      materials: { rationale: children.rationale, rejected: children.rejected, premortem: children.premortem },
      artifactVersions: children.artifactVersions,
    },
    warnings,
  );
}

function decideApproval(delegated: boolean, result: string, c: ApprovalChildren): ApprovalDecision {
  if (!delegated) {
    if (result === '修正して承認') return { kind: 'human', outcome: 'modified' };
    if (result === '差し戻し') return { kind: 'human', outcome: 'reject' };
    return { kind: 'human', outcome: 'approve' };
  }
  const missing = DELEGATION_RULES.filter(([, violated]) => violated(c)).map(([defect]) => defect);
  return missing.length === 0 ? { kind: 'delegated' } : { kind: 'invalid_delegation', missing };
}

/**
 * 代行の条件。必須は引用と規範版（判断ログ定義書 §4）。ほかの子項目は書かれていれば条件を検査する
 * （書かれた値が代行の条件に反するのに代行として数えると、fail-closed が崩れるため）。
 * 代行できる操作はコード変更だけ（それ以外は ODD 外で、ゲートが escalate にする）。
 */
const DELEGATION_RULES: readonly (readonly [DelegationDefect, (c: ApprovalChildren) => boolean])[] = [
  ['引用', (c) => c.citations.length === 0],
  ['規範版', (c) => c.doctrineVersions.length === 0],
  ['論点の回答', (c) => hasUnansweredPoint(c.points)],
  ['ゲート', (c) => c.gate !== null && c.gate.verdict !== 'delegable'],
  ['重大度', (c) => c.severity === 'high'],
  ['操作', (c) => c.operationKind !== null && c.operationKind !== 'code_change'],
  ['エージェント判断', (c) => c.agentJudgment !== null && c.agentJudgment !== 'approve'],
  ['カバレッジ', (c) => c.coverage === 'conflict' || c.coverage === 'odd_out'],
  // 判断の材料と成果物版は人の承認でも必須。代行では欠けた代行として数えない（fail-closed）
  ...APPROVAL_MATERIAL_KEYS.map((key) => [key, (c: ApprovalChildren) => !hasMaterial(c, key, c.targetPaths)] as const),
];

/** 回答の無い論点があるか。代行の条件「曖昧点が解消済み」に反する（導出側でも使う）。 */
export function hasUnansweredPoint(points: readonly { readonly answer: string | null }[]): boolean {
  return points.some((p) => p.answer === null);
}

function readApprovalChildren(children: readonly JudgmentLogChild[], warnings: JudgmentLogWarning[]): ApprovalChildren {
  const acc: ApprovalChildren = {
    agentJudgment: null,
    coverage: null,
    gate: null,
    severity: null,
    operationKind: null,
    targetPaths: null,
    points: [],
    citations: [],
    doctrineVersions: [],
    modelId: null,
    ...emptyMaterials(),
  };
  for (const child of children) {
    const message = applyApprovalChild(acc, child);
    if (message !== null) warnings.push(warning(child.lineNo, message.kind, message.text));
  }
  return acc;
}

type ChildProblem = { readonly kind: JudgmentLogWarningKind; readonly text: string } | null;

function badValue(child: JudgmentLogChild, expected: string): ChildProblem {
  return { kind: 'invalid_child_value', text: `「${child.key}」の値「${child.value}」は ${expected} ではありません` };
}

/** 1 回だけ書くキーの重複を判定する。既に有効値があれば duplicate_child。 */
function duplicate(child: JudgmentLogChild, current: unknown): ChildProblem {
  return current === null ? null : { kind: 'duplicate_child', text: `「${child.key}」が 2 回あります。最初の値を使います` };
}

function applyApprovalChild(acc: ApprovalChildren, child: JudgmentLogChild): ChildProblem {
  switch (child.key) {
    case 'エージェント判断':
      return applyAgentJudgment(acc, child);
    case 'ゲート':
      return applyGate(acc, child);
    case '重大度':
      return applySeverity(acc, child);
    case '操作':
      return applyOperation(acc, child);
    case '対象': {
      const dup = duplicate(child, acc.targetPaths);
      if (dup) return dup;
      acc.targetPaths = splitList(child.value);
      return null;
    }
    case '論点':
      acc.points.push(parsePoint(child.value));
      return null;
    case '引用':
      return applyCitation(acc, child);
    case '規範版':
      return applyDoctrineVersion(acc, child);
    case 'モデル': {
      const dup = duplicate(child, acc.modelId);
      if (dup) return dup;
      if (child.value === '') return badValue(child, 'モデル ID（例: claude-opus-5-5）');
      acc.modelId = child.value;
      return null;
    }
    default:
      if (isApprovalMaterialKey(child.key)) return applyMaterial(acc, child, child.key);
      return { kind: 'unknown_child_key', text: `承認は子項目「${child.key}」を取りません` };
  }
}

function applyAgentJudgment(acc: ApprovalChildren, child: JudgmentLogChild): ChildProblem {
  const parts = child.value.split('/').map((s) => s.trim());
  const judgment = parts.length === 2 ? AGENT_JUDGMENT_WORDS[parts[0]] : undefined;
  const coverage = parts.length === 2 ? COVERAGE_WORDS[parts[1]] : undefined;
  if (judgment === undefined || coverage === undefined) return badValue(child, '「<判断> / <カバレッジ>」');
  const dup = duplicate(child, acc.agentJudgment);
  if (dup) return dup;
  acc.agentJudgment = judgment;
  acc.coverage = coverage;
  return null;
}

function applyGate(acc: ApprovalChildren, child: JudgmentLogChild): ChildProblem {
  const m = GATE_VALUE.exec(child.value);
  if (!m) return badValue(child, '「delegable」か「escalate（<理由>）」');
  const dup = duplicate(child, acc.gate);
  if (dup) return dup;
  const verdict = m[1] === 'delegable' ? 'delegable' : 'escalate';
  acc.gate = { verdict, reasons: m[2] === undefined ? [] : splitList(m[2]) };
  return null;
}

function applySeverity(acc: ApprovalChildren, child: JudgmentLogChild): ChildProblem {
  const severity = SEVERITIES.find((s) => s === child.value);
  if (severity === undefined) return badValue(child, SEVERITIES.join(' / '));
  const dup = duplicate(child, acc.severity);
  if (dup) return dup;
  acc.severity = severity;
  return null;
}

function applyOperation(acc: ApprovalChildren, child: JudgmentLogChild): ChildProblem {
  const kind = OPERATION_KINDS.find((k) => k === child.value);
  if (kind === undefined) return badValue(child, `操作種別（${OPERATION_KINDS.join(' / ')}）`);
  const dup = duplicate(child, acc.operationKind);
  if (dup) return dup;
  acc.operationKind = kind;
  return null;
}

function applyCitation(acc: ApprovalChildren, child: JudgmentLogChild): ChildProblem {
  const m = CITATION_VALUE.exec(child.value);
  if (!m) return badValue(child, '「<絶対パス> §<節> 「<逐語>」」');
  acc.citations.push({ path: m[1], section: m[2], quote: m[3] });
  return null;
}

function applyDoctrineVersion(acc: ApprovalChildren, child: JudgmentLogChild): ChildProblem {
  const m = DOCTRINE_VERSION_VALUE.exec(child.value);
  if (!m) return badValue(child, '「<文書>@<コミット SHA>」');
  acc.doctrineVersions.push({ document: m[1].trim(), commitSha: m[2].toLowerCase() });
  return null;
}

function parsePoint(value: string): UnderspecifiedPoint {
  const i = value.indexOf(POINT_ARROW);
  if (i < 0) return { point: value.trim(), answer: null };
  const answer = value.slice(i + POINT_ARROW.length).trim();
  return { point: value.slice(0, i).trim(), answer: answer === '' ? null : answer };
}

/** カンマ（半角・全角・読点）区切りのリスト。空要素は捨てる。 */
function splitList(value: string): string[] {
  return value
    .split(/[,，、]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

// ── drift 解決・レビュー対処・緊急操作・振り返り訂正 ─────────────────────

const DRIFT_BODY = /^#(\S+) (是正|逸脱受容)。理由: (.+)$/;
const REVIEW_ADDRESS_BODY = /^#(\S+) → ([0-9a-fA-F]{7,40})$/;
const EMERGENCY_BODY = /^(\S+) (\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?Z?)。理由: (.+)$/;
const FLIGHT_REVIEW_BODY = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}) 結果=(success|partial|failed)$/;

const FLIGHT_OUTCOMES = { success: 'achieved', partial: 'partial', failed: 'unachieved' } as const;

function interpretDriftResolution(entry: JudgmentLogRawEntry): InterpretedEntry {
  const m = DRIFT_BODY.exec(entry.body);
  if (!m) return invalid(entry, 'drift 解決の本文は「#<drift ID> <是正 | 逸脱受容>。理由: <理由>」です');
  return ok({
    kind: 'drift_resolution',
    driftId: m[1],
    resolutionKind: m[2] === '是正' ? 'fixed' : 'accepted_deviation',
    reason: m[3].trim(),
  });
}

function interpretReviewAddress(entry: JudgmentLogRawEntry): InterpretedEntry {
  const m = REVIEW_ADDRESS_BODY.exec(entry.body);
  if (!m) return invalid(entry, 'レビュー対処の本文は「#<finding ID> → <コミット SHA>」です');
  return ok({ kind: 'review_address', findingId: m[1], commitSha: m[2].toLowerCase() });
}

function interpretEmergency(entry: JudgmentLogRawEntry): InterpretedEntry {
  const m = EMERGENCY_BODY.exec(entry.body);
  const event = m ? EMERGENCY_EVENT_KINDS.find((k): k is EmergencyEventKind => k === m[1]) : undefined;
  const occurredAt = m ? toUtcIso(m[2]) : null;
  if (!m || event === undefined || occurredAt === null) {
    return invalid(entry, `緊急操作の本文は「<イベント（${EMERGENCY_EVENT_KINDS.join(' / ')}）> <UTC 時刻>。理由: <理由>」です`);
  }
  return ok({ kind: 'emergency', event, occurredAt, reason: m[3].trim() });
}

function interpretFlightReviewCorrection(entry: JudgmentLogRawEntry): InterpretedEntry {
  const m = FLIGHT_REVIEW_BODY.exec(entry.body);
  if (!m) return invalid(entry, '振り返り訂正の本文は「<セッション ID> 結果=<success | partial | failed>」です');
  const outcomeKey = m[2] === 'success' || m[2] === 'partial' ? m[2] : 'failed';
  const warnings: JudgmentLogWarning[] = [];
  let tags: readonly string[] | null = null;
  let notes: string | null = null;
  for (const child of entry.children) {
    if (child.key === 'タグ' && tags === null) tags = splitList(child.value);
    else if (child.key === 'メモ' && notes === null) notes = child.value;
    else if (child.key === 'タグ' || child.key === 'メモ') {
      warnings.push(warning(child.lineNo, 'duplicate_child', `「${child.key}」が 2 回あります。最初の値を使います`));
    } else {
      warnings.push(warning(child.lineNo, 'unknown_child_key', `振り返り訂正は子項目「${child.key}」を取りません`));
    }
  }
  return ok(
    {
      kind: 'flight_review_correction',
      sessionId: m[1].toLowerCase(),
      outcome: FLIGHT_OUTCOMES[outcomeKey],
      tags: tags ?? [],
      notes,
    },
    warnings,
  );
}

/**
 * `YYYY-MM-DD HH:MM`（UTC・見出しと同じ形）または ISO 8601（Z 付き）を、ミリ秒付きの
 * ISO 8601 へ揃える。実在しない日時（13 月など）は null。タイムゾーンのオフセットは受け付けない。
 */
export function toUtcIso(text: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{3}))?)?Z?$/.exec(text);
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '00', ms = '000'] = m;
  // 空白区切り（見出しの形）は Z を書かない。T 区切りは Z を必須にする（ローカル時刻の混入を防ぐ）
  if (text.includes('T') && !text.endsWith('Z')) return null;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}.${ms}Z`;
  const date = new Date(iso);
  return !Number.isNaN(date.getTime()) && date.toISOString() === iso ? iso : null;
}
