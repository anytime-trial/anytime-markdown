// AgentStatusWorkerHost.ts — agent-status ワーカープロセスの起動・監視・停止を管理する。
//
// ワーカーはワークスペースに 1 つで、複数のウィンドウが共有する。稼働中のワーカーがあれば
// 起動せずに使い、居なくなれば（異常終了・起動元ウィンドウの終了）このウィンドウで起動し直す。
// deactivate 時は、自分が起動したワーカーを必ず止める（常駐ワーカーを孤児化させない）。

import * as cp from 'node:child_process';
import * as path from 'node:path';
import {
  agentWorkerJsonPath,
  isWorkerAlive,
  readWorkerInfo,
  removeWorkerInfo,
} from '@anytime-markdown/agent-core';
import type { AgentLogger } from '../utils/AgentLogger';

type Logger = Pick<typeof AgentLogger, 'info' | 'warn' | 'error'>;

const DEFAULT_CHECK_INTERVAL_MS = 10_000;
const DEFAULT_INITIAL_BACKOFF_MS = 1000;
const DEFAULT_MAX_BACKOFF_MS = 60_000;
/** これより長く動いたワーカーの終了は、起動の失敗の連続に数えない。 */
const STABLE_UPTIME_MS = 60_000;

export interface AgentStatusWorkerHostOptions {
  readonly workspaceRoot: string;
  readonly workerScriptPath: string;
  readonly logger: Logger;
  readonly sessionRetentionDays?: number;
  readonly gitActivityRetentionDays?: number;
  /** ワーカーの生存を確かめる間隔。 */
  readonly checkIntervalMs?: number;
  /** 終了後に起動し直すまでの待ち時間。失敗が続くと倍に延ばし、maxBackoffMs で止める。 */
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
}

const errorText = (err: unknown): string => (err instanceof Error ? (err.stack ?? err.message) : String(err));

export class AgentStatusWorkerHost {
  private child: cp.ChildProcess | undefined;
  private timer: NodeJS.Timeout | undefined;
  private disposed = false;
  private consecutiveFailures = 0;
  private attachedPid: number | undefined;
  private readonly jsonPath: string;

  constructor(private readonly options: AgentStatusWorkerHostOptions) {
    this.jsonPath = agentWorkerJsonPath(options.workspaceRoot);
  }

  /** ワーカーの監視を始める。稼働中のワーカーが無ければ起動する。 */
  start(): void {
    void this.check();
  }

  private async check(): Promise<void> {
    try {
      if (this.child === undefined) await this.ensureWorker();
    } catch (err) {
      this.options.logger.error(`[agent-status] worker check failed: ${errorText(err)}`);
    }
    // 起動した子の終了が先に予約していれば、その待ち時間を優先する。
    if (this.timer === undefined) this.schedule(this.options.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS);
  }

  private schedule(delayMs: number): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.disposed) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.check();
    }, delayMs);
    this.timer.unref();
  }

  private async ensureWorker(): Promise<void> {
    if (await isWorkerAlive(this.jsonPath)) {
      const info = readWorkerInfo(this.jsonPath);
      if (info !== undefined && info.pid !== this.attachedPid) {
        this.attachedPid = info.pid;
        this.options.logger.info(
          `[agent-status] worker already running (pid=${info.pid}, ${info.url}); attaching as consumer`,
        );
      }
      return;
    }
    if (this.disposed) return;
    this.attachedPid = undefined;
    // 死んだワーカーの記録が残っていれば消す。
    removeWorkerInfo(this.jsonPath);
    this.spawnWorker();
  }

  private spawnWorker(): void {
    const { logger, workerScriptPath, workspaceRoot } = this.options;
    const child = cp.spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', workerScriptPath, workspaceRoot],
      {
        stdio: 'ignore',
        env: {
          ...process.env,
          // execPath がデスクトップ版の Electron でも、ウィンドウではなく Node として動かす。
          ELECTRON_RUN_AS_NODE: '1',
          ANYTIME_AGENT_SESSION_RETENTION_DAYS: String(this.options.sessionRetentionDays ?? 7),
          ANYTIME_GIT_ACTIVITY_RETENTION_DAYS: String(this.options.gitActivityRetentionDays ?? 90),
        },
      },
    );
    this.child = child;
    const startedAt = Date.now();
    child.on('error', (err) => {
      logger.error(`[agent-status] worker process error: ${errorText(err)}`);
      // 起動できなかった場合は exit が発生しない。
      if (child.pid === undefined) this.onWorkerEnded(child, startedAt, 'spawn failed');
    });
    child.on('exit', (code, signal) => {
      this.onWorkerEnded(child, startedAt, `code=${code}, signal=${signal}`);
    });
    if (child.pid !== undefined) logger.info(`[agent-status] worker spawned (pid=${child.pid})`);
  }

  private onWorkerEnded(child: cp.ChildProcess, startedAt: number, reason: string): void {
    const { logger } = this.options;
    if (this.child !== child) {
      logger.info(`[agent-status] worker exited (${reason})`);
      return;
    }
    this.child = undefined;
    if (Date.now() - startedAt >= STABLE_UPTIME_MS) this.consecutiveFailures = 0;
    const delayMs = Math.min(
      (this.options.initialBackoffMs ?? DEFAULT_INITIAL_BACKOFF_MS) * 2 ** this.consecutiveFailures,
      this.options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS,
    );
    this.consecutiveFailures += 1;
    logger.warn(`[agent-status] worker exited unexpectedly (${reason}); checking again in ${delayMs}ms`);
    this.schedule(delayMs);
  }

  /** 監視をやめ、自分が起動したワーカーを止める。SIGTERM で agent-worker.json を消させ、DB を閉じさせる。 */
  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    const { child } = this;
    this.child = undefined;
    if (child === undefined || child.exitCode !== null) return;
    try {
      child.kill('SIGTERM');
    } catch (err) {
      this.options.logger.warn(`[agent-status] failed to kill worker: ${String(err)}`);
    }
  }
}

/** dist/agent-status-worker.js の絶対パスを解決する（extensionPath/dist 配下） */
export function resolveWorkerScriptPath(extensionPath: string): string {
  return path.join(extensionPath, 'dist', 'agent-status-worker.js');
}
