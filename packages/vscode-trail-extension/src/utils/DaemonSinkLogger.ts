import type { Logger, LogLevel } from '@anytime-markdown/trail-server';

interface LogEntryPayload {
  timestamp: string;
  level: LogLevel;
  component: string;
  message: string;
  metadata?: unknown | null;
  stack?: string | null;
}

export interface FetchLike {
  (url: string, init: { method: string; headers: Record<string, string>; body: string }): Promise<{ ok: boolean; status: number }>;
}

export interface DaemonSinkLoggerOptions {
  /** undefined は未接続。setBaseUrl で接続先が決まるまで、ログをバッファに溜める。 */
  readonly baseUrl: string | undefined;
  readonly component?: string;
  readonly minLevel?: LogLevel;
  readonly fetcher?: FetchLike;
  readonly debounceMs?: number;
  readonly batchSize?: number;
  readonly ringMax?: number;
  readonly retryDelaysMs?: ReadonlyArray<number>;
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const DEFAULT_DEBOUNCE_MS = 250;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_RING_MAX = 256;
const DEFAULT_RETRY_DELAYS_MS: ReadonlyArray<number> = [1000, 3000, 9000];

/** 408 と 429 は時間を置けば通るため、拒否とみなさない。 */
function isPermanentRejection(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/**
 * TrailLogger sink that POSTs batched log entries to the daemon's /api/logs.
 *
 * - Ring buffer (default 256) drops oldest entries when overflowing
 * - 250 ms debounce, immediate flush on error or when 50 entries are buffered
 * - at most 50 entries per POST (the daemon rejects requests over 200)
 * - 1s/3s/9s retry on failure, then back to the buffer until the next flush
 * - entries the daemon rejects as invalid are dropped (OutputChannel keeps copy)
 * - dispose() best-effort flushes remaining buffer
 */
export class DaemonSinkLogger implements Logger {
  private readonly opts: Required<Omit<DaemonSinkLoggerOptions, 'baseUrl'>>;
  private baseUrl: string | undefined;
  private buffer: LogEntryPayload[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight = false;

  constructor(options: DaemonSinkLoggerOptions) {
    this.baseUrl = options.baseUrl;
    this.opts = {
      component: options.component ?? 'TrailLogger',
      minLevel: options.minLevel ?? 'debug',
      fetcher:
        options.fetcher ??
        ((url, init) =>
          fetch(url, init) as unknown as Promise<{ ok: boolean; status: number }>),
      debounceMs: options.debounceMs ?? DEFAULT_DEBOUNCE_MS,
      batchSize: options.batchSize ?? DEFAULT_BATCH_SIZE,
      ringMax: options.ringMax ?? DEFAULT_RING_MAX,
      retryDelaysMs: options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS,
    };
  }

  /** 接続先を差し替える。undefined の間は送信せず、次の接続先が決まったら溜めた分を送る。 */
  setBaseUrl(baseUrl: string | undefined): void {
    this.baseUrl = baseUrl;
    if (baseUrl !== undefined) void this.flush();
  }

  /** Test/diagnostic helper. */
  bufferSize(): number {
    return this.buffer.length;
  }

  info(message: string, metadata?: Record<string, unknown>): void {
    this.push('info', message, metadata);
  }

  warn(message: string, metadata?: Record<string, unknown>): void {
    this.push('warn', message, metadata);
  }

  error(message: string, error?: unknown, metadata?: Record<string, unknown>): void {
    const stack = error instanceof Error ? error.stack : undefined;
    this.push('error', message, metadata, stack);
  }

  debug(message: string, metadata?: Record<string, unknown>): void {
    this.push('debug', message, metadata);
  }

  child(scope: string): Logger {
    return new DaemonSinkLogger({
      ...this.opts,
      baseUrl: this.baseUrl,
      component: `${this.opts.component}.${scope}`,
    });
  }

  async dispose(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.buffer.length > 0) await this.flush();
  }

  private push(level: LogLevel, message: string, metadata?: unknown, stack?: string): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.opts.minLevel]) return;
    const entry: LogEntryPayload = {
      timestamp: new Date().toISOString(),
      level,
      component: this.opts.component,
      message,
      metadata: metadata ?? null,
      stack: stack ?? null,
    };
    this.buffer.push(entry);
    while (this.buffer.length > this.opts.ringMax) this.buffer.shift();

    if (level === 'error') {
      this.scheduleImmediate();
      return;
    }
    if (this.buffer.length >= this.opts.batchSize) {
      this.scheduleImmediate();
      return;
    }
    if (this.timer == null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.opts.debounceMs);
    }
  }

  private scheduleImmediate(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    void this.flush();
  }

  async flush(): Promise<void> {
    if (this.inflight || this.baseUrl === undefined || this.buffer.length === 0) return;
    this.inflight = true;
    try {
      while (this.baseUrl !== undefined && this.buffer.length > 0) {
        const target: string = this.baseUrl;
        const delivered = await this.send(this.buffer.splice(0, this.opts.batchSize));
        // 送信中に接続先が替わっていたら、新しい接続先へ送り直す。
        if (!delivered && this.baseUrl === target) break;
      }
    } finally {
      this.inflight = false;
    }
  }

  /** 届かずバッファへ戻したときだけ false。サーバーが拒否した分は捨てて true を返す。 */
  private async send(batch: LogEntryPayload[]): Promise<boolean> {
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ logs: batch }),
    };

    for (let attempt = 0; attempt <= this.opts.retryDelaysMs.length; attempt++) {
      // 再試行の待ち時間に切断・差し替えが起き得るため、毎回いまの接続先を使う。
      if (this.baseUrl === undefined) break;
      const url = `${this.baseUrl.replace(/\/$/, '')}/api/logs`;
      try {
        const res = await this.opts.fetcher(url, init);
        if (res.ok) return true;
        if (isPermanentRejection(res.status)) {
          // 同じ内容は何度送っても通らない。戻すと後続のログまで止まる。
          // TrailLogger へ書くとこの sink に戻って循環するため、console に残す。
          console.error(`[DaemonSinkLogger] dropped ${batch.length} log entries: POST ${url} returned HTTP ${res.status}`);
          return true;
        }
      } catch {
        // network error; will retry below
      }
      const delay = this.opts.retryDelaysMs[attempt];
      if (delay != null) {
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    // すべて失敗したか、途中で切断された。OutputChannel には残るので致命的でない。
    // 古いものから捨ててバッファに戻す (リングサイズに収める)。
    const space = Math.max(0, this.opts.ringMax - this.buffer.length);
    if (space > 0) {
      this.buffer.unshift(...batch.slice(-space));
    }
    return false;
  }
}
