import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { AgentSessionRow, AgentStatusClient } from '@anytime-markdown/agent-core';

import { jstDateString } from '../utils/jstDate';
import type { AgentInfo, TodayStats } from './types';

/** データ源。テストで差し替えられるよう、使うメソッドだけに絞る。 */
export type AgentStatusSource = Pick<AgentStatusClient, 'queryAll' | 'deleteSession'>;

const POLL_INTERVAL_MS = 3000;
const ENRICHMENT_TTL_MS = 15_000;
const TAIL_SIZES = [16 * 1024, 64 * 1024, 256 * 1024, 1024 * 1024, 4 * 1024 * 1024] as const;

interface SessionEnrichment {
  readonly filePath: string | null;
  readonly size: number;
  readonly expiry: number;
  readonly title: string;
  readonly tokens: number;
}

interface ExtractedEnrichment {
  readonly title: string | null;
  readonly tokens: number | null;
}

/**
 * agent-status ワーカーをポーリングし、セッションの一覧の変化を通知する。
 *
 * データ源はファイルではなく注入された {@link AgentStatusSource}（agent-core の AgentStatusClient）。
 * ワーカーが未起動なら空を返すため、その間はエージェント一覧が空になる（欠落許容）。
 *
 * sessionTitle / contextTokens / todayStats は agent-status DB ではなく `~/.claude/projects/*.jsonl`
 * から直接読み取る（従来どおり）。
 */
export class ClaudeStatusWatcher {
  private readonly callbacks: Array<() => void> = [];
  private readonly source: AgentStatusSource;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastAgentMapJson = '';
  /** ポーリングで取得した最新のエージェントマップ（同期 getter はここから返す） */
  private _agentsCache = new Map<string, AgentInfo>();
  private _polling = false;
  private readonly _sessionCache = new Map<string, SessionEnrichment>();
  private _todayStatsCache: { stats: TodayStats; expiry: number } | null = null;

  constructor(source: AgentStatusSource) {
    this.source = source;
    this.startPolling();
  }

  /** 一覧が変わるたびに呼ぶ。内容は {@link getAllAgents} で読む。 */
  onAgentsChange(callback: () => void): void {
    this.callbacks.push(callback);
  }

  /** ステール済みを含む全エージェント情報マップを返す（Agent Mapping ビュー用） */
  getAllAgents(): ReadonlyMap<string, AgentInfo> {
    return this._agentsCache;
  }

  /** セッション行を削除する（ワーカー経由） */
  async deleteSession(sessionId: string): Promise<boolean> {
    return this.source.deleteSession(sessionId);
  }

  /** 今日（JST）のセッション数・合計トークン数を返す（60s キャッシュ） */
  getTodayStats(): TodayStats {
    if (this._todayStatsCache && Date.now() < this._todayStatsCache.expiry) {
      return this._todayStatsCache.stats;
    }
    const stats = this._computeTodayStats();
    this._todayStatsCache = { stats, expiry: Date.now() + 60_000 };
    return stats;
  }

  dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
    }
  }

  // ---------------------------------------------------------------------------
  //  Private
  // ---------------------------------------------------------------------------

  private startPolling(): void {
    // 起動直後に 1 回ポーリングし、以降は定期実行する。
    void this.handlePoll();
    this.pollTimer = setInterval(() => {
      void this.handlePoll();
    }, POLL_INTERVAL_MS);
  }

  private async handlePoll(): Promise<void> {
    // 前回のポーリングが未完了なら多重実行しない（ワーカー接続失敗時のタイムアウト累積を防ぐ）。
    if (this._polling) return;
    this._polling = true;
    try {
      const agents = await this.readAllAgents();
      this._agentsCache = agents;
      this.notify(agents);
    } finally {
      this._polling = false;
    }
  }

  private notify(agents: Map<string, AgentInfo>): void {
    const json = JSON.stringify([...agents.entries()]);
    if (json === this.lastAgentMapJson) return;
    this.lastAgentMapJson = json;
    for (const cb of this.callbacks) cb();
  }

  private async readAllAgents(): Promise<Map<string, AgentInfo>> {
    const agents = new Map<string, AgentInfo>();
    let rows: readonly AgentSessionRow[] = [];
    try {
      rows = await this.source.queryAll();
    } catch (err) {
      console.error(`[agent-status] queryAll failed: ${String(err)}`);
      return agents;
    }

    const currentIds = new Set(rows.map((row) => row.sessionId));
    for (const sessionId of this._sessionCache.keys()) {
      if (!currentIds.has(sessionId)) this._sessionCache.delete(sessionId);
    }

    for (const row of rows) {
      if (!row.sessionId) continue;
      const enrichment = this._readEnrichment(row.sessionId);
      agents.set(row.sessionId, {
        sessionId: row.sessionId,
        source: 'claude',
        editing: row.editing,
        file: row.file,
        timestamp: row.updatedAt,
        branch: row.branch ?? '',
        sessionEdits: row.sessionEdits ?? [],
        plannedEdits: row.plannedEdits ?? [],
        sessionTitle: enrichment.title,
        workspacePath: row.workspacePath,
        contextTokens: enrichment.tokens,
        committedCount: row.committedCount,
        lastCommit: row.lastCommit ?? undefined,
        pid: row.pid ?? undefined,
        terminalPid: row.terminalPid ?? undefined,
      });
    }
    return agents;
  }

  private _readEnrichment(sessionId: string): SessionEnrichment {
    const previous = this._sessionCache.get(sessionId);
    if (previous && Date.now() < previous.expiry) return previous;

    let filePath = previous?.filePath ?? null;
    let size: number | null = null;
    if (filePath) {
      try {
        size = fs.statSync(filePath).size;
      } catch (err) {
        this._logReadError(filePath, err);
        filePath = null;
      }
    }
    if (!filePath) {
      try {
        const projectsDir = path.join(os.homedir(), '.claude', 'projects');
        for (const dir of fs.readdirSync(projectsDir)) {
          const candidate = path.join(projectsDir, dir, `${sessionId}.jsonl`);
          try {
            size = fs.statSync(candidate).size;
            filePath = candidate;
            break;
          } catch (err) {
            this._logReadError(candidate, err);
          }
        }
      } catch (err) {
        this._logReadError('projects directory', err);
      }
    }

    let extracted: ExtractedEnrichment | null = null;
    if (filePath && size !== null && (filePath !== previous?.filePath || size !== previous.size)) {
      extracted = this._extractEnrichment(filePath);
      // 読めなかった大きさを覚えると、ログが変わるまで読み直さなくなる。
      if (extracted === null) size = null;
    }
    const result: SessionEnrichment = {
      filePath,
      size: size ?? previous?.size ?? -1,
      expiry: Date.now() + ENRICHMENT_TTL_MS,
      title: extracted?.title ?? previous?.title ?? '',
      tokens: extracted?.tokens ?? previous?.tokens ?? 0,
    };
    this._sessionCache.set(sessionId, result);
    return result;
  }

  private _computeTodayStats(): TodayStats {
    const todayJst = jstDateString();
    const projectsDir = path.join(os.homedir(), '.claude', 'projects');
    let sessionCount = 0;
    let totalTokens = 0;
    try {
      for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dirPath = path.join(projectsDir, entry.name);
        try {
          for (const file of fs.readdirSync(dirPath)) {
            if (!file.endsWith('.jsonl')) continue;
            const filePath = path.join(dirPath, file);
            if (jstDateString(new Date(fs.statSync(filePath).mtimeMs)) === todayJst) {
              sessionCount++;
              totalTokens += this._extractEnrichment(filePath, false)?.tokens ?? 0;
            }
          }
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    return { sessionCount, totalTokens };
  }

  /**
   * 末尾から、見つかるまで範囲を広げて読む。大きなツール結果が続くと、目的の行は末尾から遠くなる。
   * 読めなければ null。見つからなかった項目は null にする（0 や空文字と区別する）。
   */
  private _extractEnrichment(filePath: string, needTitle = true): ExtractedEnrichment | null {
    let fd: number | null = null;
    try {
      fd = fs.openSync(filePath, 'r');
      const size = fs.fstatSync(fd).size;
      let title: string | null = null;
      let tokens: number | null = null;
      for (const requested of TAIL_SIZES) {
        const readSize = Math.min(size, requested);
        const start = size - readSize;
        const buffer = Buffer.alloc(readSize);
        const bytesRead = fs.readSync(fd, buffer, 0, readSize, start);
        const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
        // 読み取り境界で切れた JSON 行は判定に使えない。
        if (start > 0) lines.shift();
        let foundTitle: string | null = null;
        let foundTokens: number | null = null;
        for (const line of lines) {
          if (!line.includes('"ai-title"') && !line.includes('"usage"') && !line.includes('"compact_boundary"')) continue;
          try {
            const obj = JSON.parse(line) as {
              type?: string;
              subtype?: string;
              aiTitle?: string;
              compactMetadata?: { postTokens?: number };
              message?: { model?: string; usage?: { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
            };
            if (obj.type === 'ai-title' && typeof obj.aiTitle === 'string' && obj.aiTitle) foundTitle = obj.aiTitle;
            if (obj.type === 'system' && obj.subtype === 'compact_boundary' && typeof obj.compactMetadata?.postTokens === 'number') {
              foundTokens = obj.compactMetadata.postTokens;
            }
            if (obj.type === 'assistant' && obj.message?.model !== '<synthetic>' && obj.message?.usage) {
              const u = obj.message.usage;
              foundTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
            }
          } catch {
            // 不完全な JSON 行は読み飛ばす。
          }
        }
        title = title ?? foundTitle;
        tokens = tokens ?? foundTokens;
        if (((title !== null || !needTitle) && tokens !== null) || readSize === size) break;
      }
      return { title, tokens };
    } catch (err) {
      this._logReadError(filePath, err);
      return null;
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch (err) { this._logReadError(filePath, err); }
      }
    }
  }

  private _logReadError(filePath: string, err: unknown): void {
    // projects 直下にはフォルダ以外も置かれ得る（ENOTDIR）。どちらも、そこにログが無いだけである。
    const { code } = err as NodeJS.ErrnoException;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      console.error(`[agent-status] failed to read session JSONL: ${filePath}`, err);
    }
  }
}
