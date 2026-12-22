import { EventEmitter } from 'node:events';
import type * as http from 'node:http';

import { CommunityApiHandler } from '../CommunityApiHandler';
import type { CommunityApiNotifier } from '../CommunityApiHandler';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import type { TrailDatabase } from '@anytime-markdown/trail-db';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRes() {
  let statusCode = 0;
  const bodyChunks: string[] = [];
  const res = {
    writeHead: jest.fn((code: number) => { statusCode = code; }),
    end: jest.fn((data?: string) => { if (data) bodyChunks.push(data); }),
    get statusCode() { return statusCode; },
    get body() { return bodyChunks.join(''); },
    parsedBody() { return JSON.parse(bodyChunks.join('')); },
  } as unknown as http.ServerResponse & {
    statusCode: number;
    body: string;
    parsedBody(): unknown;
  };
  return res;
}

function makeReq(body: unknown): http.IncomingMessage {
  const emitter = new EventEmitter() as http.IncomingMessage;
  process.nextTick(() => {
    emitter.emit('data', Buffer.from(JSON.stringify(body)));
    emitter.emit('end');
  });
  return emitter;
}

function makeReqWithError(): http.IncomingMessage {
  const emitter = new EventEmitter() as http.IncomingMessage;
  process.nextTick(() => {
    emitter.emit('error', new Error('connection reset'));
  });
  return emitter;
}

function makeNotifier(): CommunityApiNotifier & { modelUpdated: number; graphUpdated: number } {
  let modelUpdated = 0;
  let graphUpdated = 0;
  return {
    get modelUpdated() { return modelUpdated; },
    get graphUpdated() { return graphUpdated; },
    notifyModelUpdated: () => { modelUpdated++; },
    notifyCodeGraphUpdated: () => { graphUpdated++; },
    refreshCodeGraphCache: async () => { /* noop */ },
  };
}

function makeLogger() {
  return {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: jest.fn(),
  };
}

function makeUrl(path: string, params: Record<string, string> = {}): URL {
  const url = new URL(`http://localhost${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('CommunityApiHandler', () => {
  let db: TrailDatabase;
  let handler: CommunityApiHandler;
  let notifier: ReturnType<typeof makeNotifier>;
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
    notifier = makeNotifier();
    logger = makeLogger();
    handler = new CommunityApiHandler(db, notifier, logger);
  });

  afterEach(() => {
    db.close();
  });

  // -------------------------------------------------------------------------
  //  Communities
  // -------------------------------------------------------------------------

  describe('listCommunities', () => {
    it('returns communities list', () => {
      const res = makeRes();
      handler.listCommunities(res as unknown as http.ServerResponse, makeUrl('/api/c4/communities', { repoName: 'r' }));
      expect(res.statusCode).toBe(200);
      const body = res.parsedBody() as { communities: unknown[] };
      expect(Array.isArray(body.communities)).toBe(true);
    });

    it('accepts repo query param as alias', () => {
      const res = makeRes();
      handler.listCommunities(res as unknown as http.ServerResponse, makeUrl('/api/c4/communities', { repo: 'r' }));
      expect(res.statusCode).toBe(200);
    });

    it('returns 400 when neither repoName nor repo provided', () => {
      const res = makeRes();
      handler.listCommunities(res as unknown as http.ServerResponse, makeUrl('/api/c4/communities'));
      expect(res.statusCode).toBe(400);
    });
  });

  describe('upsertCommunitySummaries', () => {
    it('returns 400 when repoName missing in body and query', async () => {
      const req = makeReq({ summaries: [] });
      const res = makeRes();
      await handler.upsertCommunitySummaries(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/summaries'));
      expect(res.statusCode).toBe(400);
    });

    it('returns 400 when summaries not an array', async () => {
      const req = makeReq({ repoName: 'r', summaries: 'not-array' });
      const res = makeRes();
      await handler.upsertCommunitySummaries(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/summaries'));
      expect(res.statusCode).toBe(400);
    });

    it('accepts repoName from query param', async () => {
      const req = makeReq({ summaries: [] });
      const res = makeRes();
      await handler.upsertCommunitySummaries(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/summaries', { repoName: 'r' }));
      expect(res.statusCode).toBe(200);
    });

    it('accepts repo alias in query', async () => {
      const req = makeReq({ summaries: [] });
      const res = makeRes();
      await handler.upsertCommunitySummaries(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/summaries', { repo: 'r' }));
      expect(res.statusCode).toBe(200);
    });

    // K5（FR-40）: 要約の書き手は文字列のときだけ保存する。HTTP の本文は型が保証されないため、
    // 文字列以外（数値・空文字）は「書き手不明」として NULL に倒す
    it('stores generatedBy only when it is a non-empty string', async () => {
      const req = makeReq({
        repoName: 'r',
        summaries: [
          { communityId: 0, name: 'A', summary: 'a', generatedBy: 'claude-opus-5-5' },
          { communityId: 1, name: 'B', summary: 'b', generatedBy: 42 },
          { communityId: 2, name: 'C', summary: 'c', generatedBy: '' },
        ],
      });
      const res = makeRes();
      await handler.upsertCommunitySummaries(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/summaries'));
      expect(res.statusCode).toBe(200);
      const byId = new Map(db.listCurrentCodeGraphCommunities('r').map((r) => [r.communityId, r.summaryGeneratedBy]));
      expect(byId.get(0)).toBe('claude-opus-5-5');
      expect(byId.get(1)).toBeNull();
      expect(byId.get(2)).toBeNull();
    });
  });

  describe('upsertCommunityMappings', () => {
    it('returns 400 when repoName missing', async () => {
      const req = makeReq({ mappings: [] });
      const res = makeRes();
      await handler.upsertCommunityMappings(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/mappings'));
      expect(res.statusCode).toBe(400);
    });

    it('returns 400 when mappings not an array', async () => {
      const req = makeReq({ repoName: 'r', mappings: 'not-array' });
      const res = makeRes();
      await handler.upsertCommunityMappings(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/mappings'));
      expect(res.statusCode).toBe(400);
    });

    it('upserts mappings successfully', async () => {
      const req = makeReq({ repoName: 'r', mappings: [] });
      const res = makeRes();
      await handler.upsertCommunityMappings(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/mappings'));
      expect(res.statusCode).toBe(200);
      expect(notifier.modelUpdated).toBe(1);
      expect(notifier.graphUpdated).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  //  readJsonBody via request error
  // -------------------------------------------------------------------------

  describe('readJsonBody error handling', () => {
    it('rejects when request emits error', async () => {
      const req = makeReqWithError();
      const res = makeRes();
      await handler.upsertCommunitySummaries(req, res as unknown as http.ServerResponse, makeUrl('/api/c4/communities/upsert-summaries', { repoName: 'r' }));
      expect(res.statusCode).toBe(500);
      expect(logger.error).toHaveBeenCalledWith('upsertCommunitySummaries failed', expect.any(Error));
      expect(notifier.modelUpdated).toBe(0);
    });
  });
});
