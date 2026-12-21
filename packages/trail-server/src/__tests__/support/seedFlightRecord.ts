// Flight Record の行（caravan_instructions / caravan_instruction_sessions・振り返りの manual 訂正）を
// caravan-book.db へ直接入れる。
//
// これらの書き手は判断ログ（log.md）の取り込み（trail-caravan-book insertJudgmentLogDerivedRows）だけで、
// FlightRecordDatabase の open/continue/closeInstruction・updateFlightReviewManual は spec 31.trail/24
// FR-JL-9・FR-JL-12 で削除した。テーブルは FlightRecordDatabase.init() が作るので、呼び出し側は先に
// init 済みの DB を用意する。

import * as path from 'node:path';
import type BetterSqlite3Type from 'better-sqlite3';

/**
 * better-sqlite3 は trail-db が解決するのと同じ実体を使う。trail-server と trail-db は別々の
 * better-sqlite3（別の native SQLite）を持ち、同じプロセスで 2 つの SQLite が同じファイルを開くと
 * POSIX ロックと WAL の共有メモリを互いに知らず、サーバー側の接続が書き込みを見ないことがある
 * （2026-12-21 実測: 別実体で UPDATE した closed_at をサーバーが読まなかった）。
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const BetterSqlite3 = require(
  require.resolve('better-sqlite3', { paths: [path.dirname(require.resolve('@anytime-markdown/trail-db'))] }),
) as typeof BetterSqlite3Type;

export interface SeedInstructionInput {
  readonly id: string;
  readonly sessionId: string;
  readonly summary: string;
  readonly workspacePath?: string;
  /** UTC ISO 8601 */
  readonly startedAt?: string;
}

const SEEDED_AT = '2026-08-05T00:00:00.000Z';

function withDb(caravanDbPath: string, fn: (db: BetterSqlite3Type.Database) => void): void {
  const db = new BetterSqlite3(caravanDbPath);
  try {
    fn(db);
  } finally {
    db.close();
  }
}

/** 指示と起点セッション（sequence=1）を入れる。 */
export function seedInstruction(caravanDbPath: string, input: SeedInstructionInput): void {
  const workspacePath = input.workspacePath ?? '/anytime-markdown';
  const startedAt = input.startedAt ?? SEEDED_AT;
  withDb(caravanDbPath, (db) => {
    db.prepare(
      `INSERT INTO caravan_instructions (
         id, workspace_path, workspace_name, summary, origin_prompt, origin_session_id,
         started_at, closed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, '', ?, ?, NULL, ?, ?)`,
    ).run(
      input.id,
      workspacePath,
      workspacePath.split('/').filter((p) => p !== '').at(-1) ?? '',
      input.summary,
      input.sessionId,
      startedAt,
      SEEDED_AT,
      SEEDED_AT,
    );
  });
  seedInstructionSession(caravanDbPath, input.id, input.sessionId, startedAt);
}

/** セッションを指示へ追番で足す（1 セッション 1 指示。既に属していれば所属を移す）。 */
export function seedInstructionSession(
  caravanDbPath: string,
  instructionId: string,
  sessionId: string,
  declaredAt: string,
): void {
  withDb(caravanDbPath, (db) => {
    db.prepare(
      `INSERT INTO caravan_instruction_sessions (session_id, instruction_id, sequence, declared_at)
       SELECT ?, ?, COALESCE(MAX(sequence), 0) + 1, ? FROM caravan_instruction_sessions WHERE instruction_id = ?
       ON CONFLICT(session_id) DO UPDATE SET
         instruction_id = excluded.instruction_id,
         sequence = excluded.sequence,
         declared_at = excluded.declared_at`,
    ).run(sessionId, instructionId, declaredAt, instructionId);
  });
}

/** 指示を完了にする（log.md の `完了`）。 */
export function seedInstructionClosed(caravanDbPath: string, instructionId: string, closedAt: string): void {
  withDb(caravanDbPath, (db) => {
    db.prepare('UPDATE caravan_instructions SET closed_at = ?, updated_at = ? WHERE id = ?').run(closedAt, closedAt, instructionId);
  });
}

/** 振り返りの手動訂正（log.md の `振り返り訂正`）。行は機械集計が先に作っている前提。 */
export function seedManualCorrection(
  caravanDbPath: string,
  sessionId: string,
  patch: { readonly outcome?: string; readonly tags?: readonly string[] },
): void {
  withDb(caravanDbPath, (db) => {
    db.prepare(
      `UPDATE caravan_flight_reviews
          SET outcome = COALESCE(?, outcome), tags = COALESCE(?, tags), outcome_source = 'manual'
        WHERE session_id = ?`,
    ).run(patch.outcome ?? null, patch.tags === undefined ? null : JSON.stringify(patch.tags), sessionId);
  });
}
