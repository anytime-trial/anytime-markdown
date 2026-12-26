// プロセスの同一性（pid + 起動時刻）。
//
// pid だけでは、コンテナ再起動などで番号が再利用されたときに、終了済みの所有者を
// 生存中と誤認する。Linux では `/proc/<pid>/stat` の起動時刻を併記して区別する。
// 起動時刻を読めない環境では pid の実在だけで判定する。
import { readFileSync } from 'node:fs';

export interface ProcessIdentity {
  readonly pid: number;
  /** `/proc/<pid>/stat` の starttime。読めない環境では null。 */
  readonly startTime: string | null;
}

interface ProcStat {
  readonly state: string;
  readonly startTime: string;
}

function readProcStat(pid: number): ProcStat | null {
  let raw: string;
  try {
    raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch {
    // /proc が無い OS か、終了済みの pid。どちらも呼び出し側が null として扱う通常の分岐。
    return null;
  }
  // comm は空白や括弧を含み得るため、最後の `)` より後ろだけを分割する。
  const fields = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
  const state = fields[0];
  const startTime = fields[19];
  return state && startTime ? { state, startTime } : null;
}

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM は「存在するが権限が無い」。それ以外（ESRCH）は不在。
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function currentProcessIdentity(): ProcessIdentity {
  return { pid: process.pid, startTime: readProcStat(process.pid)?.startTime ?? null };
}

export function isProcessAlive(identity: ProcessIdentity): boolean {
  const { pid, startTime } = identity;
  if (!Number.isSafeInteger(pid) || pid <= 0 || !pidExists(pid)) return false;
  const stat = readProcStat(pid);
  if (stat === null) return true;
  if (stat.state === 'Z') return false;
  return startTime === null || stat.startTime === startTime;
}
