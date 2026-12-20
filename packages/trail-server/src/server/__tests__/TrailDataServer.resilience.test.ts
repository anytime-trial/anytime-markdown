// trail-daemon を 1 リクエストで落とせる経路の回帰テスト。
//
// ws をモックすると「WebSocketServer が HTTP サーバーの error を再 emit する」挙動が消え、
// ポート競合の不具合を再現できない。このファイルは実物の ws と実ソケットで検証する。
import * as http from 'node:http';
import * as net from 'node:net';

import { WebSocket } from 'ws';

import type { TrailDatabase } from '@anytime-markdown/trail-db';

import { makeMockLogger } from '../../__test-helpers__/mockLogger';
import { createTestTrailDatabase } from '../../__tests__/support/createTestDb';
import { TrailDataServer } from '../TrailDataServer';

interface RawResponse {
  readonly status: number;
  readonly body: string;
}

/** fetch は URL を正規化し Origin を自由に付けられないため、生の http.request で送る。 */
function send(
  port: number,
  method: string,
  rawPath: string,
  headers: http.OutgoingHttpHeaders = {},
  body = '',
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: rawPath, headers }, (res) => {
      let acc = '';
      res.on('data', (c: Buffer) => { acc += c.toString(); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: acc }));
    });
    req.setTimeout(2000, () => req.destroy(new Error('no response')));
    req.on('error', reject);
    req.end(body);
  });
}

const JSON_TYPE = { 'Content-Type': 'application/json' } as const;

