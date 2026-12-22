import * as path from 'node:path';

import { entityId } from '../../canonical/entityId';
import type { CaravanDbConnection } from '../../db/connection/types';
import type {
  DerivedDriftResolution,
  DerivedFlightCorrection,
  DerivedJudgment,
  DerivedReviewAddress,
  JudgmentLogDerivation,
} from '../../ingest/judgment-log/deriveJudgmentLog';
import { resolveJudgmentLogCitations } from '../../ingest/judgment-log/resolveJudgmentLogCitations';
import type { CaravanLogger } from '../../logger';
import { addressesEdgeId } from './clearJudgmentLogDerivedRows';

/** 導出の途中で見つかった、取り込めなかった参照（caravan_failed_items へ積む）。 */
export interface DerivationIssue {
  readonly lineNo: number;
  readonly reason:
    | 'unknown_drift'
    | 'unknown_finding'
    | 'unknown_flight_session'
    | 'finding_already_addressed'
    | 'owned_by_other_log';
  readonly message: string;
  /** true なら次の回にハッシュが同じでも読み直す（参照先が後から現れ得る） */
  readonly retry: boolean;
}

export interface InsertContext {
  readonly db: CaravanDbConnection;
  readonly sourcePath: string;
  readonly tables: ReadonlySet<string>;
  readonly now: string;
  /** 指示の workspace_path（取り込みを実行しているワークスペース） */
  readonly workspacePath: string;
  readonly readDoc: (docPath: string) => string | null;
  readonly logger: CaravanLogger;
}

export interface InsertResult {
  readonly entriesInserted: number;
  readonly issues: readonly DerivationIssue[];
  /** 書き込み先のテーブルがまだ無いため入れられなかった導出の数 */
  readonly missingTargets: number;
}

