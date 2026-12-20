import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { currentProcessIdentity, isProcessAlive } from '../processIdentity';
import {
  readLiveServerUrl,
  removeServerEndpoint,
  serverEndpointPath,
  writeServerEndpoint,
} from '../serverEndpoint';

function deadPid(): number {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

describe('processIdentity', () => {
  it('自プロセスは生存、終了済みの pid は不在と判定する', () => {
    expect(isProcessAlive(currentProcessIdentity())).toBe(true);
    expect(isProcessAlive({ pid: deadPid(), startTime: null })).toBe(false);
  });

  it('pid が再利用されて起動時刻が違えば、元の所有者は不在と判定する', () => {
    if (currentProcessIdentity().startTime === null) return; // /proc の無い OS では区別できない
    expect(isProcessAlive({ pid: process.pid, startTime: '1' })).toBe(false);
  });

  it.each([0, -1, 1.5, Number.NaN])('不正な pid %p は不在と判定する', (pid) => {
    expect(isProcessAlive({ pid, startTime: null })).toBe(false);
  });
});

describe('serverEndpoint', () => {
  let dir: string;
  let dbPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'server-endpoint-'));
    dbPath = join(dir, 'db', 'activity.db');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('書いた接続先を同じ DB のパスから読める。別の DB からは見えない', () => {
    writeServerEndpoint(dbPath, 'http://localhost:19842');
    expect(readLiveServerUrl(dbPath)).toBe('http://localhost:19842');
    expect(readLiveServerUrl(join(dir, 'other', 'activity.db'))).toBeUndefined();
  });

  it('書いたプロセスが終了していれば接続先なしとして扱う', () => {
    writeServerEndpoint(dbPath, 'http://localhost:19842');
    writeFileSync(
      serverEndpointPath(dbPath),
      JSON.stringify({ url: 'http://localhost:19842', pid: deadPid(), startTime: null }),
    );
    expect(readLiveServerUrl(dbPath)).toBeUndefined();
  });

  it.each([
    ['壊れた JSON', '{broken'],
    ['外部ホスト', JSON.stringify({ url: 'http://example.com', pid: process.pid, startTime: null })],
    ['http 以外', JSON.stringify({ url: 'file:///etc/passwd', pid: process.pid, startTime: null })],
  ])('%s は接続先として採用しない', (_label, content) => {
    writeServerEndpoint(dbPath, 'http://localhost:19842');
    writeFileSync(serverEndpointPath(dbPath), content);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(readLiveServerUrl(dbPath)).toBeUndefined();
    errorSpy.mockRestore();
  });

  it('削除は自プロセスの分だけ。別プロセスが書いた接続先は残す', () => {
    writeServerEndpoint(dbPath, 'http://localhost:19842');
    removeServerEndpoint(dbPath);
    expect(existsSync(serverEndpointPath(dbPath))).toBe(false);

    writeFileSync(
      serverEndpointPath(dbPath),
      JSON.stringify({ url: 'http://localhost:19843', pid: process.ppid, startTime: null }),
    );
    removeServerEndpoint(dbPath);
    expect(existsSync(serverEndpointPath(dbPath))).toBe(true);
  });
});
