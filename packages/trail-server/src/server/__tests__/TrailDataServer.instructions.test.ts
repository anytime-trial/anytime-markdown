jest.mock('ws', () => ({
  WebSocketServer: jest.fn(() => ({ on: jest.fn(), close: jest.fn((cb?: () => void) => cb?.()) })),
}));

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { TrailDataServer } from '../TrailDataServer';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import { FlightRecordDatabase, type TrailDatabase } from '@anytime-markdown/trail-db';

describe('/api/trail/instructions', () => {
  let server: TrailDataServer;
  let db: TrailDatabase;
  let port: number;
  let dbDir: string;
  let flightDb: FlightRecordDatabase;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flight-record-'));
    const caravanDbPath = path.join(dbDir, 'caravan-book.db');
    server = new TrailDataServer('/tmp', db, makeMockLogger(), undefined, caravanDbPath);
    await server.start(0);
    port = server.port;
    // Flight Record は caravan-book.db 側（server 内部の flightRecordDb と同一ファイル）。
    // シード専用の別接続で upsertFlightReviewFromMachine を叩く（server 内部インスタンスへは
    // アクセスできないため）。
    flightDb = new FlightRecordDatabase(caravanDbPath);
    flightDb.init();
  });

  afterEach(async () => {
    await server.stop();
    db.close();
    flightDb.close();
    fs.rmSync(dbDir, { recursive: true, force: true });
  });

  /**
   * 指示の台帳を直に作る。指示は判断ログ（log.md）の取り込みが書き、宣言 API（POST /api/trail/instructions）は
   * spec 31.trail/24 FR-JL-9 で削除した。
   */
  function openInstruction(id: string, sessionId: string, summary: string, workspacePath = '/anytime-markdown'): void {
    flightDb.openInstruction({
      id,
      sessionId,
      workspacePath,
      workspaceName: path.basename(workspacePath),
      summary,
      originPrompt: '',
      startedAt: '2026-08-05T00:00:00.000Z',
    });
    flightDb.save();
  }

  function continueInstruction(id: string, sessionId: string): void {
    expect(flightDb.continueInstruction({ instructionId: id, sessionId, declaredAt: '2026-08-05T03:00:00.000Z' })).toBe(true);
    flightDb.save();
  }

  function recordSession(sessionId: string, endedAt: string): void {
    flightDb.upsertFlightReviewFromMachine({
      sessionId,
      workspacePath: '/anytime-markdown',
      startedAt: null,
      endedAt,
      durationSeconds: 600,
      toolCallCount: 3,
      toolFailureCount: 0,
      reworkCount: 0,
    });
  }

  it('workspace クエリで一覧を絞り込む（一覧の列に出ている名前で指定する）', async () => {
    recordSession('s-mk', '2026-08-05T01:00:00.000Z');
    flightDb.upsertFlightReviewFromMachine({
      sessionId: 's-other',
      workspacePath: '/nonexistent/anytime-trade',
      startedAt: null,
      endedAt: '2026-08-05T02:00:00.000Z',
      durationSeconds: 600,
      toolCallCount: 3,
      toolFailureCount: 0,
      reworkCount: 0,
    });

    const res = await fetch(`http://127.0.0.1:${port}/api/trail/instructions?workspace=anytime-trade`);
    const { instructions } = (await res.json()) as { instructions: Array<{ instructionId: string }> };

    expect(instructions.map((i) => i.instructionId)).toEqual(['s-other']);
  });

  it('GET /api/trail/workspaces は選択肢を返す', async () => {
    recordSession('s-mk', '2026-08-05T01:00:00.000Z');

    const res = await fetch(`http://127.0.0.1:${port}/api/trail/workspaces`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { workspaces: string[]; partial: boolean };

    expect(body.workspaces).toContain('anytime-markdown');
    // caravan-book.db が無い環境でも activity.db 側だけで応答する（選択肢を空にしない）
    expect(Array.isArray(body.workspaces)).toBe(true);
  });

  it('指示は一覧へ 1 行として現れる', async () => {
    recordSession('s1', '2026-08-05T01:00:00.000Z');
    openInstruction('TASK-20260805-flight', 's1', 'Flight Record を作る');

    const listRes = await fetch(`http://127.0.0.1:${port}/api/trail/instructions`);
    const { instructions } = (await listRes.json()) as { instructions: Array<Record<string, unknown>> };
    expect(instructions).toHaveLength(1);
    expect(instructions[0]?.['summary']).toBe('Flight Record を作る');
    expect(instructions[0]?.['sessionCount']).toBe(1);
    expect(instructions[0]?.['workspaceName']).toBe('anytime-markdown');
  });

  it('2 セッション目を同じ行へ畳む', async () => {
    recordSession('s1', '2026-08-05T01:00:00.000Z');
    recordSession('s2', '2026-08-05T04:00:00.000Z');
    openInstruction('TASK-20260805-cont', 's1', '継続する作業');
    continueInstruction('TASK-20260805-cont', 's2');

    const listRes = await fetch(`http://127.0.0.1:${port}/api/trail/instructions`);
    const { instructions } = (await listRes.json()) as { instructions: Array<Record<string, unknown>> };
    expect(instructions).toHaveLength(1);
    expect(instructions[0]?.['sessionCount']).toBe(2);
    expect(instructions[0]?.['durationSeconds']).toBe(1200);
  });

  it('宣言 API（POST）は無い（指示は log.md から入る）', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/instructions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'new', sessionId: 's1', summary: 'x', workspacePath: '/ws' }),
    });
    expect(res.status).toBe(404);
  });

  it('不正な outcome フィルタは 400', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/instructions?outcome=bogus`);
    expect(res.status).toBe(400);
  });

  it('/open は未完了の指示だけを返し、close 後は消える', async () => {
    const instructionId = 'TASK-20260805-open';
    openInstruction(instructionId, 's1', '進行中');

    const before = await fetch(`http://127.0.0.1:${port}/api/trail/instructions/open`);
    expect(((await before.json()) as { instructions: unknown[] }).instructions).toHaveLength(1);

    expect(flightDb.closeInstruction(instructionId, '2026-08-05T05:00:00.000Z')).toBe(true);
    flightDb.save();

    const after = await fetch(`http://127.0.0.1:${port}/api/trail/instructions/open`);
    expect(((await after.json()) as { instructions: unknown[] }).instructions).toHaveLength(0);
  });

  it('/open は :id パターンに食われない', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/instructions/open`);
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty('instructions');
  });

  it('所属セッションを sequence 順に返す', async () => {
    recordSession('s1', '2026-08-05T01:00:00.000Z');
    recordSession('s2', '2026-08-05T04:00:00.000Z');
    const instructionId = 'TASK-20260805-two';
    openInstruction(instructionId, 's1', '2 セッション');
    continueInstruction(instructionId, 's2');

    const res = await fetch(`http://127.0.0.1:${port}/api/trail/instructions/${instructionId}/sessions`);
    const { sessions } = (await res.json()) as { sessions: Array<{ sessionId: string; sequence: number }> };
    expect(sessions.map((s) => s.sessionId)).toEqual(['s1', 's2']);
  });

  it('宣言の無いセッションも 1 行として一覧に残る（既存記録を消さない）', async () => {
    recordSession('lonely', '2026-08-05T01:00:00.000Z');

    const res = await fetch(`http://127.0.0.1:${port}/api/trail/instructions`);
    const { instructions } = (await res.json()) as { instructions: Array<Record<string, unknown>> };
    expect(instructions).toHaveLength(1);
    expect(instructions[0]?.['instructionId']).toBe('lonely');
  });
});
