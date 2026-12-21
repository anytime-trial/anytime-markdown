import * as http from 'node:http';

import type { TrailDatabase } from '@anytime-markdown/trail-db';

import type { Logger } from '../runtime/Logger';
import { sendServerError } from './errorResponse';
import { BadRequestError } from './requestGuards';

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export interface CommunityApiNotifier {
  notifyModelUpdated(): void;
  /** community upsert 後に code graph cache を invalidate するためのフック (任意) */
  notifyCodeGraphUpdated?(): void;
  /** community upsert 後に codeGraphService.loadFromDb() を呼ぶ (任意) */
  refreshCodeGraphCache?(repoName?: string): Promise<void>;
}

export interface CommunitySummaryInput {
  communityId: number;
  name: string;
  summary: string;
  /** 要約の書き手（K5・任意）。文字列以外・空文字は保存しない */
  generatedBy?: unknown;
}

export interface CommunityMappingInput {
  communityId: number;
  mappings: ReadonlyArray<{ elementId: string; elementType: string; role: 'primary' | 'secondary' | 'dependency' }>;
}

/**
 * `/api/c4/communities`（一覧）と `/api/c4/communities/upsert-summaries` `upsert-mappings` の
 * ハンドラ群。trailDb への直接アクセスのみで完結する (C4Provider 不要)。
 *
 * 書き込み後は notifier.notifyModelUpdated() を呼び、WebSocket 経由でクライアントに
 * 'model-updated' を broadcast する。
 */
export class CommunityApiHandler {
  constructor(
    private readonly trailDb: TrailDatabase,
    private readonly notifier: CommunityApiNotifier,
    private readonly logger: Logger,
  ) {}

  // -------------------------------------------------------------------------
  //  Communities (GET / upsert summaries / upsert mappings)
  // -------------------------------------------------------------------------

  listCommunities(res: http.ServerResponse, url: URL): void {
    const repoName = url.searchParams.get('repoName') ?? url.searchParams.get('repo');
    if (!repoName) {
      res.writeHead(400, JSON_HEADERS);
      res.end(JSON.stringify({ error: 'repoName required' }));
      return;
    }
    try {
      const communities = this.trailDb.listCurrentCodeGraphCommunities(repoName);
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify({ communities }));
    } catch (err) {
      this.logger.error('listCommunities failed', err);
      sendServerError(res, 'listCommunities failed');
    }
  }

  async upsertCommunitySummaries(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    try {
      const body = (await this.readJsonObject(req)) as {
        repoName?: string;
        summaries?: ReadonlyArray<CommunitySummaryInput>;
      };
      const repoName = body.repoName ?? url.searchParams.get('repoName') ?? url.searchParams.get('repo');
      if (!repoName) {
        res.writeHead(400, JSON_HEADERS);
        res.end(JSON.stringify({ error: 'repoName required (in body or query)' }));
        return;
      }
      if (!Array.isArray(body.summaries)) {
        res.writeHead(400, JSON_HEADERS);
        res.end(JSON.stringify({ error: 'summaries array required' }));
        return;
      }
      // HTTP の本文は型が保証されない。書き手は空でない文字列だけを通し、それ以外は未指定（NULL）に倒す
      const summaries = body.summaries.map(({ communityId, name, summary, generatedBy }) => ({
        communityId,
        name,
        summary,
        ...(typeof generatedBy === 'string' && generatedBy !== '' ? { generatedBy } : {}),
      }));
      const result = this.trailDb.upsertCurrentCodeGraphCommunitySummaries(repoName, summaries);
      // codeGraphService の in-memory cache を DB と同期してから client に通知。
      // これにより /api/code-graph が新しい communitySummaries を返し、
      // useCodeGraph 側で WS 経由 refetch が走る → Reload Window 不要。
      await this.notifier.refreshCodeGraphCache?.(repoName);
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify(result));
      this.notifier.notifyModelUpdated();
      this.notifier.notifyCodeGraphUpdated?.();
    } catch (err) {
      // 本文の不備（壊れた JSON・オブジェクト以外）は入口で 400 にする
      if (err instanceof BadRequestError) throw err;
      this.logger.error('upsertCommunitySummaries failed', err);
      sendServerError(res, 'upsertCommunitySummaries failed');
    }
  }

  async upsertCommunityMappings(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    try {
      const body = (await this.readJsonObject(req)) as {
        repoName?: string;
        mappings?: ReadonlyArray<CommunityMappingInput>;
      };
      const repoName = body.repoName ?? url.searchParams.get('repoName') ?? url.searchParams.get('repo');
      if (!repoName) {
        res.writeHead(400, JSON_HEADERS);
        res.end(JSON.stringify({ error: 'repoName required (in body or query)' }));
        return;
      }
      if (!Array.isArray(body.mappings)) {
        res.writeHead(400, JSON_HEADERS);
        res.end(JSON.stringify({ error: 'mappings array required' }));
        return;
      }
      const result = this.trailDb.upsertCurrentCodeGraphCommunityMappings(repoName, body.mappings);
      await this.notifier.refreshCodeGraphCache?.(repoName);
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify(result));
      this.notifier.notifyModelUpdated();
      this.notifier.notifyCodeGraphUpdated?.();
    } catch (err) {
      if (err instanceof BadRequestError) throw err;
      this.logger.error('upsertCommunityMappings failed', err);
      sendServerError(res, 'upsertCommunityMappings failed');
    }
  }

  // -------------------------------------------------------------------------
  //  Helpers
  // -------------------------------------------------------------------------

  /** 本文を JSON オブジェクトとして読む。壊れた JSON・オブジェクト以外は BadRequestError（入口で 400）。 */
  private async readJsonObject(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const body = await this.readJsonBody(req);
    if (typeof body !== 'object' || body === null) throw new BadRequestError('body must be a JSON object');
    return body as Record<string, unknown>;
  }

  private readJsonBody(req: http.IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', c => chunks.push(c as Buffer));
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
        } catch (e) {
          this.logger.warn(`[CommunityApiHandler.readJsonBody] invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
          reject(new BadRequestError('invalid JSON body', { cause: e }));
        }
      });
      req.on('error', reject);
    });
  }
}
