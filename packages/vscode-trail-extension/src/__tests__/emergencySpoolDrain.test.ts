import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendEmergencySpool,
  claimEmergencySpool,
  emergencySpoolPath,
} from '@anytime-markdown/agent-core';
import type { EmergencySpoolEvent } from '@anytime-markdown/agent-core';
import { drainOnce, startEmergencySpoolDrain } from '../emergency/emergencySpoolDrain';

const SERVER_URL = 'http://localhost:19842';

function event(reason: string): EmergencySpoolEvent {
  return {
    occurredAt: '2026-07-16T10:00:00.000Z',
    event: 'anomaly_detected',
    reason,
    actor: 'agent',
    sessionId: 'session-1',
    detailJson: '{"kind":"loop_detected"}',
  };
}

describe('emergencySpoolDrain', () => {
  let repo: string;
  let airspaceDir: string;
  const fetchMock = jest.fn();
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'spool-drain-repo-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    airspaceDir = join(repo, '.git', 'anytime');
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    rmSync(repo, { recursive: true, force: true });
  });

  it('posts drained events to /api/trail/emergency-log and empties the spool', async () => {
    appendEmergencySpool(airspaceDir, event('first'));
    appendEmergencySpool(airspaceDir, { ...event('second'), event: 'kill_switch_on' });
    fetchMock.mockResolvedValue({ ok: true });

    const ingested = await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => SERVER_URL });

    expect(ingested).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SERVER_URL}/api/trail/emergency-log`);
    expect(JSON.parse(init.body as string)).toMatchObject({
      event: 'anomaly_detected',
      reason: 'first',
      actor: 'agent',
    });
    expect(existsSync(emergencySpoolPath(airspaceDir))).toBe(false);
  });

  it('re-appends failed events for retry on the next cycle', async () => {
    appendEmergencySpool(airspaceDir, event('ok'));
    appendEmergencySpool(airspaceDir, event('fails'));
    fetchMock.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });

    const ingested = await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => SERVER_URL });

    expect(ingested).toBe(1);
    const remaining = claimEmergencySpool(airspaceDir).events;
    expect(remaining.map((e) => e.reason)).toEqual(['fails']);
  });

  it('re-appends when fetch rejects (daemon down)', async () => {
    appendEmergencySpool(airspaceDir, event('down'));
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));

    const ingested = await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => SERVER_URL });

    expect(ingested).toBe(0);
    const remaining = claimEmergencySpool(airspaceDir).events;
    expect(remaining.map((e) => e.reason)).toEqual(['down']);
  });

  it('is a no-op outside a git repository', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'spool-drain-plain-'));
    try {
      const ingested = await drainOnce({ getWorkspacePaths: () => [plain], getServerUrl: () => SERVER_URL });
      expect(ingested).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('is a no-op when no workspace is open', async () => {
    const ingested = await drainOnce({ getWorkspacePaths: () => [undefined], getServerUrl: () => SERVER_URL });
    expect(ingested).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is a no-op when the spool is empty (no fetch)', async () => {
    const ingested = await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => SERVER_URL });
    expect(ingested).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // リグレッション: 読み出した時点で spool を消していたため、送信中にウィンドウが閉じると未送信分が消えた。
  it('keeps every event on disk while a POST is in flight', async () => {
    appendEmergencySpool(airspaceDir, event('in-flight'));
    appendEmergencySpool(airspaceDir, event('waiting'));
    const onDisk: string[] = [];
    fetchMock.mockImplementation(async () => {
      const files = readdirSync(airspaceDir).map((f) => readFileSync(join(airspaceDir, f), 'utf8'));
      onDisk.push(files.join(''));
      return { ok: true };
    });

    await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => SERVER_URL });

    expect(onDisk).toHaveLength(2);
    for (const content of onDisk) {
      expect(content).toContain('in-flight');
      expect(content).toContain('waiting');
    }
    expect(readdirSync(airspaceDir)).toEqual([]);
  });

  // リグレッション: 設定ポートへ送ると、そのポートを使う別ウィンドウの DB に記録が混ざる。
  it('leaves the spool untouched until this window is connected to its own daemon', async () => {
    appendEmergencySpool(airspaceDir, event('pending'));

    const ingested = await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => undefined });

    expect(ingested).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(existsSync(emergencySpoolPath(airspaceDir))).toBe(true);
  });

  it('stops sending and keeps the rest when the daemon disconnects midway', async () => {
    appendEmergencySpool(airspaceDir, event('sent'));
    appendEmergencySpool(airspaceDir, event('kept'));
    let url: string | undefined = SERVER_URL;
    fetchMock.mockImplementation(async () => {
      url = undefined;
      return { ok: true };
    });

    const ingested = await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => url });

    expect(ingested).toBe(1);
    expect(claimEmergencySpool(airspaceDir).events.map((e) => e.reason)).toEqual(['kept']);
  });

  it('gives up after one unreachable POST and retries that event last', async () => {
    for (const r of ['stuck', 'b', 'c']) appendEmergencySpool(airspaceDir, event(r));
    fetchMock.mockRejectedValue(new Error('timeout'));

    await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => SERVER_URL });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(claimEmergencySpool(airspaceDir).events.map((e) => e.reason)).toEqual(['b', 'c', 'stuck']);
  });

  it('waits and resends when the server rate-limits a long backlog', async () => {
    for (let i = 0; i < 61; i++) appendEmergencySpool(airspaceDir, event(`e${i}`));
    let windowCount = 0;
    fetchMock.mockImplementation(async () => (++windowCount > 60 ? { ok: false, status: 429 } : { ok: true }));
    const sleep = jest.fn(async () => {
      windowCount = 0;
    });

    const ingested = await drainOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => SERVER_URL, sleep });

    expect(ingested).toBe(61);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('sends the backlog as soon as the daemon connects, without overlapping runs', async () => {
    appendEmergencySpool(airspaceDir, event('backlog'));
    let url: string | undefined;
    let release: () => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise((resolve) => { release = () => resolve({ ok: true }); }));
    const drain = startEmergencySpoolDrain({ getWorkspacePaths: () => [repo], getServerUrl: () => url });
    try {
      await new Promise((resolve) => setImmediate(resolve));
      expect(fetchMock).not.toHaveBeenCalled();

      url = SERVER_URL;
      drain.drainNow();
      appendEmergencySpool(airspaceDir, event('later'));
      drain.drainNow();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      release();
      await new Promise((resolve) => setImmediate(resolve));
      expect(claimEmergencySpool(airspaceDir).events.map((e) => e.reason)).toEqual(['later']);
    } finally {
      drain.dispose();
    }
  });
});
