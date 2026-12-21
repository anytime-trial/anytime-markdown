// Phase 5 S5 (EmergencyPanel UI): Kill Switch の状態を trail-viewer へ読み取り専用で出す。
//
// viewer の緊急パネルは表示専用。Kill Switch のオン・オフは Agent 拡張のコマンド、
// ロールバックは Trail 拡張のコマンドだけが行う。以前は変更系 POST（kill-switch / release /
// rollback）もここにあったが、遮断フックを配らない Trail 側から停止できると「停止したのに
// 遮断されない」状態が起き得るため、変更系の HTTP 経路ごと削除した（CSRF 対策を持つべき
// 面も無くなる）。
import type * as http from 'node:http';

import { readEmergencyState, resolveAirspaceDir } from '@anytime-markdown/agent-core';

import type { Logger } from '../runtime/Logger';
import { sendServerError } from './errorResponse';

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, JSON_HEADERS);
  res.end(JSON.stringify(payload));
}

export interface EmergencyApiOptions {
  /** コードリポジトリルート。server 起動時に固定される値（`TrailDataServer` の `gitRoot`） */
  readonly gitRepoRoot?: string;
}

export class EmergencyApiHandler {
  constructor(
    private readonly logger: Logger,
    private readonly options: EmergencyApiOptions = {},
  ) {}

  /**
   * Kill Switch の現在状態を返す。
   *
   * 台帳不在は `{ active: false }`（= 通常運転）。一方 gitRepoRoot 未設定・非 git は 409 を返し、
   * **「平常」と偽らない**。viewer 側は非 200 を「状態不明」として表示する（要件書 §17.1 の 3 状態）。
   */
  handleGetState(_req: http.IncomingMessage, res: http.ServerResponse): void {
    const gitRepoRoot = this.options.gitRepoRoot ?? '';
    const dir = gitRepoRoot ? resolveAirspaceDir(gitRepoRoot) : null;
    if (dir === null) {
      sendJson(res, 409, { error: 'gitRoot is not configured on this server, or it is not a git repository' });
      return;
    }
    try {
      const state = readEmergencyState(dir);
      if (state === null || !state.active) {
        sendJson(res, 200, { active: false });
        return;
      }
      sendJson(res, 200, {
        active: true,
        reason: state.reason,
        triggeredBy: state.triggeredBy,
        triggeredAt: state.triggeredAt,
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.logger.error(`/api/trail/emergency-state failed: ${error.message}\n${error.stack ?? ''}`);
      sendServerError(res);
    }
  }
}
