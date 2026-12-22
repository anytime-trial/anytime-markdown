// 稼働中の TrailDataServer の接続先を、その DB（activity.db）の隣に公開する。
//
// 設定ポートが使用中だとサーバーは別ポートで起動する。クライアントが設定値を使い続けると、
// 同じポートを使う別ウィンドウのサーバーへ届き、記録が別ワークスペースの DB に混ざる。
// 「この DB を開いているサーバー」を DB と同じ場所に書くことで、取り違えを防ぐ。
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { currentProcessIdentity, isProcessAlive } from '@anytime-markdown/process-core';

const ENDPOINT_FILENAME = 'trail-server.json';
const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

interface ServerEndpoint {
  readonly url: string;
  readonly pid: number;
  readonly startTime: string | null;
}

export function serverEndpointPath(trailDbPath: string): string {
  return join(dirname(trailDbPath), ENDPOINT_FILENAME);
}

/** ファイル由来の URL へ送信するため、ローカルの http に限る。 */
function isLocalHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && LOCAL_HOSTNAMES.has(url.hostname);
  } catch {
    return false;
  }
}

function parseEndpoint(raw: string): ServerEndpoint | null {
  const value: unknown = JSON.parse(raw);
  if (typeof value !== 'object' || value === null) return null;
  const { url, pid, startTime } = value as Record<string, unknown>;
  if (typeof url !== 'string' || !isLocalHttpUrl(url)) return null;
  if (typeof pid !== 'number') return null;
  if (typeof startTime !== 'string' && startTime !== null) return null;
  return { url, pid, startTime };
}

function readEndpoint(trailDbPath: string): ServerEndpoint | null {
  try {
    return parseEndpoint(readFileSync(serverEndpointPath(trailDbPath), 'utf8'));
  } catch (err) {
    // 不在は「サーバー未起動」で通常。破損・権限は原因を残して、接続先不明として扱う。
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error(
        `[${new Date().toISOString()}] [WARN] server endpoint unreadable: ${serverEndpointPath(trailDbPath)}: ${String(err)}`,
      );
    }
    return null;
  }
}

/** 副作用: 自プロセスを、この DB のサーバーとしてファイルへ書く（置き換えは原子的）。 */
export function writeServerEndpoint(trailDbPath: string, url: string): void {
  const file = serverEndpointPath(trailDbPath);
  const endpoint: ServerEndpoint = { url, ...currentProcessIdentity() };
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(endpoint), { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, file);
}

/** 副作用: 自プロセスが書いた接続先だけを消す。後から起動した別サーバーの分は残す。 */
export function removeServerEndpoint(trailDbPath: string): void {
  if (readEndpoint(trailDbPath)?.pid !== process.pid) return;
  rmSync(serverEndpointPath(trailDbPath), { force: true });
}

/** この DB を開いている稼働中サーバーの URL。書いたプロセスが終了していれば undefined。 */
export function readLiveServerUrl(trailDbPath: string): string | undefined {
  const endpoint = readEndpoint(trailDbPath);
  return endpoint !== null && isProcessAlive(endpoint) ? endpoint.url : undefined;
}
