
jest.mock('ws', () => ({
  WebSocketServer: jest.fn(() => ({ on: jest.fn(), close: jest.fn((cb?: () => void) => cb?.()) })),
}));
jest.mock('@anytime-markdown/trail-activity/c4', () => {
  const actual = jest.requireActual('@anytime-markdown/trail-activity/c4');
  return { ...actual, fetchC4Model: jest.fn() };
});

// CaravanApiHandler を mock してルーティングのみをテストする
// (TrailDataServer が /tmp の nativeBinding を渡すと better-sqlite3 が解決失敗するため)
jest.mock('../CaravanApiHandler', () => {
  const mockHandler = {
    handleStatus: jest.fn().mockResolvedValue({ exists: true }),
    listDriftEvents: jest.fn().mockResolvedValue([{ id: 'drift-1', resolvedAt: null }]),
    getDriftEventDetail: jest.fn().mockImplementation(async (id: string) => {
      if (id === 'known-id') return { id: 'known-id', detailJson: { x: 1 } };
      return null;
    }),
    resolveDriftEvent: jest.fn().mockResolvedValue({ ok: true }),
    listRecurringBugs: jest.fn().mockResolvedValue([]),
    getBugHistory: jest.fn().mockResolvedValue([{ commitSha: 'abc' }]),
    getBugCausalInfo: jest.fn().mockResolvedValue({ bugEntityId: 'ent-1' }),
    listUnaddressedReviewFindings: jest.fn().mockResolvedValue([{ id: 'rf-1' }]),
    getReviewHistory: jest.fn().mockResolvedValue([{ id: 'rf-1' }]),
    listPipelineRunStatsByDay: jest.fn().mockResolvedValue([{ day: '2026-05-01', worstStatus: 'success' }]),
    listPipelineRuns: jest.fn().mockResolvedValue([{ id: 'run-1', status: 'success' }]),
    listPipelineRunLogs: jest.fn().mockResolvedValue([{ id: 1, message: 'started' }]),
    listFailedItems: jest.fn().mockResolvedValue([{ itemKey: 'item-1' }]),
    listInvalidations: jest.fn().mockResolvedValue([{ id: 'inv-1', reason: 'superseded' }]),
    dispose: jest.fn(),
  };
  return {
    CaravanApiHandler: jest.fn().mockImplementation(() => mockHandler),
  };
});

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { TrailDataServer } from '../TrailDataServer';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import type { TrailDatabase } from '@anytime-markdown/trail-db';

