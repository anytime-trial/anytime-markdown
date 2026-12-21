// status/agentWorkerInfo.ts — agent-worker.json の読み書きと生存確認
//
// アトミックに書き込み、生存は pid とワーカー自身の応答で確かめる。
// SQLite を import しないため consumer 拡張からも安全に利用できる。

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentWorkerInfo } from './types';

// v2: token フィールド（書き込み系 Bearer 認証）を追加。
export const AGENT_WORKER_SCHEMA_VERSION = 2;

/** 生存確認に使うパス。旧版のワーカーはセッション ID `health` の照会と解釈して 200 を返す。 */
export const WORKER_HEALTH_PATH = '/api/agent-status/health';
const HEALTH_TIMEOUT_MS = 2000;
/** ワーカーは loopback にだけ bind する（AgentStatusWorker の BIND_HOST）。 */
const WORKER_HOST = '127.0.0.1';

/** ワークスペース直下の agent-worker.json のパスを返す */
export function agentWorkerJsonPath(workspaceRoot: string): string {
  return join(workspaceRoot, '.anytime', 'agent', 'agent-worker.json');
}

/** ワークスペース直下の agent-status.db のパスを返す */
export function agentStatusDbPath(workspaceRoot: string): string {
  return join(workspaceRoot, '.anytime', 'agent', 'agent-status.db');
}

export function readWorkerInfo(jsonPath: string): AgentWorkerInfo | undefined {
  if (!existsSync(jsonPath)) return undefined;
  try {
    return JSON.parse(readFileSync(jsonPath, 'utf8')) as AgentWorkerInfo;
  } catch (err) {
    console.error(`[agent-status] failed to read worker info ${jsonPath}: ${String(err)}`);
    return undefined;
  }
}

export function writeWorkerInfo(jsonPath: string, info: AgentWorkerInfo): void {
  mkdirSync(dirname(jsonPath), { recursive: true });
  const tmp = `${jsonPath}.tmp`;
  writeFileSync(tmp, JSON.stringify(info, null, 2));
  try {
    chmodSync(tmp, 0o600);
  } catch (err) {
    // tmpfs 等 chmod 非対応の FS では 0600 を付けられない。トークンを含むため警告する。
    console.warn(`[agent-status] failed to chmod 0600 worker info ${tmp}: ${String(err)}`);
  }
  renameSync(tmp, jsonPath);
}

/** agent-worker.json を消す。ownerPid を渡すと、別のワーカーが書いた記録は残す。 */
export function removeWorkerInfo(jsonPath: string, ownerPid?: number): void {
  if (ownerPid !== undefined && readWorkerInfo(jsonPath)?.pid !== ownerPid) return;
  rmSync(jsonPath, { force: true });
}

/**
 * ワーカーへの接続先を、記録の url ではなく loopback と記録ポートから組み立てる。
 * 記録の url をそのまま使うと、ファイルを書き換えるだけで Bearer トークン付きの要求を
 * 任意のホストへ送らせられる。ポートが TCP の範囲外なら undefined（接続しない）。
 */
export function workerBaseUrl(info: Pick<AgentWorkerInfo, 'port'>): string | undefined {
  const { port } = info;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined;
  return `http://${WORKER_HOST}:${port}`;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    const e = err as { code?: string };
    return e.code === 'EPERM';
  }
}

/**
 * 記録された URL で、記録どおりのワーカーが応答するか。
 *
 * OS やコンテナの再起動後は同じ pid を別のプロセスが使い得るため、pid の生存だけでは判断できない。
 * 応答が遅い場合は処理中とみなす。ここで死亡と判定すると、ワーカーを二重に起動してしまう。
 */
async function respondsAsWorker(info: AgentWorkerInfo): Promise<boolean> {
  const base = workerBaseUrl(info);
  if (base === undefined) return false;
  try {
    const res = await fetch(`${base}${WORKER_HEALTH_PATH}`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    const body = (await res.json()) as { version?: unknown; pid?: unknown };
    // 旧版のワーカーは pid を返さない。
    return typeof body.version === 'number' && (body.pid === undefined || body.pid === info.pid);
  } catch (err) {
    // 接続拒否・JSON でない応答は、そのポートにワーカーが居ないことを示す。
    return (err as { name?: string }).name === 'TimeoutError';
  }
}

/** agent-worker.json に記録されたワーカーが稼働しているか */
export async function isWorkerAlive(jsonPath: string): Promise<boolean> {
  const info = readWorkerInfo(jsonPath);
  return info !== undefined && isPidAlive(info.pid) && respondsAsWorker(info);
}
