import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AgentStatusStore } from '../AgentStatusStore';
import { AgentStatusWorker } from '../AgentStatusWorker';
import {
  agentWorkerJsonPath,
  isWorkerAlive,
  removeWorkerInfo,
  workerBaseUrl,
  writeWorkerInfo,
} from '../agentWorkerInfo';

describe('isWorkerAlive', () => {
  let dir: string;
  let jsonPath: string;
  let server: http.Server | undefined;

  const record = (port: number, pid = process.pid, url = `http://127.0.0.1:${port}`): void =>
    writeWorkerInfo(jsonPath, {
      schemaVersion: 2,
      pid,
      host: '127.0.0.1',
      port,
      url,
      startedAt: '2026-12-20T00:00:00.000Z',
      dbPath: join(dir, 'x.db'),
    });
  /** 記録された pid・ポートを、ワーカーではない別のプロセスが使っている状態を作る。 */
  const serve = async (handler: http.RequestListener): Promise<number> => {
    const started = http.createServer(handler);
    server = started;
    await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
    return (started.address() as AddressInfo).port;
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'worker-info-'));
    jsonPath = agentWorkerJsonPath(dir);
  });
  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it('稼働中のワーカーは生存とみなす', async () => {
    const store = new AgentStatusStore(join(dir, 'agent-status.db'));
    const worker = new AgentStatusWorker(store);
    await worker.start(0);
    try {
      record(worker.port);
      expect(await isWorkerAlive(jsonPath)).toBe(true);
    } finally {
      await worker.stop();
      store.close();
    }
  });

  it('記録が無い・pid が死んでいるなら生存しない', async () => {
    expect(await isWorkerAlive(jsonPath)).toBe(false);
    record(1, 2 ** 30);
    expect(await isWorkerAlive(jsonPath)).toBe(false);
  });

  it('pid が生きていても、ポートで誰も待ち受けていなければ生存しない', async () => {
    const port = await serve(() => undefined);
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
    record(port);
    expect(await isWorkerAlive(jsonPath)).toBe(false);
  });

  it.each([
    ['別のサーバー', 'hello'],
    ['別の pid のワーカー', JSON.stringify({ version: 1, pid: 1 })],
  ])('%s が応答したら生存しない', async (_label, body) => {
    record(await serve((_req, res) => res.end(body)));
    expect(await isWorkerAlive(jsonPath)).toBe(false);
  });

  it('pid を返さない旧版のワーカーは生存とみなす', async () => {
    record(await serve((_req, res) => res.end(JSON.stringify({ version: 1, data: null }))));
    expect(await isWorkerAlive(jsonPath)).toBe(true);
  });

  it('応答が遅いだけなら生存とみなす（処理中のワーカーを二重に起動しない）', async () => {
    record(await serve(() => undefined));
    expect(await isWorkerAlive(jsonPath)).toBe(true);
  });

  it('記録の url ではなく、ループバックの記録ポートへ問い合わせる', async () => {
    // 記録の url が別の宛先を指していても、そこへは接続しない。
    const port = await serve((_req, res) => res.end(JSON.stringify({ version: 1, pid: process.pid })));
    record(port, process.pid, 'http://127.0.0.1:1');
    expect(await isWorkerAlive(jsonPath)).toBe(true);
  });

  it('記録のポートが不正なら生存しない', async () => {
    record(0);
    expect(await isWorkerAlive(jsonPath)).toBe(false);
  });

  it('removeWorkerInfo は、指定した pid の記録だけを消す', () => {
    record(1);
    removeWorkerInfo(jsonPath, process.pid + 1);
    expect(existsSync(jsonPath)).toBe(true);
    removeWorkerInfo(jsonPath, process.pid);
    expect(existsSync(jsonPath)).toBe(false);
  });
});

describe('workerBaseUrl', () => {
  it('ループバックと記録ポートから URL を組み立てる', () => {
    expect(workerBaseUrl({ port: 41234 })).toBe('http://127.0.0.1:41234');
  });

  it.each([0, -1, 65536, 1.5, Number.NaN])('ポート %p は受け付けない', (port) => {
    expect(workerBaseUrl({ port })).toBeUndefined();
  });
});
