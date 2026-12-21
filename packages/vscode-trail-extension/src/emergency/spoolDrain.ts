// フック記録 spool の定期 drain（emergencySpoolDrain / stopHookSpoolDrain 共通）。
//
// activate 直後 + 60 秒周期で spool を引き取り、daemon の HTTP API へ 1 件ずつ POST する。
// 引き取った記録は、送信結果が確定するまでディスクに残す。送信中にウィンドウが閉じても、
// 次回の引き取りで再送される（at-least-once。再送はサーバー側の冪等 INSERT / upsert が吸収する）。
import type { JsonlSpoolClaim } from '@anytime-markdown/agent-core';

import { TrailLogger } from '../utils/TrailLogger';
import { resolveSpoolDrainDirs } from './spoolDrainRoots';

const DRAIN_INTERVAL_MS = 60_000;
const POST_TIMEOUT_MS = 3000;
const HTTP_TOO_MANY_REQUESTS = 429;
/** レート制限の窓（1 秒）を確実に抜ける待ち時間と、1 件あたりの再送回数。 */
const RATE_LIMIT_WAIT_MS = 1100;
const RATE_LIMIT_RETRIES = 3;

export interface SpoolDrainDeps {
  /** drain 候補ルート（設定値・workspaceFolders・lep.json gitRoots）。git-common-dir 単位で重複排除される（T-32）。 */
  getWorkspacePaths: () => readonly (string | undefined)[];
  /**
   * このウィンドウが使っている daemon の URL。未接続なら undefined を返す。
   * 設定ポートで代用しない。別ウィンドウの daemon が使用中だと、記録がその DB に混ざる。
   */
  getServerUrl: () => string | undefined;
  /** 省略時は TrailLogger.warn。テストで警告を捕捉するために差し替える。 */
  warn?: (message: string) => void;
  /** テスト用の差し替え口。 */
  sleep?: (ms: number) => Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface SpoolDrainSource<T> {
  readonly label: string;
  readonly claim: (dir: string, onError: (message: string) => void) => JsonlSpoolClaim<T>;
  /** 送信前の縮約。省略時はそのまま送る。 */
  readonly consolidate?: (events: readonly T[]) => readonly T[];
  readonly toRequest: (event: T) => { readonly path: string; readonly body: unknown };
}

/** rejected はその 1 件だけの失敗、unreachable はサーバー側の失敗で、続けて送っても届かない。 */
type PostOutcome = 'accepted' | 'rejected' | 'rateLimited' | 'unreachable';

async function postEvent<T>(source: SpoolDrainSource<T>, serverUrl: string, event: T): Promise<PostOutcome> {
  const { path, body } = source.toRequest(event);
  const url = `${serverUrl}${path}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    });
    if (res.ok) return 'accepted';
    if (res.status === HTTP_TOO_MANY_REQUESTS) return 'rateLimited';
    TrailLogger.warn(`${source.label}: POST rejected: ${url} (HTTP ${res.status})`);
    return 'rejected';
  } catch (err) {
    TrailLogger.error(`${source.label}: POST failed: ${url}`, err);
    return 'unreachable';
  }
}

/** サーバーの受付上限に達したら待って同じ記録を送り直す。溜まった記録を 1 周期で送り切るため。 */
async function postWithinRateLimit<T>(
  source: SpoolDrainSource<T>,
  event: T,
  deps: SpoolDrainDeps,
): Promise<PostOutcome | 'disconnected'> {
  for (let attempt = 0; ; attempt++) {
    // daemon は送信の途中でも落ちて別ポートで復帰し得るため、送るたびに宛先を確かめる。
    const serverUrl = deps.getServerUrl();
    if (serverUrl === undefined) return 'disconnected';
    const outcome = await postEvent(source, serverUrl, event);
    if (outcome !== 'rateLimited' || attempt >= RATE_LIMIT_RETRIES) return outcome;
    await (deps.sleep ?? sleep)(RATE_LIMIT_WAIT_MS);
  }
}

/** 未送信分を返す。送信できなかった 1 件は末尾へ回し、次回に後続の送信を妨げないようにする。 */
async function sendEvents<T>(
  source: SpoolDrainSource<T>,
  events: readonly T[],
  deps: SpoolDrainDeps,
): Promise<readonly T[]> {
  const rejected: T[] = [];
  for (const [index, event] of events.entries()) {
    const outcome = await postWithinRateLimit(source, event, deps);
    if (outcome === 'disconnected' || outcome === 'rateLimited') return [...events.slice(index), ...rejected];
    if (outcome === 'unreachable') return [...events.slice(index + 1), ...rejected, event];
    if (outcome === 'rejected') rejected.push(event);
  }
  return rejected;
}

async function drainDir<T>(
  source: SpoolDrainSource<T>,
  dir: string,
  deps: SpoolDrainDeps,
  warn: (message: string) => void,
): Promise<number> {
  const claim = source.claim(dir, (m) => warn(`${source.label}: ${m}`));
  const events = source.consolidate?.(claim.events) ?? claim.events;
  let remaining = events;
  try {
    remaining = await sendEvents(source, events, deps);
  } finally {
    claim.settle(remaining);
  }
  const ingested = events.length - remaining.length;
  if (ingested > 0) {
    TrailLogger.info(
      `${source.label}: ${ingested}/${events.length} 件を記録した（drain 前 ${claim.events.length} 行・${dir}）`,
    );
  }
  return ingested;
}

/**
 * 副作用: 候補ルートごとの spool を daemon へ送信する（1 周期分）。戻り値は取り込んだ件数。
 * daemon 未接続なら spool に触れない。
 */
export async function drainSpoolOnce<T>(source: SpoolDrainSource<T>, deps: SpoolDrainDeps): Promise<number> {
  if (deps.getServerUrl() === undefined) return 0;
  const warn = deps.warn ?? ((m: string) => TrailLogger.warn(m));
  let ingested = 0;
  // git repo 外は対象なし（fail-open。未解決パスは resolver が警告済み）
  for (const dir of resolveSpoolDrainDirs(deps.getWorkspacePaths(), warn)) {
    ingested += await drainDir(source, dir, deps, warn);
  }
  return ingested;
}

export interface SpoolDrainHandle {
  /** 周期を待たずに drain する。daemon へ接続した直後に呼ぶ。 */
  drainNow(): void;
  dispose(): void;
}

/** activate 直後 + 60 秒周期で drain する。前回が終わっていなければその周期は飛ばす。 */
export function startSpoolDrain<T>(source: SpoolDrainSource<T>, deps: SpoolDrainDeps): SpoolDrainHandle {
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await drainSpoolOnce(source, deps);
    } catch (err) {
      TrailLogger.error(`${source.label}: drain failed`, err);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), DRAIN_INTERVAL_MS);
  // Extension Host の終了を interval が阻害しないようにする
  timer.unref?.();
  return {
    drainNow() {
      void run();
    },
    dispose() {
      clearInterval(timer);
    },
  };
}
