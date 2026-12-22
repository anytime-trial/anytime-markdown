// この取り決めはコードを共有せずに守っており、変えるとエディタのロックが黙って効かなくなる。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkerStatusSource } from '../../vscode-markdown-extension/src/claude/WorkerStatusSource';
import { AgentStatusStore } from '../src/status/AgentStatusStore';
import { AgentStatusWorker } from '../src/status/AgentStatusWorker';
import { agentWorkerJsonPath, writeWorkerInfo, AGENT_WORKER_SCHEMA_VERSION } from '../src/status/agentWorkerInfo';

test('ワーカーの編集状況を markdown 拡張が同じ契約で読む', async () => {
  const root = mkdtempSync(join(tmpdir(), 'worker-status-contract-'));
  const dbPath = join(root, 'agent-status.db');
  const store = new AgentStatusStore(dbPath);
  const token = 'contract-token';
  const worker = new AgentStatusWorker(store, token);
  const logError = jest.fn<void, [string]>();
  try {
    await worker.start(0);
    writeWorkerInfo(agentWorkerJsonPath(root), {
      schemaVersion: AGENT_WORKER_SCHEMA_VERSION,
      pid: process.pid,
      host: '127.0.0.1',
      port: worker.port,
      url: worker.url,
      startedAt: '2026-12-22T00:00:00.000Z',
      dbPath,
      token,
    });
    const expected = [
      { sessionId: 'editing', editing: true, file: '/ws/editing.md', updatedAt: '2026-12-22T01:02:03.000Z' },
      { sessionId: 'idle', editing: false, file: '/ws/idle.md', updatedAt: '2026-12-22T01:02:04.000Z' },
    ];
    for (const row of expected) {
      const response = await fetch(`${worker.url}/api/agent-status/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(row),
      });
      expect(response.status).toBe(200);
    }
    const rows = await new WorkerStatusSource(root, 2000, logError).queryAll();
    expect(rows).toHaveLength(2);
    for (const expectedRow of expected) {
      const row = rows.find((value) => value.sessionId === expectedRow.sessionId);
      expect(row).toBeDefined();
      expect(typeof row?.sessionId).toBe('string');
      expect(typeof row?.editing).toBe('boolean');
      expect(typeof row?.file).toBe('string');
      expect(typeof row?.updatedAt).toBe('string');
      expect(row).toMatchObject(expectedRow);
    }
    expect(logError).not.toHaveBeenCalled();
  } finally {
    await worker.stop();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
