jest.mock('ws', () => ({
  WebSocketServer: jest.fn(() => ({ on: jest.fn(), close: jest.fn((cb?: () => void) => cb?.()) })),
}));

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { TrailDataServer } from '../TrailDataServer';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import { seedManualCorrection } from '../../__tests__/support/seedFlightRecord';
import { FlightRecordDatabase, type TrailDatabase } from '@anytime-markdown/trail-db';

describe('/api/trail/flight-reviews/:sessionId PATCH（成否の訂正は log.md から。spec 31.trail/24 FR-JL-12）', () => {
  let server: TrailDataServer;
  let db: TrailDatabase;
  let port: number;
  let dbDir: string;
  let flightDb: FlightRecordDatabase;
  let caravanDbPath: string;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
    dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flight-record-'));
    caravanDbPath = path.join(dbDir, 'caravan-book.db');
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

  function seed(sessionId: string, endedAt = '2026-07-17T10:00:00.000Z'): void {
    flightDb.upsertFlightReviewFromMachine({
      sessionId,
      workspacePath: '/ws',
      startedAt: null,
      endedAt,
      durationSeconds: null,
      toolCallCount: 0,
      toolFailureCount: 0,
      reworkCount: 0,
    });
  }

  function patchReview(
    sessionId: string,
    payload: unknown,
    contentType = 'application/json',
  ): Promise<Response> {
    return fetch(`http://127.0.0.1:${port}/api/trail/flight-reviews/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': contentType },
      body: JSON.stringify(payload),
    });
  }

  async function getReviews(query = ''): Promise<Array<Record<string, unknown>>> {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/flight-reviews${query}`);
    return ((await res.json()) as { flightReviews: Array<Record<string, unknown>> }).flightReviews;
  }

  // 成否・タグ・メモの訂正は log.md の `振り返り訂正` だけが書き込み口（spec 31.trail/24 FR-JL-12）
  it('outcome / tags / notes の PATCH は 400 で拒否し、何も書かない', async () => {
    seed('sess-m1');
    for (const payload of [{ outcome: 'achieved' }, { tags: ['release'] }, { notes: '確認済み' }]) {
      const res = await patchReview('sess-m1', payload);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toContain('振り返り訂正');
    }
    const reviews = await getReviews('?sessionId=sess-m1');
    expect(reviews[0]?.['outcomeSource']).toBe('machine');
    expect(reviews[0]?.['outcome']).toBe('unknown');
  });

  it('更新対象フィールドが 1 つも無い body は 400', async () => {
    seed('sess-m3');
    expect((await patchReview('sess-m3', {})).status).toBe(400);
    expect((await patchReview('sess-m3', { unknownField: 1 })).status).toBe(400);
  });

  it('非 JSON Content-Type は 415 で拒否する（CSRF ガード）', async () => {
    seed('sess-m4');
    expect((await patchReview('sess-m4', { rationaleAuditStatus: 'valid' }, 'text/plain')).status).toBe(415);
  });

  it('GET は since / limit でフィルタできる（FR-5）', async () => {
    seed('s1', '2026-07-17T09:00:00.000Z');
    seed('s2', '2026-07-17T10:00:00.000Z');
    seed('s3', '2026-07-17T11:00:00.000Z');
    expect(await getReviews('?since=2026-07-17T10:00:00.000Z')).toHaveLength(2);
    expect((await getReviews('?limit=1')).map((r) => r['sessionId'])).toEqual(['s3']);
  });

  it('記録済みの事後修正指示を GET で読める', async () => {
    db.recordUserFeedbackEntry({
      sessionId: 'sess-fb',
      occurredAt: '2026-07-17T00:00:00.000Z',
      promptExcerpt: 'やり直して',
      matchedPattern: 'やり直',
    });
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/user-feedback?sessionId=sess-fb`);
    const body = (await res.json()) as { userFeedback: Array<Record<string, unknown>> };
    expect(body.userFeedback.map((f) => f['promptExcerpt'])).toEqual(['やり直して']);
  });

  // 記録用フックの廃止に伴い受け口も閉じた。旧版の拡張が送ってきても書き込まない。
  it.each(['flight-reviews', 'user-feedback'])('POST /api/trail/%s は受け付けない', async (path_) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/${path_}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'x', endedAt: '2026-07-17T00:00:00.000Z', occurredAt: '2026-07-17T00:00:00.000Z', prompt: 'やり直し' }),
    });
    expect(res.status).toBe(404);
    expect(await getReviews('?sessionId=x')).toEqual([]);
  });

  it('GET は outcome / tag でフィルタできる（FR-15）', async () => {
    seed('sess-f1', '2026-07-17T09:00:00.000Z');
    seed('sess-f2', '2026-07-17T10:00:00.000Z');
    seedManualCorrection(caravanDbPath, 'sess-f2', { outcome: 'achieved', tags: ['release'] });

    const achieved = await getReviews('?outcome=achieved');
    expect(achieved).toHaveLength(1);
    expect(achieved[0]?.['sessionId']).toBe('sess-f2');
    expect(await getReviews('?outcome=unknown')).toHaveLength(1);
    const tagged = await getReviews('?tag=release');
    expect(tagged).toHaveLength(1);
    expect(tagged[0]?.['sessionId']).toBe('sess-f2');
    expect(await getReviews('?tag=rel')).toHaveLength(0);
  });

  it('GET の enum 外 outcome は 400', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/flight-reviews?outcome=bogus`);
    expect(res.status).toBe(400);
  });
});

