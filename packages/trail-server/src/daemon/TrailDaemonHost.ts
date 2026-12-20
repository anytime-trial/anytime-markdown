// trail-daemon child process を fork し、IPC リクエスト・レスポンス・イベントを
// ホスト側で取り回す薄いラッパ。AnalyzeAllRunnerClient はこの host に対して
// `.call(method, params)` を発行する。

import { fork, type ChildProcess } from 'node:child_process';

import type {
  DaemonEvent,
  DaemonMessage,
  HostMessage,
  MethodName,
} from './trailDaemonProtocol';

interface PendingResolver {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

type EventListener = (payload: unknown) => void;

/**
 * daemon の生死に関する通知。daemon 自身が送る DaemonEvent と違い、host 側で発生する。
 * - crashed: 意図しない終了。restartInMs 後に再起動する
 * - restarted: 再起動し、初期化呼び出しの再送まで終えた
 * - replayFailed: 再起動後の初期化呼び出しが 1 件失敗した (残りの再送は続ける)
 * - gaveUp: 再起動の上限に達した。以後は自動復帰しない
 */
export type DaemonLifecycleEvent =
  | { readonly kind: 'crashed'; readonly code: number | null; readonly signal: string | null; readonly restartInMs: number }
  | { readonly kind: 'restarted' }
  | { readonly kind: 'replayFailed'; readonly method: MethodName; readonly error: string }
  | { readonly kind: 'gaveUp'; readonly code: number | null; readonly signal: string | null };

export interface TrailDaemonHostOptions {
  /** n 回目の再起動までの待ち時間 (ms)。要素数が連続再起動の上限になる。 */
  readonly restartDelaysMs?: readonly number[];
  /** この時間 (ms) 落ちずに動いたら、連続再起動の回数を 0 に戻す。 */
  readonly stableAfterMs?: number;
}

const DEFAULT_RESTART_DELAYS_MS: readonly number[] = [1_000, 5_000, 30_000];
const DEFAULT_STABLE_AFTER_MS = 10 * 60_000;

/**
 * daemon の状態を作る呼び出し。再起動した daemon は空なので、最後の引数でこの順に再送する。
 * 順序は依存関係 (runner の構築 → HTTP サーバー → 定期実行 → サーバーへの設定反映) による。
 */
const REPLAYED_METHODS = [
  'configure',
  'startHttpServer',
  'start',
  'setDocsPath',
  'setTokenBudgetConfig',
] as const satisfies readonly MethodName[];

/** SIGTERM 後に child が終了するまで待つデフォルト猶予 (ms)。 */
const DEFAULT_TERM_GRACE_MS = 3000;
/** SIGKILL 送出後に OS が child を reap するのを待つ猶予 (ms)。 */
const KILL_REAP_GRACE_MS = 500;

/**
 * `p` が `ms` 以内に解決すれば false、タイムアウトが先なら true を返す。
 * 待機用タイマーは unref して、これ単独でプロセスを生かし続けないようにする。
 */
function raceTimeout(p: Promise<void>, ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(true), ms);
    if (typeof timer.unref === 'function') timer.unref();
    void p.then(() => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

export class TrailDaemonHost {
  private child: ChildProcess | null = null;
  private readonly pending = new Map<string, PendingResolver>();
  private readonly listeners = new Map<DaemonEvent['channel'], Set<EventListener>>();
  private readonly lifecycleListeners = new Set<(event: DaemonLifecycleEvent) => void>();
  private readonly setupCalls = new Map<MethodName, unknown>();
  private readonly restartDelaysMs: readonly number[];
  private readonly stableAfterMs: number;
  private nextId = 0;
  private started = false;
  private disposed = false;
  private restartCount = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private stableTimer: NodeJS.Timeout | null = null;

  constructor(private readonly daemonPath: string, options: TrailDaemonHostOptions = {}) {
    this.restartDelaysMs = options.restartDelaysMs ?? DEFAULT_RESTART_DELAYS_MS;
    this.stableAfterMs = options.stableAfterMs ?? DEFAULT_STABLE_AFTER_MS;
  }

  /** child process を fork して IPC を確立する。多重 start は無視する。 */
  start(): void {
    if (this.child || this.restartTimer) return;
    this.started = true;
    this.disposed = false;
    this.spawn();
  }

  private spawn(): void {
    const child = fork(this.daemonPath, [], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    this.child = child;
    child.on('message', (m: DaemonMessage) => this.onMessage(m));
    child.on('exit', (code, signal) => {
      this.onChildGone(child, code, signal, new Error(`trail-daemon exited (code=${code ?? 'null'})`));
    });
    child.on('error', (err) => {
      // pid が無い = fork 自体の失敗で、この場合 exit は来ない。
      // それ以外 (kill / 送信の失敗) はプロセスが生きているので終了扱いにしない。
      if (child.pid === undefined) {
        this.onChildGone(child, null, null, err);
        return;
      }
      // eslint-disable-next-line no-console
      console.error('[TrailDaemonHost] child process error', err);
    });
    this.stableTimer = setTimeout(() => {
      this.restartCount = 0;
    }, this.stableAfterMs);
    this.stableTimer.unref?.();
  }

  private onChildGone(child: ChildProcess, code: number | null, signal: string | null, err: Error): void {
    if (this.child !== child) return;
    this.child = null;
    this.clearTimers();
    for (const [, resolver] of this.pending) resolver.reject(err);
    this.pending.clear();
    if (this.disposed) return;

    const restartInMs = this.restartDelaysMs[this.restartCount];
    if (restartInMs === undefined) {
      this.emitLifecycle({ kind: 'gaveUp', code, signal });
      return;
    }
    this.restartCount++;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.restart();
    }, restartInMs);
    this.emitLifecycle({ kind: 'crashed', code, signal, restartInMs });
  }

  private async restart(): Promise<void> {
    this.spawn();
    const child = this.child;
    for (const method of REPLAYED_METHODS) {
      if (!this.setupCalls.has(method)) continue;
      try {
        await this.send(method, this.setupCalls.get(method));
      } catch (err) {
        // 再送中にまた落ちた場合は onChildGone が次の再起動を予約済み。
        if (this.child !== child) return;
        this.emitLifecycle({
          kind: 'replayFailed',
          method,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (this.child === child) this.emitLifecycle({ kind: 'restarted' });
  }

  private clearTimers(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.restartTimer = null;
    this.stableTimer = null;
  }

  /** daemon の異常終了・復帰を購読する。返値で unsubscribe。 */
  onLifecycle(listener: (event: DaemonLifecycleEvent) => void): () => void {
    this.lifecycleListeners.add(listener);
    return () => {
      this.lifecycleListeners.delete(listener);
    };
  }

  private emitLifecycle(event: DaemonLifecycleEvent): void {
    for (const listener of this.lifecycleListeners) {
      try {
        listener(event);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[TrailDaemonHost] lifecycle listener error', err);
      }
    }
  }

  /** daemon に request を送り response を待つ。 */
  call(method: MethodName, params?: unknown): Promise<unknown> {
    if (!this.started) throw new Error('TrailDaemonHost not started');
    this.rememberSetupCall(method, params);
    return this.send(method, params);
  }

  /** 再起動時に再送する内容を更新する。停止中に呼ばれた分も、復帰時に反映させるため記録する。 */
  private rememberSetupCall(method: MethodName, params: unknown): void {
    if ((REPLAYED_METHODS as readonly MethodName[]).includes(method)) {
      this.setupCalls.set(method, params);
    } else if (method === 'stop') {
      this.setupCalls.delete('start');
    } else if (method === 'dispose') {
      this.setupCalls.clear();
    }
  }

  private send(method: MethodName, params: unknown): Promise<unknown> {
    const child = this.child;
    if (!child) throw new Error('trail-daemon is not running');
    const id = `r${++this.nextId}`;
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg: HostMessage = { type: 'request', id, method, params };
      child.send(msg, (err) => {
        if (!err) return;
        this.pending.delete(id);
        reject(err);
      });
    });
  }

  /** daemon が emit する event を購読する。返値で unsubscribe。 */
  on<C extends DaemonEvent['channel']>(
    channel: C,
    listener: (payload: Extract<DaemonEvent, { channel: C }>['payload']) => void,
  ): () => void {
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
    }
    set.add(listener as EventListener);
    return () => {
      this.listeners.get(channel)?.delete(listener as EventListener);
    };
  }

  /**
   * child を kill し、以後の自動再起動を止める (pending リクエストは onChildGone が reject する)。
   *
   * SIGTERM を送り、`timeoutMs` 以内に終了しなければ SIGKILL にエスカレーションする。
   * daemon は同期 better-sqlite3 (重い bug_history スイープ等) でイベントループを
   * ブロックすると SIGTERM/disconnect ハンドラを走らせられず、親 Extension Host が
   * 先に exit すると child が PPID=1 へ reparent されて孤児化する。孤児は activity.db の
   * FD を掴んだまま生き残り、次回リロードで新 daemon 起動を code=1 で阻害する。
   * エスカレーションにより、ブロック中でも child を確実に終了させ孤児化を防ぐ。
   */
  async dispose(timeoutMs = DEFAULT_TERM_GRACE_MS): Promise<void> {
    this.disposed = true;
    this.clearTimers();
    const child = this.child;
    if (!child) return;

    const waitExit = new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      child.once('exit', () => resolve());
    });

    child.kill('SIGTERM');

    const timedOut = await raceTimeout(waitExit, timeoutMs);
    if (timedOut && child.exitCode === null && child.signalCode === null) {
      // SIGTERM が無視された (イベントループブロック等)。SIGKILL は捕捉不能。
      // activity.db は WAL モードでクラッシュセーフのため、書き込み中の KILL でも
      // 次回 open 時に自動リカバリされる。
      child.kill('SIGKILL');
      await raceTimeout(waitExit, KILL_REAP_GRACE_MS);
    }
  }

  private onMessage(m: DaemonMessage): void {
    if (m.type === 'response') {
      this.onResponse(m);
    } else if (m.type === 'event') {
      this.onEvent(m);
    }
  }

  /** response を対応する pending へ引き渡す。未知の id は無視する。 */
  private onResponse(m: Extract<DaemonMessage, { type: 'response' }>): void {
    const resolver = this.pending.get(m.id);
    if (!resolver) return;
    this.pending.delete(m.id);
    if (m.ok) {
      resolver.resolve(m.result);
    } else {
      const err = new Error(m.error.message);
      if (m.error.stack) err.stack = m.error.stack;
      resolver.reject(err);
    }
  }

  /** event を channel の購読者へ配信する。購読者が無ければ何もしない。 */
  private onEvent(m: DaemonEvent): void {
    const set = this.listeners.get(m.channel);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(m.payload);
      } catch (err) {
        // listener 内のエラーは握り潰す (host 側の責務)。
        // eslint-disable-next-line no-console
        console.error('[TrailDaemonHost] listener error', err);
      }
    }
  }
}
