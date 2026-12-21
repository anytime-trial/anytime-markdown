import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';

import { WorkerStatusSource } from '../WorkerStatusSource';

describe('WorkerStatusSource の接続先', () => {
  let root: string;
  let server: http.Server;
  let port: number;
  const writeRecord = (record: object): void => {
    fs.mkdirSync(path.join(root, '.anytime', 'agent'), { recursive: true });
    fs.writeFileSync(path.join(root, '.anytime', 'agent', 'agent-worker.json'), JSON.stringify(record));
  };

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-source-'));
    server = http.createServer((_req, res) => res.end(JSON.stringify({ data: [{ sessionId: 's1' }] })));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('記録の url ではなく、loopback の記録ポートへ問い合わせる', async () => {
    writeRecord({ port, url: 'http://127.0.0.1:1' });
    const rows = await new WorkerStatusSource(root).queryAll();
    expect(rows).toEqual([{ sessionId: 's1' }]);
  });

  it.each([0, 65536, '19999', undefined])('記録のポートが %p なら問い合わせない', async (bad) => {
    writeRecord({ port: bad, url: `http://127.0.0.1:${port}` });
    const logError = jest.fn();
    const rows = await new WorkerStatusSource(root, 2000, logError).queryAll();
    expect(rows).toEqual([]);
    expect(logError).not.toHaveBeenCalled();
  });
});
