/**
 * emergencyStore — Phase 5 S5。Kill Switch の状態購読とセーフポイント一覧の取得（vanilla store）。
 *
 * 読み取り専用。viewer の緊急パネルは表示専用で、オン・オフは Agent 拡張、ロールバックは
 * Trail 拡張の VS Code コマンドだけが行う。
 *
 * API surface:
 *   createEmergencyStore(serverUrl, options?) → EmergencyStore
 *   store.getState()   → EmergencyViewState
 *   store.subscribe(listener) → unsubscribe fn
 *   store.fetchSafePoints() / store.fetchEmergencyEvents() → 一覧（失敗は空配列）
 *   store.dispose()    → ポーリング停止・in-flight fetch の中断
 *
 * 状態は 3 値（active / inactive / unknown）。**サーバーへ到達できない場合は unknown** とし、
 * 「台帳が無い = inactive（通常運転）」と決して混同しない。障害と空データを同じ顔にすると、
 * 緊急停止中なのに平常に見える／その逆が起きる（AgentStatusClient で踏んだ既知の失敗）。
 */

export type EmergencyStatus = 'active' | 'inactive' | 'unknown';

export interface EmergencyViewState {
  readonly status: EmergencyStatus;
  readonly reason?: string;
  readonly triggeredBy?: string;
  /** UTC ISO 8601 */
  readonly triggeredAt?: string;
}

export interface SafePointDto {
  readonly id: number;
  readonly createdAt: string;
  readonly commitHash: string;
  readonly branch: string;
  readonly worktree: string;
  readonly label: string;
  readonly source: string;
  readonly sessionId: string | null;
}

/**
 * 緊急イベント（GET /api/trail/emergency-log の 1 行。trail-server emergencyReasons.ts とミラー）。
 * 理由はサーバーが log.md の `緊急操作` から突き合わせ済み（spec 31.trail/24 FR-JL-11）。
 * reasonSource が null の行は理由が無い（「理由未記入」と表示する）。
 */
export interface EmergencyEventDto {
  readonly id: number;
  readonly occurredAt: string;
  readonly event: string;
  readonly reason: string;
  readonly actor: string;
  readonly sessionId: string | null;
  readonly detailJson: string;
  readonly reasonSource: 'judgment_log' | 'event' | null;
  readonly reasonSourcePath: string | null;
}

export interface EmergencyStoreOptions {
  /**
   * 状態ポーリングを行うか。既定 false。
   * web-app（公開デプロイ）へ埋め込まれた viewer が、存在しないローカル API を叩き続けないよう
   * **明示 opt-in** にする（standalone のみ true）。
   */
  readonly enabled?: boolean;
  /** ポーリング間隔（ms）。既定 10 秒。 */
  readonly pollIntervalMs?: number;
}

export interface EmergencyStore {
  getState(): EmergencyViewState;
  subscribe(listener: () => void): () => void;
  /** 即時に状態を取り直す。 */
  refresh(): Promise<void>;
  fetchSafePoints(): Promise<readonly SafePointDto[]>;
  fetchEmergencyEvents(): Promise<readonly EmergencyEventDto[]>;
  dispose(): void;
}

const DEFAULT_POLL_INTERVAL_MS = 10_000;
/** パネルに出す緊急イベントの件数。セーフポイント一覧と同じく直近の数十件で足りる。 */
const EMERGENCY_EVENTS_LIMIT = 30;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createEmergencyStore(
  serverUrl: string,
  options?: EmergencyStoreOptions,
): EmergencyStore {
  const enabled = options?.enabled ?? false;
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  let disposed = false;
  let state: EmergencyViewState = { status: 'unknown' };
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let warnedOnce = false;

  const listeners = new Set<() => void>();
  const controllers = new Set<AbortController>();

  function notify(): void {
    for (const l of listeners) l();
  }

  function setState(next: EmergencyViewState): void {
    if (disposed) return;
    const changed =
      state.status !== next.status ||
      state.reason !== next.reason ||
      state.triggeredBy !== next.triggeredBy ||
      state.triggeredAt !== next.triggeredAt;
    state = next;
    if (changed) notify();
  }

  /** in-flight fetch を dispose で中断できるようにする。 */
  async function request(path: string): Promise<Response> {
    const ctrl = new AbortController();
    controllers.add(ctrl);
    try {
      return await fetch(`${serverUrl}${path}`, { signal: ctrl.signal });
    } finally {
      controllers.delete(ctrl);
    }
  }

  async function refresh(): Promise<void> {
    if (disposed) return;
    try {
      const res = await request('/api/trail/emergency-state');
      if (disposed) return;
      if (!res.ok) {
        // 409（gitRoot 未設定）・5xx いずれも「状態が分からない」。inactive へ倒さない。
        setState({ status: 'unknown' });
        return;
      }
      const json = (await res.json()) as {
        active?: boolean;
        reason?: string;
        triggeredBy?: string;
        triggeredAt?: string;
      };
      if (disposed) return;
      if (json.active === true) {
        setState({
          status: 'active',
          reason: json.reason,
          triggeredBy: json.triggeredBy,
          triggeredAt: json.triggeredAt,
        });
        return;
      }
      if (json.active === false) {
        setState({ status: 'inactive' });
        return;
      }
      setState({ status: 'unknown' });
    } catch (err) {
      if (disposed) return;
      // サーバー停止は運用上ありふれる。毎ポーリングで警告を積まないよう初回のみ残す（silent にはしない）。
      if (!warnedOnce) {
        warnedOnce = true;
        console.warn(`[emergency] failed to read emergency state: ${errorMessage(err)}`);
      }
      setState({ status: 'unknown' });
    }
  }

  if (enabled) {
    void refresh();
    pollTimer = setInterval(() => void refresh(), pollIntervalMs);
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    async fetchSafePoints() {
      try {
        const res = await request('/api/trail/safe-points?limit=50');
        if (!res.ok) return [];
        const json = (await res.json()) as { safePoints?: SafePointDto[] };
        return json.safePoints ?? [];
      } catch (err) {
        console.warn(`[emergency] failed to list safe points: ${errorMessage(err)}`);
        return [];
      }
    },
    async fetchEmergencyEvents() {
      try {
        const res = await request(`/api/trail/emergency-log?limit=${EMERGENCY_EVENTS_LIMIT}`);
        if (!res.ok) return [];
        const json = (await res.json()) as { events?: EmergencyEventDto[] };
        return json.events ?? [];
      } catch (err) {
        console.warn(`[emergency] failed to list emergency events: ${errorMessage(err)}`);
        return [];
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (pollTimer !== null) clearInterval(pollTimer);
      pollTimer = null;
      for (const c of controllers) c.abort();
      controllers.clear();
      listeners.clear();
    },
  };
}
