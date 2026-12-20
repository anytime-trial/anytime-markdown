import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendStopHookSpool,
  claimStopHookSpool,
  stopHookSpoolPath,
} from '@anytime-markdown/agent-core';
import type { StopHookSpoolEvent } from '@anytime-markdown/agent-core';
import { drainStopHookSpoolOnce } from '../emergency/stopHookSpoolDrain';

const SERVER_URL = 'http://localhost:19842';

function flightReview(sessionId: string, endedAt = '2026-08-02T10:00:00.000Z'): StopHookSpoolEvent {
  return {
    kind: 'flight_review',
    payload: { sessionId, transcriptPath: '/tmp/t.jsonl', cwd: '/ws', endedAt },
  };
}

function safePoint(label: string): StopHookSpoolEvent {
  return {
    kind: 'safe_point',
    payload: {
      createdAt: '2026-08-02T10:00:00.000Z',
      commitHash: 'a'.repeat(40),
      branch: 'develop',
      worktree: '/ws',
      label,
      source: 'stop_hook',
      sessionId: 'session-1',
    },
  };
}

describe('stopHookSpoolDrain', () => {
  let repo: string;
  let airspaceDir: string;
  const fetchMock = jest.fn();
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'stop-hook-drain-repo-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    airspaceDir = join(repo, '.git', 'anytime');
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    rmSync(repo, { recursive: true, force: true });
  });

  it('posts drained events to the endpoint matching their kind and empties the spool', async () => {
    appendStopHookSpool(airspaceDir, flightReview('sess-1'));
    appendStopHookSpool(airspaceDir, safePoint('sp'));
    fetchMock.mockResolvedValue({ ok: true });

    const ingested = await drainStopHookSpoolOnce({
      getWorkspacePaths: () => [repo],
      getServerUrl: () => SERVER_URL,
    });

    expect(ingested).toBe(2);
    const urls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(urls).toEqual([
      `${SERVER_URL}/api/trail/flight-reviews`,
      `${SERVER_URL}/api/trail/safe-points`,
    ]);
    // body は payload そのもの（既存 API の期待形。kind の封筒は剥がす）
    const [, frInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(frInit.body as string)).toMatchObject({
      sessionId: 'sess-1',
      endedAt: '2026-08-02T10:00:00.000Z',
    });
    const [, spInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(spInit.body as string)).toMatchObject({
      commitHash: 'a'.repeat(40),
      source: 'stop_hook',
    });
    expect(existsSync(stopHookSpoolPath(airspaceDir))).toBe(false);
  });

  it('posts user_feedback to the user-feedback endpoint', async () => {
    const payload = { sessionId: 'sess-1', occurredAt: '2026-08-02T10:00:00.000Z', prompt: 'やり直して' };
    appendStopHookSpool(airspaceDir, { kind: 'user_feedback', payload });
    fetchMock.mockResolvedValue({ ok: true });

    await drainStopHookSpoolOnce({ getWorkspacePaths: () => [repo], getServerUrl: () => SERVER_URL });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${SERVER_URL}/api/trail/user-feedback`);
    expect(JSON.parse(init.body as string)).toEqual(payload);
  });

  it('consolidates flight_review events per session before posting (Stop fires every turn)', async () => {
    appendStopHookSpool(airspaceDir, flightReview('sess-1', '2026-08-02T10:00:00.000Z'));
    appendStopHookSpool(airspaceDir, flightReview('sess-1', '2026-08-02T10:05:00.000Z'));
    appendStopHookSpool(airspaceDir, flightReview('sess-2', '2026-08-02T10:01:00.000Z'));
    fetchMock.mockResolvedValue({ ok: true });

    const ingested = await drainStopHookSpoolOnce({
      getWorkspacePaths: () => [repo],
      getServerUrl: () => SERVER_URL,
    });

    expect(ingested).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(
      (c) => JSON.parse((c[1] as RequestInit).body as string) as { sessionId: string; endedAt: string },
    );
    expect(bodies.find((b) => b.sessionId === 'sess-1')?.endedAt).toBe('2026-08-02T10:05:00.000Z');
  });

  it('re-appends failed events for retry on the next cycle', async () => {
    appendStopHookSpool(airspaceDir, flightReview('sess-ok'));
    appendStopHookSpool(airspaceDir, safePoint('fails'));
    fetchMock.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false });

    const ingested = await drainStopHookSpoolOnce({
      getWorkspacePaths: () => [repo],
      getServerUrl: () => SERVER_URL,
    });

    expect(ingested).toBe(1);
    const remaining = claimStopHookSpool(airspaceDir).events;
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.kind).toBe('safe_point');
  });

  it('re-appends when fetch rejects (daemon down)', async () => {
    appendStopHookSpool(airspaceDir, flightReview('sess-down'));
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));

    const ingested = await drainStopHookSpoolOnce({
      getWorkspacePaths: () => [repo],
      getServerUrl: () => SERVER_URL,
    });

    expect(ingested).toBe(0);
    const remaining = claimStopHookSpool(airspaceDir).events;
    expect(remaining.map((e) => e.kind)).toEqual(['flight_review']);
  });

  it('is a no-op outside a git repository', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'stop-hook-drain-plain-'));
    try {
      const ingested = await drainStopHookSpoolOnce({
        getWorkspacePaths: () => [plain],
        getServerUrl: () => SERVER_URL,
      });
      expect(ingested).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('is a no-op when the spool is empty (no fetch)', async () => {
    const ingested = await drainStopHookSpoolOnce({
      getWorkspacePaths: () => [repo],
      getServerUrl: () => SERVER_URL,
    });
    expect(ingested).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  // リグレッション: anytimeTrail.workspace.path が存在しないディレクトリを指し、
  // フックが書く spool（workspaceFolders 側の git-common-dir）が 29 日間 drain されなかった
  // （2026-08-29〜09-26 実測・T-32）。設定値が解決できなくても他の候補ルートは drain する。
  it('drains the spool of every resolvable root even when the configured path does not exist', async () => {
    appendStopHookSpool(airspaceDir, flightReview('sess-orphaned'));
    fetchMock.mockResolvedValue({ ok: true });
    const warnings: string[] = [];

    const ingested = await drainStopHookSpoolOnce({
      getWorkspacePaths: () => ['/nonexistent/anytime-trade-tmp', repo],
      getServerUrl: () => SERVER_URL,
      warn: (m) => warnings.push(m),
    });

    expect(ingested).toBe(1);
    expect(existsSync(stopHookSpoolPath(airspaceDir))).toBe(false);
    expect(warnings.some((w) => w.includes('/nonexistent/anytime-trade-tmp'))).toBe(true);
  });

  it('drains each git-common-dir once when several roots share it (worktrees)', async () => {
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--allow-empty', '-q', '-m', 'init'], { cwd: repo });
    const wt = join(repo, '.wt');
    execFileSync('git', ['worktree', 'add', '-q', wt, '-b', 'wt'], { cwd: repo });
    appendStopHookSpool(airspaceDir, flightReview('sess-shared'));
    fetchMock.mockResolvedValue({ ok: true });

    const ingested = await drainStopHookSpoolOnce({
      getWorkspacePaths: () => [repo, wt],
      getServerUrl: () => SERVER_URL,
    });

    expect(ingested).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

});