/** 消した後の空の状態へ、ファイル全体から導出した行を入れる（FR-JL-2 の後半）。 */
export function insertJudgmentLogDerivedRows(ctx: InsertContext, d: JudgmentLogDerivation): InsertResult {
  const issues: DerivationIssue[] = [];
  let missingTargets = 0;
  const need = (table: string, count: number): boolean => {
    if (ctx.tables.has(table)) return true;
    missingTargets += count > 0 ? 1 : 0;
    return false;
  };

  for (const e of d.entries) {
    ctx.db.run(
      `INSERT INTO caravan_judgment_log_entries
         (task_id, session_id, entry_at, label, body, children_json, source_path, line_no, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [d.taskId, e.sessionId, e.entryAt, e.label, e.body, e.childrenJson, ctx.sourcePath, e.lineNo, ctx.now],
    );
  }

  if (d.instruction !== null && need('caravan_instructions', 1)) {
    insertInstruction(ctx, d, issues);
    if (need('caravan_instruction_sessions', d.sessions.length)) insertSessions(ctx, d, issues);
  }
  if (d.judgments.length > 0 && need('caravan_doctrine_judgments', 1)) {
    const withPoints = ctx.tables.has('caravan_doctrine_point_resolutions');
    for (const j of d.judgments) insertJudgment(ctx, d.taskId, j, withPoints, issues);
  }
  for (const r of d.driftResolutions) applyDriftResolution(ctx, r, issues);
  for (const r of d.reviewAddresses) applyReviewAddress(ctx, r, issues);
  if (d.flightCorrections.length > 0 && need('caravan_flight_reviews', 1)) {
    for (const c of d.flightCorrections) applyFlightCorrection(ctx, c, issues);
  }
  return { entriesInserted: d.entries.length, issues, missingTargets };
}

function changes(db: CaravanDbConnection): number {
  return Number(db.exec('SELECT changes()')[0]?.values?.[0]?.[0] ?? 0);
}

function ownedByOther(lineNo: number, what: string): DerivationIssue {
  return {
    lineNo,
    reason: 'owned_by_other_log',
    message: `${what} は別の log.md から取り込み済みのため、このファイルからは入れません`,
    retry: false,
  };
}

/**
 * 指示。同じ ID の行が MCP 由来（source_path IS NULL）なら引き取って上書きする（log.md が正。§1）。
 * 別の log.md 由来なら触らない（ON CONFLICT ... WHERE が偽で changes() = 0 になる）。
 */
function insertInstruction(ctx: InsertContext, d: JudgmentLogDerivation, issues: DerivationIssue[]): void {
  const i = d.instruction;
  if (i === null) return;
  ctx.db.run(
    `INSERT INTO caravan_instructions
       (id, workspace_path, workspace_name, summary, origin_prompt, origin_session_id,
        started_at, closed_at, created_at, updated_at, source_path)
     VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       workspace_path = excluded.workspace_path, workspace_name = excluded.workspace_name,
       summary = excluded.summary, origin_prompt = '', origin_session_id = excluded.origin_session_id,
       started_at = excluded.started_at, closed_at = excluded.closed_at,
       updated_at = excluded.updated_at, source_path = excluded.source_path
     WHERE caravan_instructions.source_path IS NULL`,
    [
      i.id, ctx.workspacePath, path.basename(ctx.workspacePath), i.summary, i.originSessionId,
      i.startedAt, i.closedAt, ctx.now, ctx.now, ctx.sourcePath,
    ],
  );
  if (changes(ctx.db) === 0) issues.push(ownedByOther(1, `指示 ${i.id}`));
}

/**
 * 指示とセッションの対応。1 セッションは 1 指示にしか属さない（PK）。MCP 由来の対応は引き取り、
 * 別の log.md が持つ対応は残す（先に取り込んだ側が勝つ。所属替えを後勝ちにすると、
 * 取り込み順でどちらの指示に属するかが揺れ、片方を読み直すたびに入れ替わるため）。
 */
function insertSessions(ctx: InsertContext, d: JudgmentLogDerivation, issues: DerivationIssue[]): void {
  for (const s of d.sessions) {
    ctx.db.run(
      `INSERT INTO caravan_instruction_sessions (session_id, instruction_id, sequence, declared_at, source_path)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         instruction_id = excluded.instruction_id, sequence = excluded.sequence,
         declared_at = excluded.declared_at, source_path = excluded.source_path
       WHERE caravan_instruction_sessions.source_path IS NULL`,
      [s.sessionId, d.taskId, s.sequence, s.declaredAt, ctx.sourcePath],
    );
    if (changes(ctx.db) === 0) issues.push(ownedByOther(1, `セッション ${s.sessionId} の指示への対応`));
  }
}

function decisionColumns(j: DerivedJudgment): {
  humanDecision: string | null;
  decidedAt: string | null;
  delegatedAt: string | null;
  humanReason: string | null;
} {
  switch (j.decision.kind) {
    case 'human':
      return { humanDecision: j.decision.outcome, decidedAt: j.decision.decidedAt, delegatedAt: null, humanReason: j.reason || null };
    case 'delegated':
      return { humanDecision: null, decidedAt: null, delegatedAt: j.decision.delegatedAt, humanReason: null };
    case 'invalid_delegation':
      // 代行に数えず、人の判断も入れない。get_doctrine_agreement では pending（判断待ち）に入る
      return { humanDecision: null, decidedAt: null, delegatedAt: null, humanReason: null };
    default: {
      const exhaustive: never = j.decision;
      return exhaustive;
    }
  }
}

function insertJudgment(
  ctx: InsertContext,
  taskId: string,
  j: DerivedJudgment,
  withPoints: boolean,
  issues: DerivationIssue[],
): void {
  const citations = resolveJudgmentLogCitations(j.citations, ctx.readDoc);
  const dec = decisionColumns(j);
  const gateInputs = {
    target_paths: j.targetPaths.length > 0 ? j.targetPaths : null,
    severity: j.severity,
    operation_kind: j.operationKind,
    underspecified_points: j.points.map((p) => p.point),
  };
  const doctrineVersions = j.doctrineVersions.map((v) => ({ doc_path: v.document, commit_sha: v.commitSha }));
  ctx.db.run(
    `INSERT INTO caravan_doctrine_judgments (
       session_id, subject, agent_judgment, coverage, citations_json, citation_count, resolved_count,
       human_decision, judged_at, decided_at, created_at, updated_at, gate_verdict, gate_reasons_json,
       delegated_at, underspecified_points_json, instruction_id, gate_inputs_json, doctrine_versions_json,
       human_reason, source_path, model_id, materials_json, artifact_versions_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id, subject) DO UPDATE SET
       agent_judgment = excluded.agent_judgment, coverage = excluded.coverage,
       citations_json = excluded.citations_json, citation_count = excluded.citation_count,
       resolved_count = excluded.resolved_count, human_decision = excluded.human_decision,
       judged_at = excluded.judged_at, decided_at = excluded.decided_at, updated_at = excluded.updated_at,
       gate_verdict = excluded.gate_verdict, gate_reasons_json = excluded.gate_reasons_json,
       delegated_at = excluded.delegated_at, underspecified_points_json = excluded.underspecified_points_json,
       instruction_id = excluded.instruction_id, tool_name = NULL, action_scope = NULL,
       gate_inputs_json = excluded.gate_inputs_json, model_id = excluded.model_id,
       doctrine_versions_json = excluded.doctrine_versions_json, human_reason = excluded.human_reason,
       human_premises_json = NULL, source_path = excluded.source_path,
       materials_json = excluded.materials_json, artifact_versions_json = excluded.artifact_versions_json
     WHERE caravan_doctrine_judgments.source_path IS NULL`,
    [
      j.sessionId, j.subject, j.agentJudgment, j.coverage, JSON.stringify(citations), citations.length,
      citations.filter((c) => c.resolved).length, dec.humanDecision, j.judgedAt, dec.decidedAt, ctx.now, ctx.now,
      j.gate?.verdict ?? null, j.gate === null ? null : JSON.stringify(j.gate.reasons), dec.delegatedAt,
      JSON.stringify(j.points.map((p) => p.point)), taskId, JSON.stringify(gateInputs),
      doctrineVersions.length > 0 ? JSON.stringify(doctrineVersions) : null, dec.humanReason, ctx.sourcePath, j.modelId,
      materialsJson(j), j.artifactVersions.length > 0 ? JSON.stringify(j.artifactVersions) : null,
    ],
  );
  if (changes(ctx.db) === 0) {
    issues.push(ownedByOther(j.lineNo, `承認「${j.subject}」（セッション ${j.sessionId}）`));
    return;
  }
  if (!withPoints) return;
  const row = ctx.db.exec(`SELECT id FROM caravan_doctrine_judgments WHERE session_id = ? AND subject = ?`, [
    j.sessionId,
    j.subject,
  ])[0]?.values?.[0];
  const judgmentId = Number(row?.[0]);
  // 引き取った MCP 由来の行に付いていた回答は、log.md の回答で置き換える
  ctx.db.run(`DELETE FROM caravan_doctrine_point_resolutions WHERE judgment_id = ? AND source_path IS NULL`, [judgmentId]);
  for (const p of j.points) {
    if (p.answer === null || p.answeredAt === null) continue;
    ctx.db.run(
      `INSERT INTO caravan_doctrine_point_resolutions (judgment_id, point_text, answer_text, resolved_at, source_path)
       VALUES (?, ?, ?, ?, ?)`,
      [judgmentId, p.point, p.answer, p.answeredAt, ctx.sourcePath],
    );
  }
}

/**
 * materials_json の値。どの材料も書かれていなければ NULL（書かれなかった事実を列で保つ。
 * 一部だけ書かれた場合は欠けた項目を null にしたオブジェクト）。
 */
function materialsJson(j: DerivedJudgment): string | null {
  const { rationale, rejected, premortem } = j.materials;
  if (rationale === null && rejected === null && premortem === null) return null;
  return JSON.stringify({ rationale, rejected, premortem });
}

/** 見出しの時刻は分単位なので、その分の終わりまでを「記入の時点」とみなす。 */
const MINUTE_MS = 60_000;

/**
 * drift の解決。今のライフサイクルより前に書かれた解決は当てない。
 *
 * ドリフト検出は自動解決した drift が再発すると、同じ行を開き直して detected_at を再発の時刻へ進める。
 * log.md を後で読み直したとき（別の項目の追記でハッシュが変わったとき）、開き直しより前に書いた解決を
 * 当て直すと、再発した drift を人の確認なしに閉じてしまう。detected_at が記入の分より後なら、
 * その解決は前のライフサイクルのものとして当てない（警告も出さない。drift は未解決として見える）。
 * 既に別の経路（自動解決・MCP）で解決済みの行には触れない。
 */
function applyDriftResolution(ctx: InsertContext, r: DerivedDriftResolution, issues: DerivationIssue[]): void {
  const row = ctx.db.exec(`SELECT detected_at FROM caravan_drift_events WHERE id = ?`, [r.driftId])[0]?.values?.[0];
  if (row === undefined) {
    issues.push({ lineNo: r.lineNo, reason: 'unknown_drift', message: `drift #${r.driftId} がありません`, retry: true });
    return;
  }
  const detectedMs = Date.parse(String(row[0]));
  if (Number.isFinite(detectedMs) && detectedMs >= Date.parse(r.resolvedAt) + MINUTE_MS) return;
  ctx.db.run(
    `UPDATE caravan_drift_events
        SET resolved_at = ?, resolution_note = ?, resolution_kind = ?, resolution_source_path = ?
      WHERE id = ? AND resolved_at IS NULL`,
    [r.resolvedAt, r.note, r.kind, ctx.sourcePath, r.driftId],
  );
}

/**
 * レビュー対処。linkReviewToCommit の手動リンクと同じく、指摘の addressed_* と Commit → addresses →
 * ReviewFinding の辺（1.0 / EXTRACTED）を入れる。根拠は `judgment_log`。
 *
 * 別のコミットへ対処済み（自動リンク・MCP）の指摘は付け替えない。付け替えると前の辺を閉じる必要があり、
 * log.md から消えたときに閉じた辺を開き直す手段が無い。食い違いは警告にして人に見せる。
 * 同じコミットへ対処済みなら引き取る（消すと未対処へ戻り、自動リンクが照合し直す）。
 */
function applyReviewAddress(ctx: InsertContext, r: DerivedReviewAddress, issues: DerivationIssue[]): void {
  const row = ctx.db.exec(
    `SELECT addressed_commit_sha, finding_entity_id, addressed_signals_json FROM caravan_review_findings WHERE id = ?`,
    [r.findingId],
  )[0]?.values?.[0];
  if (row === undefined) {
    issues.push({ lineNo: r.lineNo, reason: 'unknown_finding', message: `指摘 #${r.findingId} がありません`, retry: true });
    return;
  }
  const existingSha = typeof row[0] === 'string' ? row[0].toLowerCase() : null;
  const findingEntityId = String(row[1]);
  if (existingSha !== null && !existingSha.startsWith(r.commitSha) && !r.commitSha.startsWith(existingSha)) {
    issues.push({
      lineNo: r.lineNo,
      reason: 'finding_already_addressed',
      message: `指摘 #${r.findingId} は別のコミット ${existingSha} へ対処済みです（log.md: ${r.commitSha}）`,
      retry: false,
    });
    return;
  }
  const sha = existingSha ?? r.commitSha;
  const signals = existingSha === null ? [] : readSignals(ctx, r.findingId, row[2]);
  ctx.db.run(
    `UPDATE caravan_review_findings
        SET addressed_commit_sha = ?, addressed_at = ?, addressed_signals_json = ?, addressed_source_path = ?
      WHERE id = ?`,
    [sha, r.addressedAt, JSON.stringify([...new Set([...signals, 'judgment_log'])]), ctx.sourcePath, r.findingId],
  );
  const commitEntityId = entityId('Commit', sha);
  ctx.db.run(
    `INSERT INTO caravan_entities
       (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
        first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Commit', ?, ?, '[]', '[]', '{}', ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`,
    [commitEntityId, sha, sha, ctx.now, ctx.now, ctx.now],
  );
  ctx.db.run(
    `INSERT INTO caravan_edges
       (id, subject_entity_id, predicate, object_entity_id, valid_from, valid_to, recorded_at,
        source_type, source_ref, confidence, confidence_label, modality)
     VALUES (?, ?, 'addresses', ?, ?, NULL, ?, 'review', ?, 1.0, 'EXTRACTED', 'asserted')
     ON CONFLICT(id) DO UPDATE SET
       confidence = 1.0, confidence_label = 'EXTRACTED', valid_to = NULL, source_ref = excluded.source_ref`,
    [addressesEdgeId(sha, findingEntityId), commitEntityId, findingEntityId, r.addressedAt, ctx.now, `review_finding#${r.findingId}`],
  );
}

function readSignals(ctx: InsertContext, findingId: string, value: unknown): string[] {
  if (typeof value !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch (err) {
    // CHECK (json_valid) があるので通常は来ない。読めなければ根拠を judgment_log だけにする
    ctx.logger.error(
      `[judgment-log] unreadable addressed_signals_json finding=${findingId} file=${ctx.sourcePath}; keep judgment_log only`,
      err,
    );
    return [];
  }
}

/**
 * 振り返りの手動訂正（outcome / tags / notes を outcome_source=manual で上書き）。行は Stop フックが作る。
 *
 * log.md 以外で入った手動訂正（outcome_source=manual で correction_source_path が NULL）は引き取らない。
 * 引き取ると、log.md が消えたときの巻き戻し（resetFlightCorrections）がその訂正ごと消してしまう。
 */
function applyFlightCorrection(ctx: InsertContext, c: DerivedFlightCorrection, issues: DerivationIssue[]): void {
  ctx.db.run(
    `UPDATE caravan_flight_reviews
        SET outcome = ?, outcome_source = 'manual', tags = ?, notes = ?, correction_source_path = ?, updated_at = ?
      WHERE session_id = ? AND (outcome_source != 'manual' OR correction_source_path IS NOT NULL)`,
    [c.outcome, JSON.stringify(c.tags), c.notes ?? '', ctx.sourcePath, ctx.now, c.sessionId],
  );
  if (changes(ctx.db) > 0) return;
  const exists = (ctx.db.exec(`SELECT 1 FROM caravan_flight_reviews WHERE session_id = ?`, [c.sessionId])[0]?.values.length ?? 0) > 0;
  if (exists) {
    issues.push({
      lineNo: c.lineNo,
      reason: 'owned_by_other_log',
      message: `セッション ${c.sessionId} の振り返りは log.md 以外で手動訂正済みのため、このファイルからは入れません`,
      retry: false,
    });
    return;
  }
  issues.push({
    lineNo: c.lineNo,
    reason: 'unknown_flight_session',
    message: `セッション ${c.sessionId} の振り返りがまだありません`,
    retry: true,
  });
}
