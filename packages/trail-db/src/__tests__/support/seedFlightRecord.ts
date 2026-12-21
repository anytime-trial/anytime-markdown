// Flight Record の読み手テスト用シード（caravan-book.db へ生 SQL で入れる）。
//
// 指示（caravan_instructions / caravan_instruction_sessions）と振り返りの手動訂正（outcome_source='manual'）の
// 書き手は、判断ログ（log.md）の取り込み（trail-caravan-book insertJudgmentLogDerivedRows）だけになった
// （spec 31.trail/24 FR-JL-9・FR-JL-12）。FlightRecordDatabase から書き口を削除したため、
// 読み手のテストは取り込み後の行をここで直接作る。

export type RawRun = (sql: string, params?: readonly unknown[]) => void;

export interface SeedInstructionInput {
  readonly id: string;
  readonly sessionId: string;
  readonly workspacePath?: string;
  readonly workspaceName?: string;
  readonly summary?: string;
  readonly originPrompt?: string;
  /** UTC ISO 8601 */
  readonly startedAt?: string;
}

const SEEDED_AT = '2026-08-05T00:00:00.000Z';

/** 指示と起点セッション（sequence=1）を入れる。 */
export function seedInstruction(run: RawRun, input: SeedInstructionInput): void {
  const startedAt = input.startedAt ?? SEEDED_AT;
  const workspacePath = input.workspacePath ?? '/anytime-markdown';
  run(
    `INSERT INTO caravan_instructions (
       id, workspace_path, workspace_name, summary, origin_prompt, origin_session_id,
       started_at, closed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    [
      input.id,
      workspacePath,
      input.workspaceName ?? workspacePath.split('/').filter((p) => p !== '').at(-1) ?? '',
      input.summary ?? '',
      input.originPrompt ?? '',
      input.sessionId,
      startedAt,
      SEEDED_AT,
      SEEDED_AT,
    ],
  );
  seedInstructionSession(run, { instructionId: input.id, sessionId: input.sessionId, declaredAt: startedAt });
}

/** セッションを指示へ追番で足す。既に別の指示に属していれば所属を移す（1 セッション 1 指示）。 */
export function seedInstructionSession(
  run: RawRun,
  input: { readonly instructionId: string; readonly sessionId: string; readonly declaredAt: string },
): void {
  run(
    `INSERT INTO caravan_instruction_sessions (session_id, instruction_id, sequence, declared_at)
     SELECT ?, ?, COALESCE(MAX(sequence), 0) + 1, ? FROM caravan_instruction_sessions WHERE instruction_id = ?
     ON CONFLICT(session_id) DO UPDATE SET
       instruction_id = excluded.instruction_id,
       sequence = excluded.sequence,
       declared_at = excluded.declared_at`,
    [input.sessionId, input.instructionId, input.declaredAt, input.instructionId],
  );
}

/** 指示を完了にする（log.md の `完了`）。 */
export function seedInstructionClosed(run: RawRun, instructionId: string, closedAt: string): void {
  run('UPDATE caravan_instructions SET closed_at = ?, updated_at = ? WHERE id = ?', [closedAt, closedAt, instructionId]);
}

/** 振り返りの手動訂正（log.md の `振り返り訂正`）。行は機械集計が先に作っている前提。 */
export function seedManualCorrection(
  run: RawRun,
  sessionId: string,
  patch: { readonly outcome?: string; readonly tags?: readonly string[]; readonly notes?: string },
): void {
  const sets: string[] = [`outcome_source = 'manual'`];
  const params: unknown[] = [];
  if (patch.outcome !== undefined) {
    sets.push('outcome = ?');
    params.push(patch.outcome);
  }
  if (patch.tags !== undefined) {
    sets.push('tags = ?');
    params.push(JSON.stringify(patch.tags));
  }
  if (patch.notes !== undefined) {
    sets.push('notes = ?');
    params.push(patch.notes);
  }
  run(`UPDATE caravan_flight_reviews SET ${sets.join(', ')} WHERE session_id = ?`, [...params, sessionId]);
}
