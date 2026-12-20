// status/AgentStatusWorker.ts — 常駐ワーカーの HTTP サーバ本体
//
// Node 標準 http.createServer を loopback (127.0.0.1) のみで bind する（CodeQL js/file-access-to-http 対策）。
// AgentStatusStore（node:sqlite 単一所有者）を保持し、POST で書き込み・GET で読み取りを HTTP 公開する。
//
// ルーティング:
//   POST   /api/agent-status/edit       — 編集系 UPSERT       (要 Bearer)
//   POST   /api/agent-status/commit     — commit 系 UPSERT    (要 Bearer)
//   POST   /api/agent-status/summary    — handoff payload 保存 (要 Bearer)
//   POST   /api/agent-status/git-activity — git 操作記録   (要 Bearer)
//   GET    /api/agent-status            — 全行 { version, data: [...] }
//   GET    /api/agent-status/git-activity — git 操作履歴 { version, data: [...] }
//   GET    /api/agent-status/health     — 生存確認 { version, pid }
//   GET    /api/agent-status/:sessionId — 単一  { version, data }
//   DELETE /api/agent-status/:sessionId — 行削除             (要 Bearer)
//
// 認証: token を持つ場合、書き込み系（POST/DELETE）に `Authorization: Bearer <token>` を要求する。
// 同一ホストの任意プロセスが summary を偽装し新セッションへプロンプトインジェクションするのを防ぐ。
// token 未設定時は認証なし（後方互換）。

import * as http from 'node:http';
import type { AgentStatusStore } from './AgentStatusStore';
import { WORKER_HEALTH_PATH } from './agentWorkerInfo';
import { generateHandoff, generateCodexHandoff } from '../handoff/generate';
import {
  AGENT_STATUS_API_VERSION,
  type CommitUpsertInput,
  type EditUpsertInput,
  type GitActivityInput,
  type HandoffRequestInput,
  type SummaryUpsertInput,
} from './types';

const BIND_HOST = '127.0.0.1';
const MAX_BODY_BYTES = 1_000_000;
const GIT_ACTIVITY_PAGE_SIZE = 200;

const GIT_OP_TYPES: readonly string[] = [
  'commit',
  'merge',
  'rebase',
  'reset',
  'checkout',
  'branch-create',
  'branch-delete',
  'push',
  'fetch',
  'cherry-pick',
  'revert',
  'other',
];
const GIT_ATTRIBUTIONS: readonly string[] = ['claude', 'agent', 'human'];

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      data += chunk.toString('utf8');
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isValidGitActivity(input: unknown): input is GitActivityInput {
  if (typeof input !== 'object' || input === null) return false;
  const v = input as Record<string, unknown>;
  return (
    typeof v.workspacePath === 'string' &&
    typeof v.opType === 'string' &&
    GIT_OP_TYPES.includes(v.opType) &&
    typeof v.destructive === 'boolean' &&
    typeof v.refName === 'string' &&
    isNullableString(v.beforeSha) &&
    isNullableString(v.afterSha) &&
    typeof v.attribution === 'string' &&
    GIT_ATTRIBUTIONS.includes(v.attribution) &&
    isNullableString(v.agentKind) &&
    isNullableString(v.sessionId) &&
    typeof v.occurredAt === 'string'
  );
}

export class AgentStatusWorker {
  private server?: http.Server;

  /**
   * @param store SQLite ストア
   * @param token 書き込み系を保護する Bearer トークン。省略時は認証なし（後方互換）。
   * @param codexSessionsRootDir Codex rollout のルート。省略時は `~/.codex/sessions`
   *   （テストで一時ディレクトリを注入するためのフック）。
   */
  constructor(
    private readonly store: AgentStatusStore,
    private readonly token?: string,
    private readonly codexSessionsRootDir?: string,
  ) {}

  /** token 未設定なら常に許可。設定時は `Authorization: Bearer <token>` 一致で許可。 */
  private authorized(req: http.IncomingMessage): boolean {
    if (!this.token) return true;
    return req.headers.authorization === `Bearer ${this.token}`;
  }

