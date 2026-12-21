import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { resolveDbPath, resolveCaravanDbPath, resolveWorkspacePath } from '../dbPath';
import { openCaravanDb, openTrailDb } from '../sqlite/openDb';
import { describeDbOpenFailure } from '../sqlite/dbOpenError';
import { listOpenInstructionsDirect, type OpenInstructionRow } from '../sqlite/instructions';

export const ListOpenInstructionsInputSchema = z.object({
  limit: z.number().int().min(1).max(50).optional().describe('Maximum candidates to return (default 10)'),
  workspacePath: workspacePathParam,
});

export type ListOpenInstructionsInput = z.infer<typeof ListOpenInstructionsInputSchema>;

/**
 * 未完了の指示（判断ログ log.md から取り込んだタスク）の一覧。**読み取り専用**（ensure・移行を起動しない）。
 * 移行過渡期には旧指示が activity.db 側に残るため、memory + trail の両読みを id で
 * memory 優先に重複排除して返す（get_doctrine_agreement と同方針。移行完了後は
 * trail 側が常に空になり union は no-op）。
 */
export async function handleListOpenInstructions(
  input: ListOpenInstructionsInput,
): Promise<{ instructions: OpenInstructionRow[] }> {
  const workspacePath = resolveWorkspacePath(input.workspacePath).path;
  const limit = input.limit ?? 10;

  let caravanRows: OpenInstructionRow[] = [];
  let caravanFailed: unknown = null;
  try {
    const dbPath = resolveCaravanDbPath({ workspacePath });
    const opened = await openCaravanDb(dbPath, 'readonly');
    try {
      caravanRows = listOpenInstructionsDirect(opened.db, workspacePath, limit);
    } finally {
      opened.close();
    }
  } catch (err) {
    caravanFailed = err;
    console.error(
      `[${new Date().toISOString()}] [ERROR] [mcp-trail] list_open_instructions: caravan-book.db read failed (workspace=${workspacePath}); falling back to activity.db`,
      err instanceof Error ? err.stack : err,
    );
  }

  let trailRows: OpenInstructionRow[] = [];
  let trailFailed: unknown = null;
  try {
    const trailDbPath = resolveDbPath({ workspacePath });
    const openedTrail = await openTrailDb(trailDbPath, 'readonly');
    try {
      trailRows = listOpenInstructionsDirect(openedTrail.db, workspacePath, limit);
    } finally {
      openedTrail.close();
    }
  } catch (err) {
    trailFailed = err;
    console.error(
      `[${new Date().toISOString()}] [ERROR] [mcp-trail] list_open_instructions: activity.db read failed (workspace=${workspacePath}); using caravan-book.db rows only`,
      err instanceof Error ? err.stack : err,
    );
  }

  // 「テーブルが無い = 宣言ゼロ」（空配列）と「両 DB とも読めない = 不明」を混同しない。
  // 後者を空配列で返すと、進行中のタスクを放置したまま新しいタスクが積まれる偽陰性になる
  if (caravanFailed !== null && trailFailed !== null) {
    // 原因が native binary の解決なら 2 つの DB は同じ理由で落ちている。
    // 「両方読めなかった」ではなく共通の原因を 1 度で返す（dbOpenError.ts 参照）。
    throw new Error(
      `list_open_instructions: both caravan-book.db and activity.db unreadable (workspace=${workspacePath}): ` +
        describeDbOpenFailure(caravanFailed),
    );
  }

  const seen = new Set(caravanRows.map((r) => r.id));
  const merged = [...caravanRows, ...trailRows.filter((r) => !seen.has(r.id))]
    .sort((a, b) => (a.startedAt > b.startedAt ? -1 : a.startedAt < b.startedAt ? 1 : 0))
    .slice(0, limit);
  return { instructions: merged };
}
