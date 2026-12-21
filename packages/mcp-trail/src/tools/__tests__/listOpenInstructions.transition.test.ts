// Flight Record 台帳移設（activity.db → caravan-book.db・2026-08-07）の過渡期リグレッション。
//
// 退行の実測（2026-08-07・/mcp reconnect 直後）: 移行前の caravan-book.db（台帳テーブル未作成）
// に対して list_open_instructions が「attempt to write a readonly database」で失敗した。
// 原因は読み取り経路の listOpenInstructionsDirect が ensureTables（CREATE TABLE）を呼ぶこと。
//
// 本テストは readonly 読みがテーブル不在で落ちず、activity.db 残存分を union で返すこと、
// 両側の行を started_at の上位 N に絞ることを固定する。指示（タスク）の書き手は判断ログ（log.md）の
// 取り込みで、MCP の宣言（record_instruction）は spec 31.trail/24 FR-JL-9 で削除した。

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import BetterSqlite3 from 'better-sqlite3';

import { handleListOpenInstructions } from '../listOpenInstructions';
import { insertInstructionRow } from '../../__tests__/helpers/judgmentFixtures';

/** 一時ワークスペース（<root>/.anytime/trail/db/{activity.db, caravan-book.db}）を作る。 */
function createTransitionWorkspace(): { root: string; dbDir: string; cleanup(): void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trail-transition-'));
  const dbDir = path.join(root, '.anytime', 'trail', 'db');
  fs.mkdirSync(dbDir, { recursive: true });
  // 旧配置: activity.db に台帳があり、未完了の旧指示が 1 件残っている
  const trail = new BetterSqlite3(path.join(dbDir, 'activity.db'));
  trail.pragma('foreign_keys = OFF');
  insertInstructionRow(trail, {
    id: 'legacy-1',
    sessionIds: ['sess-old'],
    summary: '移行前の旧指示',
    workspacePath: root,
    startedAt: '2026-08-01T00:00:00.000Z',
  });
  // ensure は接頭辞移行後の新名で作るため、旧配置の activity.db を再現するには
  // 投入後にレガシー名へ戻す（歴史時点の DDL の書き写しを避ける）
  trail.exec('ALTER TABLE caravan_instruction_sessions RENAME TO instruction_sessions');
  trail.exec('ALTER TABLE caravan_instructions RENAME TO instructions');
  trail.close();
  // 新配置: caravan-book.db は実在するが台帳テーブルはまだ無い（拡張の migration 前）
  const memory = new BetterSqlite3(path.join(dbDir, 'caravan-book.db'));
  memory.close();
  return {
    root,
    dbDir,
    cleanup(): void {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

describe('Flight Record 台帳の移設過渡期', () => {
  let ws: ReturnType<typeof createTransitionWorkspace>;
  let savedTrailHome: string | undefined;

  beforeEach(() => {
    savedTrailHome = process.env.TRAIL_HOME;
    delete process.env.TRAIL_HOME;
    ws = createTransitionWorkspace();
  });

  afterEach(() => {
    if (savedTrailHome !== undefined) process.env.TRAIL_HOME = savedTrailHome;
    ws.cleanup();
  });

  it('list_open_instructions はテーブル未作成の caravan-book.db で落ちず、activity.db 残存分を返す', async () => {
    const { instructions } = await handleListOpenInstructions({ workspacePath: ws.root });
    expect(instructions).toHaveLength(1);
    expect(instructions[0]?.summary).toBe('移行前の旧指示');
    // 読み取りで caravan-book.db に台帳を作らない
    const check = new BetterSqlite3(path.join(ws.dbDir, 'caravan-book.db'), { readonly: true });
    try {
      expect(check.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all()).toEqual([]);
    } finally {
      check.close();
    }
  });

  it('union の limit マージ: 両側に複数件あっても全体の started_at 上位 N を返す', async () => {
    const memory = new BetterSqlite3(path.join(ws.dbDir, 'caravan-book.db'));
    insertInstructionRow(memory, {
      id: 'TASK-20261221-a', sessionIds: ['sess-a'], summary: '新しい指示 A', workspacePath: ws.root, startedAt: '2026-12-21T00:00:00.000Z',
    });
    insertInstructionRow(memory, {
      id: 'TASK-20261221-b', sessionIds: ['sess-b'], summary: '新しい指示 B', workspacePath: ws.root, startedAt: '2026-12-21T01:00:00.000Z',
    });
    memory.close();

    const { instructions } = await handleListOpenInstructions({ workspacePath: ws.root, limit: 2 });

    expect(instructions.map((i) => i.summary)).toEqual(['新しい指示 B', '新しい指示 A']);
    const all = await handleListOpenInstructions({ workspacePath: ws.root });
    expect(all.instructions.map((i) => i.id)).toEqual(['TASK-20261221-b', 'TASK-20261221-a', 'legacy-1']);
  });
});