  /** OS 割り当ての動的ポートで起動する場合は port=0 を渡す */
  start(port: number): Promise<void> {
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((err: unknown) => {
        console.error(`[agent-status] request error: ${String(err)}`);
        if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
      });
    });
    this.server = server;
    return new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, BIND_HOST, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
  }

  /** listen 中の実ポート。未起動なら 0 */
  get port(): number {
    const addr = this.server?.address();
    return addr && typeof addr === 'object' ? addr.port : 0;
  }

  get url(): string {
    return `http://${BIND_HOST}:${this.port}`;
  }

  stop(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.close((err) => {
        this.server = undefined;
        if (err) reject(err);
        else resolve();
      });
    });
  }

  private async postEdit(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const body = JSON.parse(await readBody(req)) as EditUpsertInput;
    if (!body?.sessionId) {
      sendJson(res, 400, { error: 'sessionId required' });
      return;
    }
    this.store.upsertEditing(body);
    sendJson(res, 200, { ok: true });
  }

  private async postCommit(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const body = JSON.parse(await readBody(req)) as CommitUpsertInput;
    if (!body?.sessionId) {
      sendJson(res, 400, { error: 'sessionId required' });
      return;
    }
    this.store.upsertCommit(body);
    sendJson(res, 200, { ok: true });
  }

  private async postSummary(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const body = JSON.parse(await readBody(req)) as SummaryUpsertInput;
    if (!body?.sessionId) {
      sendJson(res, 400, { error: 'sessionId required' });
      return;
    }
    if (typeof body.summary !== 'string') {
      sendJson(res, 400, { error: 'summary (JSON string) required' });
      return;
    }
    this.store.upsertSummary(body);
    sendJson(res, 200, { ok: true });
  }

  /**
   * Codex（source: 'codex'）は rollout を直接読んでレンダリングを返すだけで、
   * AgentStatusStore には一切書き込まない（Codex の sessionId で upsertSummary すると
   * agent_sessions に幽霊行ができ、Agent Mapping に存在しない Claude セッションが出現する）。
   * それ以外（省略時含む）は既存 Claude 経路（transcript 解決 → 圧縮ステート組成 →
   * summary 保存 → レンダリング返却）を後方互換のまま呼ぶ。
   */
  private async postHandoff(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const body = JSON.parse(await readBody(req)) as HandoffRequestInput;
    if (!body?.sessionId) {
      sendJson(res, 400, { error: 'sessionId required' });
      return;
    }
    if (body.source === 'codex') {
      const result = generateCodexHandoff(body.sessionId, { rootDir: this.codexSessionsRootDir });
      if (!result) {
        sendJson(res, 404, { error: 'Codex rollout not found or unreadable' });
        return;
      }
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    const result = generateHandoff(this.store, body.sessionId);
    if (!result) {
      sendJson(res, 404, { error: 'transcript not found' });
      return;
    }
    sendJson(res, 200, { ok: true, ...result });
  }

  private async postGitActivity(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const input = JSON.parse(await readBody(req)) as unknown;
    if (!isValidGitActivity(input)) {
      sendJson(res, 400, { error: 'invalid git-activity payload' });
      return;
    }
    this.store.insertGitActivity(input);
    sendJson(res, 200, { ok: true });
  }

  /** POST ルートを振り分ける。該当パスが無ければ false（呼び出し側が後続の判定へ進む）。 */
  private async handlePost(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): Promise<boolean> {
    switch (pathname) {
      case '/api/agent-status/edit':
        await this.postEdit(req, res);
        return true;
      case '/api/agent-status/commit':
        await this.postCommit(req, res);
        return true;
      case '/api/agent-status/summary':
        await this.postSummary(req, res);
        return true;
      case '/api/agent-status/handoff':
        await this.postHandoff(req, res);
        return true;
      case '/api/agent-status/git-activity':
        await this.postGitActivity(req, res);
        return true;
      default:
        return false;
    }
  }

  /** GET（読み取り）と DELETE（行削除）を処理する。該当が無ければ false。 */
  private handleReadOrDelete(res: http.ServerResponse, method: string, pathname: string): boolean {
    if (method === 'GET' && pathname === WORKER_HEALTH_PATH) {
      sendJson(res, 200, { version: AGENT_STATUS_API_VERSION, pid: process.pid });
      return true;
    }

    if (method === 'GET' && pathname === '/api/agent-status/git-activity') {
      sendJson(res, 200, {
        version: AGENT_STATUS_API_VERSION,
        data: this.store.queryGitActivity(GIT_ACTIVITY_PAGE_SIZE),
      });
      return true;
    }

    if (method === 'GET' && pathname === '/api/agent-status') {
      sendJson(res, 200, {
        version: AGENT_STATUS_API_VERSION,
        data: this.store.queryAll(),
      });
      return true;
    }

    const oneMatch = /^\/api\/agent-status\/([^/]+)$/.exec(pathname);
    if (oneMatch && method === 'GET') {
      const sessionId = decodeURIComponent(oneMatch[1]);
      sendJson(res, 200, {
        version: AGENT_STATUS_API_VERSION,
        data: this.store.queryOne(sessionId),
      });
      return true;
    }
    if (oneMatch && method === 'DELETE') {
      const sessionId = decodeURIComponent(oneMatch[1]);
      this.store.deleteSession(sessionId);
      sendJson(res, 200, { ok: true });
      return true;
    }
    return false;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsed = new URL(req.url ?? '/', `http://${BIND_HOST}`);
    const pathname = parsed.pathname;
    const method = req.method ?? 'GET';

    // 書き込み系（POST/DELETE）は Bearer 認証を要求する。
    if ((method === 'POST' || method === 'DELETE') && !this.authorized(req)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }

    if (method === 'POST' && (await this.handlePost(req, res, pathname))) return;
    if (this.handleReadOrDelete(res, method, pathname)) return;

    sendJson(res, 404, { error: 'not found' });
  }
}
