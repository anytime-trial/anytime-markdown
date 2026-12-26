// WorkerStatusSource.ts — agent-status ワーカーへの SQLite 非依存 HTTP クライアント。
//
// markdown 拡張は SQLite モジュール（node:sqlite を含む agent-core の barrel）を一切 import しない。
// editing 監視に必要な読み取りだけを fetch で行う薄いソースを持つ。
//
// HTTP 契約（パス・エンベロープ形）の正は agent-core の AgentStatusWorker / AgentStatusClient。
// agent-core は別リポジトリ（anytime-agent）にあり、同リポジトリの workerStatusContract.test.ts がこの読み方を
// 書き写して固定している。変更時は両者を揃える。

import * as fs from 'node:fs';
import * as path from 'node:path';

import type { EditStatusRow, EditStatusSource } from './EditStatusWatcher';

const DEFAULT_TIMEOUT_MS = 2000;

export class WorkerStatusSource implements EditStatusSource {
  private readonly jsonPath: string;

  constructor(
    workspaceRoot: string,
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
    // Extension Host の console は不可視のため、エラーは OutputChannel 等へ流す（CLAUDE.md 規約）
    private readonly logError?: (message: string) => void,
  ) {
    this.jsonPath = path.join(workspaceRoot, '.anytime', 'agent', 'agent-worker.json');
  }

  /**
   * agent-worker.json の記録ポートから接続先を作る。未起動・ポート不正なら undefined。
   * 記録の url は使わない。ファイルを書き換えるだけで任意のホストへ要求を送らせられるため
   * （agent-core の workerBaseUrl と同じ規則。barrel を import できないのでここに持つ）。
   */
  private resolveUrl(): string | undefined {
    try {
      const { port } = JSON.parse(fs.readFileSync(this.jsonPath, 'utf8')) as { port?: unknown };
      if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return undefined;
      return `http://127.0.0.1:${port}`;
    } catch {
      // ワーカー未起動・ファイル無しは欠落許容
      return undefined;
    }
  }

  private async request<T>(reqPath: string, fallback: T): Promise<T> {
    const base = this.resolveUrl();
    if (!base) return fallback;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${base}${reqPath}`, { signal: controller.signal });
      if (!res.ok) return fallback;
      return (await res.json()) as T;
    } catch (err) {
      this.logError?.(
        `[${new Date().toISOString()}] [ERROR] [agent-status] markdown source request failed (${reqPath}): ${String(err)}`,
      );
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  async queryAll(): Promise<readonly EditStatusRow[]> {
    const env = await this.request<{ data?: EditStatusRow[] }>('/api/agent-status', { data: [] });
    return env.data ?? [];
  }
}