describe('/api/trail/flight-reviews/:sessionId PATCH rationaleAuditStatus (Phase 6 S4)', () => {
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
    flightDb = new FlightRecordDatabase(caravanDbPath);
    flightDb.init();
  });

  afterEach(async () => {
    await server.stop();
    db.close();
    flightDb.close();
    fs.rmSync(dbDir, { recursive: true, force: true });
  });

  function seed(sessionId: string): void {
    flightDb.upsertFlightReviewFromMachine({
      sessionId,
      workspacePath: '/ws',
      startedAt: null,
      endedAt: '2026-07-17T10:00:00.000Z',
      durationSeconds: null,
      toolCallCount: 0,
      toolFailureCount: 0,
      reworkCount: 0,
    });
  }

  function patchReview(sessionId: string, payload: unknown): Promise<Response> {
    return fetch(`http://127.0.0.1:${port}/api/trail/flight-reviews/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async function getReview(sessionId: string): Promise<Record<string, unknown> | undefined> {
    const res = await fetch(`http://127.0.0.1:${port}/api/trail/flight-reviews?sessionId=${sessionId}`);
    return ((await res.json()) as { flightReviews: Array<Record<string, unknown>> }).flightReviews[0];
  }

  it('rationaleAuditStatus 単独更新で outcome_source は変化しない（FR-21 / FR-22）', async () => {
    seed('sess-r1');
    const res = await patchReview('sess-r1', { rationaleAuditStatus: 'valid' });
    expect(res.status).toBe(200);

    const review = await getReview('sess-r1');
    expect(review?.['rationaleAuditStatus']).toBe('valid');
    expect(review?.['outcomeSource']).toBe('machine');
  });

  it('enum 外の rationaleAuditStatus は 400・不存在は 404（FR-22）', async () => {
    seed('sess-r2');
    expect((await patchReview('sess-r2', { rationaleAuditStatus: 'great' })).status).toBe(400);
    expect((await patchReview('missing', { rationaleAuditStatus: 'valid' })).status).toBe(404);
    const review = await getReview('sess-r2');
    expect(review?.['rationaleAuditStatus']).toBe('unaudited');
  });

  it('outcome 系と併送すると全体を 400 で拒否し、監査も適用しない（部分適用しない）', async () => {
    seed('sess-r3');
    const res = await patchReview('sess-r3', { outcome: 'achieved', rationaleAuditStatus: 'needs_fix' });
    expect(res.status).toBe(400);

    const review = await getReview('sess-r3');
    expect(review?.['outcomeSource']).toBe('machine');
    expect(review?.['rationaleAuditStatus']).toBe('unaudited');
  });
});
