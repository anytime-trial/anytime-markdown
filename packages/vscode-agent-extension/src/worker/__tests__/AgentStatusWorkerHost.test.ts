import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { AgentStatusWorkerHost } from '../AgentStatusWorkerHost';

/** 実プロセスを起動して確かめる。ワーカーの代わりに、起動を記録するだけのスクリプトを使う。 */
describe('AgentStatusWorkerHost', () => {
  const FAST = { checkIntervalMs: 50, initialBackoffMs: 20, maxBackoffMs: 80 };
  let dir: string;
  let starts: string;
  let host: AgentStatusWorkerHost;
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

  const createHost = (script: string): AgentStatusWorkerHost => {
    const scriptPath = path.join(dir, 'worker.js');
    fs.writeFileSync(
      scriptPath,
      `require('node:fs').appendFileSync(${JSON.stringify(starts)}, process.pid + '\\n');\n${script}`,
    );
    return new AgentStatusWorkerHost({ workspaceRoot: dir, workerScriptPath: scriptPath, logger, ...FAST });
  };
  const pids = (): number[] =>
    fs.existsSync(starts) ? fs.readFileSync(starts, 'utf8').trim().split('\n').map(Number) : [];
  const waitFor = async (condition: () => boolean): Promise<void> => {
    const deadline = Date.now() + 8000;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error(`timeout: started ${pids().length} time(s)`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const isAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-host-'));
    starts = path.join(dir, 'starts.log');
  });
  afterEach(async () => {
    host.dispose();
    await waitFor(() => pids().every((pid) => !isAlive(pid)));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('ワーカーが途中で終了したら起動し直す', async () => {
    host = createHost('setInterval(() => {}, 1000);');
    host.start();
    await waitFor(() => pids().length === 1);
    process.kill(pids()[0], 'SIGKILL');
    await waitFor(() => pids().length === 2);
    expect(isAlive(pids()[1])).toBe(true);
  });

  it('起動直後に落ち続けても、起動を試み続ける', async () => {
    host = createHost('process.exit(1);');
    host.start();
    await waitFor(() => pids().length >= 3);
  });

  it('他のウィンドウのワーカーが居なくなったら、自分で起動する', async () => {
    host = createHost('setInterval(() => {}, 1000);');
    const http = await import('node:http');
    const other = http.createServer((_req, res) => res.end(JSON.stringify({ version: 1, pid: process.pid })));
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const { port } = other.address() as { port: number };
    const jsonPath = path.join(dir, '.anytime', 'agent', 'agent-worker.json');
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify({ pid: process.pid, port, url: `http://127.0.0.1:${port}` }));

    host.start();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(pids()).toEqual([]);

    other.closeAllConnections();
    await new Promise<void>((resolve) => other.close(() => resolve()));
    await waitFor(() => pids().length === 1);
  });

  it('dispose の後は起動し直さない', async () => {
    host = createHost('setInterval(() => {}, 1000);');
    host.start();
    await waitFor(() => pids().length === 1);
    host.dispose();
    await waitFor(() => !isAlive(pids()[0]));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(pids()).toHaveLength(1);
  });
});