describe('Caravan API HTTP endpoints via TrailDataServer (routing tests)', () => {
  let server: TrailDataServer;
  let trailDb: TrailDatabase;
  let port: number;

  beforeEach(async () => {
    trailDb = await createTestTrailDatabase();
    server = new TrailDataServer('/tmp', trailDb, makeMockLogger());
    await server.start(0);
    port = server.port;
  });

  afterEach(async () => {
    await server.stop();
    trailDb.close();
  });

  it('GET /api/caravan/status returns 200 with exists field', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/status`);
    expect(res.status).toBe(200);
    const body = await res.json() as { exists: boolean };
    expect(typeof body.exists).toBe('boolean');
  });

  it('GET /api/caravan/drift/events returns 200 with array', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/drift/events`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/drift/events with query params passes them to handler', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/drift/events?severity=error&driftType=spec_vs_code&unresolvedOnly=true&limit=10`);
    expect(res.status).toBe(200);
  });

  it('GET /api/caravan/drift/events/:id returns 200 for known id', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/drift/events/known-id`);
    expect(res.status).toBe(200);
    const body = await res.json() as { id: string };
    expect(body.id).toBe('known-id');
  });

  it('GET /api/caravan/drift/events/:id returns 404 for unknown id', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/drift/events/unknown-event`);
    expect(res.status).toBe(404);
  });

  it('POST /api/caravan/drift/events/:id/resolve returns 200 with ok:true', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/drift/events/drift-1/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolutionNote: 'test note' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it('POST /api/caravan/drift/events/:id/resolve with no body still works (empty note)', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/drift/events/drift-1/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
  });

  // FR-50（mcp-trail K8）: 解消の区分。UI は区分を送らないので、省略は null（区分不明）で記録する
  it('POST resolve は kind を渡し、省略時は null を渡す', async () => {
    const post = (body: unknown) => fetch(`http://127.0.0.1:${port}/api/caravan/drift/events/drift-1/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const { CaravanApiHandler } = jest.requireMock('../CaravanApiHandler') as {
      CaravanApiHandler: jest.Mock<{ resolveDriftEvent: jest.Mock }>;
    };
    const spy = CaravanApiHandler.mock.results[0].value.resolveDriftEvent;
    spy.mockClear();
    expect((await post({ resolutionNote: 'n', kind: 'accepted_deviation' })).status).toBe(200);
    expect(spy).toHaveBeenLastCalledWith('drift-1', 'n', 'accepted_deviation');
    expect((await post({ resolutionNote: 'n' })).status).toBe(200);
    expect(spy).toHaveBeenLastCalledWith('drift-1', 'n', null);
  });

  it('POST resolve は未知の kind を 400 にする', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/drift/events/drift-1/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolutionNote: 'n', kind: 'ignored' }),
    });
    expect(res.status).toBe(400);
  });

  it('GET /api/caravan/bugs/recurring returns 200 with array', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/bugs/recurring`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/bugs/recurring supports windowDays param', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/bugs/recurring?windowDays=30&limit=5`);
    expect(res.status).toBe(200);
  });

  it('GET /api/caravan/bugs/history returns 200 with bug history', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/bugs/history`);
    expect(res.status).toBe(200);
    const body = await res.json() as Array<{ commitSha: string }>;
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/bugs/causal returns 400 when bugEntityId missing', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/bugs/causal`);
    expect(res.status).toBe(400);
    const body = await res.json() as { error: string };
    expect(body.error).toMatch(/bugEntityId/i);
  });

  it('GET /api/caravan/bugs/causal returns 200 with causal info when bugEntityId provided', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/bugs/causal?bugEntityId=ent-1`);
    expect(res.status).toBe(200);
    const body = await res.json() as { bugEntityId: string } | null;
    expect(body).not.toBeNull();
  });

  it('GET /api/caravan/reviews/unaddressed returns 200 with findings', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/reviews/unaddressed`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/reviews/unaddressed supports filter params', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/reviews/unaddressed?severity=error&category=logic&daysSinceMin=7&limit=20`);
    expect(res.status).toBe(200);
  });

  it('GET /api/caravan/reviews/history returns 200 with review history', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/reviews/history`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/reviews/history supports targetFilePath param', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/reviews/history?targetFilePath=src/foo.ts&limit=10`);
    expect(res.status).toBe(200);
  });

  it('GET /api/caravan/pipeline/runs/by-day returns 200 with pipeline stats', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/pipeline/runs/by-day`);
    expect(res.status).toBe(200);
    const body = await res.json() as Array<{ day: string; worstStatus: string }>;
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/pipeline/runs/by-day supports scope and since params', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/pipeline/runs/by-day?scope=drift&since=2026-01-01T00:00:00.000Z`);
    expect(res.status).toBe(200);
  });

  it('GET /api/caravan/pipeline/runs returns 200 with pipeline runs', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/pipeline/runs?wave=memory&status=error&limit=10`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/pipeline/runs/:runId/logs returns 200 with run logs', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/pipeline/runs/run-1/logs?limit=10`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/pipeline/failed returns 200 with failed items', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/pipeline/failed`);
    expect(res.status).toBe(200);
    const body = await res.json() as unknown[];
    expect(Array.isArray(body)).toBe(true);
  });

  it('GET /api/caravan/entities/top は撤去済みで 404 を返す', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/entities/top`);
    expect(res.status).toBe(404);
  });

  it('GET /api/caravan/edges/invalidations returns 200 with invalidations', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/edges/invalidations`);
    expect(res.status).toBe(200);
    const body = await res.json() as Array<{ id: string; reason: string }>;
    expect(Array.isArray(body)).toBe(true);
    expect(body[0]?.id).toBe('inv-1');
    expect(body[0]?.reason).toBe('superseded');
  });

  it('GET /api/caravan/edges/invalidations supports since and limit params', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/caravan/edges/invalidations?since=2026-01-01T00:00:00.000Z&limit=10`);
    expect(res.status).toBe(200);
  });
});
