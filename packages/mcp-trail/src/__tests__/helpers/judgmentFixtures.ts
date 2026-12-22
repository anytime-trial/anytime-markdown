import type { Database } from 'better-sqlite3';

import type { ResolvedCitation } from '../../doctrine/resolveCitations';
import type { CoverageGateResult } from '../../doctrine/coverageGate';
import type { AgentJudgment, Coverage, GateInputs, HumanDecision, StoredDoctrineVersion } from '../../sqlite/doctrineJudgments';
import { ensureDoctrineJudgmentsTable } from '../../sqlite/doctrineJudgments';
import { ensureInstructionTables } from '../../sqlite/instructions';

/**
 * 読み手のテスト用に、判断・指示の行を直に入れる。
 *
 * 本番の書き手は判断ログ（log.md）の取り込み（trail-caravan-book insertJudgmentLogDerivedRows）で、
 * MCP の書き込みツールは spec 31.trail/24 FR-JL-9 で削除した。log.md 由来の行は model_id・
 * tool_name・action_scope を持たない（NULL）ので、既定もそれに合わせる。
 */
const NOW = '2026-12-21T10:00:00.000Z';

export interface JudgmentRowInput {
  readonly sessionId: string;
  readonly subject: string;
  readonly judgment: AgentJudgment;
  readonly coverage: Coverage;
  readonly citations: ReadonlyArray<ResolvedCitation>;
  readonly judgedAt?: string;
  readonly gate?: CoverageGateResult;
  readonly underspecifiedPoints?: ReadonlyArray<string>;
  readonly instructionId?: string | null;
  readonly toolName?: string | null;
  readonly actionScope?: string | null;
  readonly gateInputs?: GateInputs;
  readonly modelId?: string | null;
  readonly doctrineVersions?: ReadonlyArray<StoredDoctrineVersion>;
  readonly sourcePath?: string | null;
}

/** 判断を 1 行入れて id を返す（同じ session_id + subject は置き換える。取り込みの再読と同じ）。 */
export function insertJudgmentRow(db: Database, input: JudgmentRowInput): number {
  ensureDoctrineJudgmentsTable(db);
  const judgedAt = input.judgedAt ?? NOW;
  const row = db
    .prepare(
      `INSERT INTO caravan_doctrine_judgments (
         session_id, subject, agent_judgment, coverage, citations_json, citation_count, resolved_count,
         judged_at, created_at, updated_at, gate_verdict, gate_reasons_json, underspecified_points_json,
         instruction_id, tool_name, action_scope, gate_inputs_json, model_id, doctrine_versions_json, source_path
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, subject) DO UPDATE SET
         agent_judgment = excluded.agent_judgment, coverage = excluded.coverage,
         citations_json = excluded.citations_json, citation_count = excluded.citation_count,
         resolved_count = excluded.resolved_count, judged_at = excluded.judged_at,
         human_decision = NULL, decided_at = NULL, delegated_at = NULL,
         gate_verdict = excluded.gate_verdict, gate_reasons_json = excluded.gate_reasons_json,
         underspecified_points_json = excluded.underspecified_points_json
       RETURNING id`,
    )
    .get(
      input.sessionId,
      input.subject,
      input.judgment,
      input.coverage,
      JSON.stringify(input.citations),
      input.citations.length,
      input.citations.filter((c) => c.resolved).length,
      judgedAt,
      NOW,
      NOW,
      input.gate?.verdict ?? null,
      input.gate === undefined ? null : JSON.stringify(input.gate.reasons),
      JSON.stringify(input.underspecifiedPoints ?? []),
      input.instructionId ?? null,
      input.toolName ?? null,
      input.actionScope ?? null,
      input.gateInputs === undefined ? null : JSON.stringify(input.gateInputs),
      input.modelId ?? null,
      input.doctrineVersions === undefined ? null : JSON.stringify(input.doctrineVersions),
      input.sourcePath === undefined ? '/docs/records/tasks/TASK-20261221-x/log.md' : input.sourcePath,
    ) as { id: number };
  return row.id;
}

/** log.md の `承認（人: ...）` に当たる人の判断を付ける。 */
export function setHumanDecision(
  db: Database,
  key: { readonly sessionId: string; readonly subject: string },
  decision: HumanDecision,
  options: { readonly reason?: string | null; readonly premises?: readonly string[] | null; readonly decidedAt?: string } = {},
): void {
  const changed = db
    .prepare(
      `UPDATE caravan_doctrine_judgments
          SET human_decision = ?, decided_at = ?, human_reason = ?, human_premises_json = ?
        WHERE session_id = ? AND subject = ?`,
    )
    .run(
      decision,
      options.decidedAt ?? NOW,
      options.reason ?? null,
      options.premises == null ? null : JSON.stringify(options.premises),
      key.sessionId,
      key.subject,
    ).changes;
  if (changed !== 1) throw new Error(`fixture: judgment not found: ${key.sessionId} ${key.subject}`);
}

/** log.md の `承認（代行: 承認）` に当たる代行の時刻を付ける。 */
export function setDelegated(
  db: Database,
  key: { readonly sessionId: string; readonly subject: string },
  delegatedAt = NOW,
): void {
  db.prepare(`UPDATE caravan_doctrine_judgments SET delegated_at = ? WHERE session_id = ? AND subject = ?`).run(
    delegatedAt,
    key.sessionId,
    key.subject,
  );
}

/** log.md の `論点: <点> → <回答>` に当たる解消を入れる。 */
export function insertPointResolution(db: Database, judgmentId: number, point: string, answer: string, resolvedAt = NOW): void {
  db.prepare(
    `INSERT INTO caravan_doctrine_point_resolutions (judgment_id, point_text, answer_text, resolved_at) VALUES (?, ?, ?, ?)`,
  ).run(judgmentId, point, answer, resolvedAt);
}

export interface InstructionRowInput {
  readonly id: string;
  readonly sessionIds: readonly string[];
  readonly summary: string;
  readonly workspacePath: string;
  readonly startedAt?: string;
  readonly closedAt?: string | null;
}

/** log.md の取り込みが作る指示（タスク）とセッションの対応を入れる。 */
export function insertInstructionRow(db: Database, input: InstructionRowInput): void {
  ensureInstructionTables(db);
  const startedAt = input.startedAt ?? NOW;
  db.prepare(
    `INSERT INTO caravan_instructions
       (id, workspace_path, workspace_name, summary, origin_prompt, origin_session_id, started_at, closed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.workspacePath,
    input.workspacePath.split('/').filter((p) => p !== '').at(-1) ?? '',
    input.summary,
    input.sessionIds[0] ?? '',
    startedAt,
    input.closedAt ?? null,
    NOW,
    NOW,
  );
  input.sessionIds.forEach((sessionId, i) => {
    db.prepare(
      `INSERT INTO caravan_instruction_sessions (session_id, instruction_id, sequence, declared_at) VALUES (?, ?, ?, ?)`,
    ).run(sessionId, input.id, i + 1, startedAt);
  });
}