describe('TrailDataServer resilience', () => {
  let db: TrailDatabase;
  let server: TrailDataServer;
  let port: number;

  beforeEach(async () => {
    db = await createTestTrailDatabase();
    server = new TrailDataServer('/tmp', db, makeMockLogger());
    await server.start(0);
    port = server.port;
  });

  afterEach(async () => {
    await server.stop();
    db.close();
  });

  describe('ポート競合', () => {
    it('使用中のポートでは reject し、同じインスタンスで別ポートに起動し直せる', async () => {
      const blocker = net.createServer();
      await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
      const busyPort = (blocker.address() as net.AddressInfo).port;
      const second = new TrailDataServer('/tmp', db, makeMockLogger());
      try {
        await expect(second.start(busyPort)).rejects.toThrow(/already in use/);
        await second.start(0);
        expect(second.isRunning).toBe(true);
        expect(second.port).not.toBe(busyPort);
      } finally {
        await second.stop();
        await new Promise<void>((resolve) => blocker.close(() => resolve()));
      }
    });
  });

  describe('不正な URL', () => {
    it.each([
      ['/api/trail/sessions/%E0'],
      ['/api/trail/sessions/%E0/commits'],
      ['/api/trail/days/%E0/tool-metrics'],
      ['/api/caravan/drift/events/%E0'],
      ['//'],
    ])('GET %s は 400 を返し、サーバーは応答し続ける', async (rawPath) => {
      expect((await send(port, 'GET', rawPath)).status).toBe(400);
      expect((await send(port, 'GET', '/api/trail/sessions')).status).toBe(200);
    });
  });

  describe('不正な JSON 本文', () => {
    const routes: ReadonlyArray<readonly [string, string]> = [
      ['POST', '/api/c4/manual-elements?repoName=r'],
      ['POST', '/api/c4/manual-relationships?repoName=r'],
      ['POST', '/api/c4/manual-groups?repoName=r'],
      ['PATCH', '/api/c4/manual-groups/g1?repoName=r'],
    ];
    it.each(routes.flatMap(([m, p]) => ['', '{broken', 'null'].map((b) => [m, p, b] as const)))(
      '%s %s に本文 %j を送ると 400',
      async (method, rawPath, body) => {
        expect((await send(port, method, rawPath, JSON_TYPE, body)).status).toBe(400);
      },
    );

    it('PATCH manual-elements に壊れた本文を送ると 400', async () => {
      const id = db.saveManualElement('r', { type: 'person', name: 'A', external: false, parentId: null });
      const res = await send(port, 'PATCH', `/api/c4/manual-elements/${id}?repoName=r`, JSON_TYPE, '{broken');
      expect(res.status).toBe(400);
    });
  });

  it('非同期ハンドラの想定外エラーは詳細を伏せた 500 になる', async () => {
    jest.spyOn(db, 'saveManualGroup').mockImplementation(() => { throw new Error('secret detail'); });
    const res = await send(
      port, 'POST', '/api/c4/manual-groups?repoName=r', JSON_TYPE, JSON.stringify({ memberIds: ['a', 'b'] }),
    );
    expect(res.status).toBe(500);
    expect(res.body).not.toContain('secret detail');
  });

  it('同期ハンドラの想定外エラーも 500 になる', async () => {
    jest.spyOn(db, 'getManualGroups').mockImplementation(() => { throw new Error('boom'); });
    expect((await send(port, 'GET', '/api/c4/manual-groups?repoName=r')).status).toBe(500);
  });

  describe('外部オリジンからの変更系リクエスト', () => {
    const mutations: ReadonlyArray<readonly [string, string]> = [
      ['POST', '/api/analyze/current'],
      ['POST', '/api/analyze/all'],
      ['POST', '/api/analyze-all/pause'],
      ['POST', '/api/analyze-all/resume'],
      ['POST', '/api/trail/refresh'],
      ['POST', '/api/trail/token-budget'],
      ['POST', '/api/c4/manual-relationships?repoName=r'],
      ['DELETE', '/api/c4/manual-groups/g1?repoName=r'],
    ];
    it.each(mutations)('%s %s は 403', async (method, rawPath) => {
      const res = await send(port, method, rawPath, { Origin: 'https://evil.example' }, '{}');
      expect(res.status).toBe(403);
    });

    it('sandbox iframe 等の Origin: null も 403', async () => {
      expect((await send(port, 'POST', '/api/analyze-all/pause', { Origin: 'null' })).status).toBe(403);
    });

    it('拒否したリクエストは DB を変更しない', async () => {
      await send(
        port, 'POST', '/api/c4/manual-relationships?repoName=r',
        { Origin: 'https://evil.example' }, JSON.stringify({ fromId: 'a', toId: 'b' }),
      );
      expect(db.getManualRelationships('r')).toHaveLength(0);
    });

    it.each([
      ['ビューア (localhost)', { Origin: 'http://localhost:19841' }],
      ['ビューア (127.0.0.1)', { Origin: 'http://127.0.0.1:3000' }],
      ['Origin を送らない CLI / フック / MCP', {}],
    ])('%s は従来どおり通る', async (_label, headers) => {
      const res = await send(
        port, 'POST', '/api/c4/manual-relationships?repoName=r',
        { ...JSON_TYPE, ...headers }, JSON.stringify({ fromId: 'a', toId: 'b' }),
      );
      expect(res.status).toBe(201);
    });
  });

  it('WebSocket クライアントが不正なフレームを送っても落ちない', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const closed = new Promise<void>((resolve) => ws.once('close', () => resolve()));
    // RSV ビットを立てた不正フレーム。サーバー側 ws は protocol error を emit する。
    (ws as unknown as { _socket: net.Socket })._socket.write(Buffer.from([0xf1, 0x80, 0, 0, 0, 0]));
    await closed;
    expect((await send(port, 'GET', '/api/trail/sessions')).status).toBe(200);
  });

  it('文字列化できない値を含む WebSocket メッセージでも落ちない', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.send('{"type":"perf-report","metric":{"toString":1,"valueOf":1},"ms":1}');
    // pong が返る = 直前のメッセージの処理を終えて、接続が生きている
    await new Promise<void>((resolve) => { ws.once('pong', () => resolve()); ws.ping(); });
    ws.terminate();
    expect((await send(port, 'GET', '/api/trail/sessions')).status).toBe(200);
  });
});
