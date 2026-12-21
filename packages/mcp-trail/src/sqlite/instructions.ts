// Flight Record: 指示台帳（caravan_instructions / caravan_instruction_sessions）の読み取り。
// 保存先は caravan-book.db。行は判断ログ（<docsRoot>/records/tasks/*/log.md）の取り込みが書き、
// MCP からの宣言（record_instruction）は spec 31.trail/24 FR-JL-9 で削除した。

import type { Database } from 'better-sqlite3';
import {
  CREATE_INSTRUCTIONS,
  CREATE_INSTRUCTION_SESSIONS,
  CREATE_INSTRUCTION_INDEXES,
  CARAVAN_FLIGHT_RECORD_RENAMES,
  planTableRenames,
} from '@anytime-markdown/trail-activity';
import { resolveMainWorktreeRoot } from '@anytime-markdown/trail-caravan-book';

export interface OpenInstructionRow {
  readonly id: string;
  readonly summary: string;
  readonly originPrompt: string;
  readonly startedAt: string;
  readonly workspaceName: string;
  readonly sessionCount: number;
}

/**
 * 旧名 FR テーブル（instructions 等）が残る caravan-book.db を caravan_ 接頭辞へ改名する
 * （存在ガード付き・冪等）。ensure（IF NOT EXISTS）より先に呼ばないと、新名の空テーブルが
 * でき旧名側のデータと分裂する。REFERENCES 句の書き換えは foreign_keys=ON のときだけ
 * 行われるため、改名中のみ ON へ切り替えて元値に戻す。
 */
export function renameLegacyFlightRecordTables(db: Database): void {
  const existing = new Set(
    (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{ name: string }>).map(
      (r) => r.name,
    ),
  );
  const statements = planTableRenames(existing, CARAVAN_FLIGHT_RECORD_RENAMES);
  if (statements.length === 0) return;
  const fkWasOn = Number(db.pragma('foreign_keys', { simple: true })) === 1;
  db.pragma('foreign_keys = ON');
  try {
    db.exec(['BEGIN', ...statements, 'COMMIT'].join(';\n'));
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ROLLBACK 失敗は元例外を優先して伝播させる
    }
    throw e;
  } finally {
    if (!fkWasOn) db.pragma('foreign_keys = OFF');
  }
}

/** 台帳を冪等に作る（旧名の改名を含む）。本番の書き手は判断ログの取り込みで、ここはテストのスキーマ作成に使う。 */
export function ensureInstructionTables(db: Database): void {
  renameLegacyFlightRecordTables(db);
  db.exec(CREATE_INSTRUCTIONS);
  db.exec(CREATE_INSTRUCTION_SESSIONS);
  for (const idx of CREATE_INSTRUCTION_INDEXES) db.exec(idx);
}
/**
 * セッションが属する指示（タスク）ID を返す。対応は判断ログ（log.md）の取り込みが
 * caravan_instruction_sessions に書く（spec 31.trail/24）。未対応・台帳未作成は null。
 *
 * ensure（CREATE TABLE）を呼ばない: 台帳の不在を「対応なし」に縮退させる（readonly 接続でも安全）。
 */
export function findInstructionIdForSession(db: Database, sessionId: string): string | null {
  const exists = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'caravan_instruction_sessions'`)
    .get() as { name: string } | undefined;
  if (exists === undefined) return null;
  const row = db
    .prepare('SELECT instruction_id FROM caravan_instruction_sessions WHERE session_id = ?')
    .get(sessionId) as { instruction_id: string } | undefined;
  return row?.instruction_id ?? null;
}

/**
 * 未完了の指示（log.md 由来のタスク）。started_at 降順。
 *
 * **読み取り経路では ensure（CREATE TABLE）を呼ばない** — readonly 接続かつ台帳未作成の
 * caravan-book.db で「attempt to write a readonly database」になる（2026-08-07 実測。
 * activity.db 時代はテーブル常在で IF NOT EXISTS が無書き込みのため露見しなかった）。
 * テーブル不在は「宣言ゼロ」として空配列に縮退する。
 *
 * ワークスペースは生のパスと main checkout のパスの両方で比べる。取り込みは main checkout のパスで
 * 記録し（CaravanDbSession.runJudgmentLog）、エージェントは git worktree から呼ぶことがあるため。
 * 生のパスも残すのは、worktree のパスで記録された旧行（MCP 宣言時代）を落とさないため。
 * workspace_path の絞り込み自体は外さない: caravan-book.db は複数ワークスペースを集約し得る。
 */
export function listOpenInstructionsDirect(
  db: Database,
  workspacePath: string,
  limit: number,
): OpenInstructionRow[] {
  // クエリはセッション紐付け表も相関サブクエリで参照するため、両テーブルの実在を要求する
  // （片方欠けは移行が片テーブルだけ回収した activity.db で起こり得る）。
  // readonly 接続では改名（テーブル名接頭辞移行）を実行できないため、新名優先・旧名
  // フォールバックの二段で解決する（旧ビルドが書いた未改名 DB を読み取り専用でも壊さず読む）。
  const names = new Set(
    (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
             ('instructions', 'instruction_sessions', 'caravan_instructions', 'caravan_instruction_sessions')`,
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name),
  );
  let instructionsTable: string;
  let sessionsTable: string;
  if (names.has('caravan_instructions') && names.has('caravan_instruction_sessions')) {
    instructionsTable = 'caravan_instructions';
    sessionsTable = 'caravan_instruction_sessions';
  } else if (names.has('instructions') && names.has('instruction_sessions')) {
    instructionsTable = 'instructions';
    sessionsTable = 'instruction_sessions';
  } else {
    return [];
  }
  const rows = db
    .prepare(
      `SELECT i.id, i.summary, i.origin_prompt, i.started_at, i.workspace_name,
              (SELECT COUNT(*) FROM ${sessionsTable} s WHERE s.instruction_id = i.id) AS session_count
       FROM ${instructionsTable} i
       WHERE i.closed_at IS NULL AND (? = '' OR i.workspace_path IN (?, ?))
       ORDER BY i.started_at DESC LIMIT ?`,
    )
    .all(workspacePath, workspacePath, resolveMainWorktreeRoot(workspacePath), limit) as Array<{
      id: string;
      summary: string;
      origin_prompt: string;
      started_at: string;
      workspace_name: string;
      session_count: number;
    }>;
  return rows.map((r) => ({
    id: r.id,
    summary: r.summary,
    originPrompt: r.origin_prompt,
    startedAt: r.started_at,
    workspaceName: r.workspace_name,
    sessionCount: r.session_count,
  }));
}
