/**
 * FR-23 / AC-11（mcp-trail 要件定義書）: 読み取りの失敗を空結果にしない。
 *
 * ゲート役のエージェントは空配列を「過去に問題なし」と読む。SQL 例外を [] に畳むと、
 * DB の破損や未移行が「指摘ゼロ・バグゼロ」として判定の材料になってしまう。
 * 縮退して返す場合は、何が欠けているかを incomplete で申告する。
 */
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanDbConnection } from '../../src/db/connection/types';
import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { attachTrailDbFromHandle } from '../../src/db/attach';
import { getBugHistory } from '../../src/retrieve/getBugHistory';
import { getReviewHistory } from '../../src/retrieve/getReviewHistory';
import { listUnaddressedReviewFindings } from '../../src/retrieve/listUnaddressedReviewFindings';
import { getPlanContext } from '../../src/retrieve/getPlanContext';
import { shapeSearchResponse } from '../../src/retrieve/shapeSearchResponse';
import { hybridSearchCaravanBook } from '../../src/rag/hybridSearchCaravanBook';
import { upsertEntityFts } from '../../src/rag/ftsSync';
import { encodeEmbedding } from '../../src/embedding/codec';
import { createMockOllamaClient } from '../helpers/MockOllamaClient';

const TS = '2026-01-01T00:00:00.000Z';
const silentLogger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() };

/** すべての SQL が失敗する接続（DB 破損・未移行の代理） */
function brokenDb(): CaravanDbConnection {
  return {
    exec: () => {
      throw new Error('no such table: caravan_review_findings');
    },
    run: () => {
      throw new Error('no such table');
    },
  } as unknown as CaravanDbConnection;
}

describe('SQL 例外を空配列に畳まない', () => {
  test('getBugHistory（package 指定）は例外を投げる', () => {
    expect(() => getBugHistory({ db: brokenDb(), package: 'web-app', logger: silentLogger })).toThrow(/no such table/);
  });

  test('getBugHistory（file_path 指定）は例外を投げる', () => {
    expect(() => getBugHistory({ db: brokenDb(), file_path: 'src/a.ts', logger: silentLogger })).toThrow(/no such table/);
  });

  test('getReviewHistory は例外を投げる', () => {
    expect(() => getReviewHistory({ db: brokenDb(), target_file_path: 'src/a.ts', logger: silentLogger })).toThrow(
      /no such table/,
    );
  });

  test('listUnaddressedReviewFindings は例外を投げる', () => {
    expect(() => listUnaddressedReviewFindings({ db: brokenDb(), logger: silentLogger })).toThrow(/no such table/);
  });
});

describe('縮退は incomplete で申告する', () => {
  const tmpFiles: string[] = [];
  let db: CaravanDbConnection;
  let close: () => void;

  beforeEach(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-read-failures-'));
    tmpFiles.push(dir);
    const opened = await openCaravanBookDb(path.join(dir, 'caravan-book.db'));
    db = opened.db;
    close = opened.close;
    const blob = encodeEmbedding(Float32Array.from([1, 0, 0]));
    db.run(
      `INSERT INTO caravan_entities
         (id, type, canonical_name, display_name, summary, aliases_json,
          embedding, first_seen_at, last_updated_at, recorded_at)
       VALUES ('e1', 'Function', 'knowledge_graph_panel', 'knowledgeGraphPanel.ts', 'ビューアのパネル', '[]', ?, ?, ?, ?)`,
      [blob, TS, TS, TS],
    );
    upsertEntityFts(db, 'e1');
  });

  afterEach(() => close());

  afterAll(() => {
    for (const dir of tmpFiles) fs.rmSync(dir, { recursive: true, force: true });
  });

  const brokenOllama = () =>
    ({
      embeddings: jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED')),
      generate: jest.fn(),
    }) as unknown as Parameters<typeof hybridSearchCaravanBook>[0]['ollama'];

  test('ollama 不通で BM25 のみに縮退したら vector_arm_unavailable を載せる', async () => {
    const result = await hybridSearchCaravanBook({
      db,
      ollama: brokenOllama(),
      input: { query: 'knowledgeGraphPanel', final_limit: 5, hops: 0 },
    });
    expect(result.entities.map((e) => e.id)).toContain('e1');
    expect(result.incomplete).toEqual([
      expect.objectContaining({ kind: 'vector_arm_unavailable', detail: expect.stringContaining('ECONNREFUSED') }),
    ]);
  });

  test('abstain した応答でも縮退を申告する（空振りと検索不能を区別する）', async () => {
    const result = await hybridSearchCaravanBook({
      db,
      ollama: brokenOllama(),
      input: { query: 'zzzunrelatedzzz', final_limit: 5, hops: 0 },
    });
    expect(result.matched).toBe(false);
    expect(result.incomplete?.map((r) => r.kind)).toEqual(['vector_arm_unavailable']);
  });

  test('両アームが動けば incomplete を付けない', async () => {
    const result = await hybridSearchCaravanBook({
      db,
      ollama: createMockOllamaClient({ fixedEmbedding: Float32Array.from([1, 0, 0]) }),
      input: { query: 'knowledgeGraphPanel', final_limit: 5, hops: 0 },
    });
    expect(result.incomplete).toBeUndefined();
  });

  test('取込パイプラインが error / quarantine なら ingest_error を載せる', async () => {
    db.run(
      `INSERT INTO caravan_pipeline_state (scope, status, last_processed_at, error_detail)
       VALUES ('review_incremental', 'error', ?, 'parse failed')
       ON CONFLICT(scope) DO UPDATE SET status = excluded.status, last_processed_at = excluded.last_processed_at,
         error_detail = excluded.error_detail`,
      [TS],
    );
    const result = await hybridSearchCaravanBook({
      db,
      ollama: createMockOllamaClient({ fixedEmbedding: Float32Array.from([1, 0, 0]) }),
      input: { query: 'knowledgeGraphPanel', final_limit: 5, hops: 0 },
    });
    expect(result.incomplete).toEqual([
      {
        kind: 'ingest_error',
        scope: 'review_incremental',
        status: 'error',
        last_processed_at: TS,
        detail: 'parse failed',
      },
    ]);
  });

  test('shapeSearchResponse は incomplete をそのまま渡す', async () => {
    const result = await hybridSearchCaravanBook({
      db,
      ollama: brokenOllama(),
      input: { query: 'knowledgeGraphPanel', final_limit: 5, hops: 0 },
    });
    for (const detail of ['compact', 'normal', 'full'] as const) {
      expect(shapeSearchResponse(result, detail).incomplete?.map((r) => r.kind)).toEqual(['vector_arm_unavailable']);
    }
  });

  test('getPlanContext は activity.db 未接続なら trail_db_unavailable を載せる', () => {
    const result = getPlanContext(db, { target_paths: ['src/a.ts'] });
    expect(result.cochange_partners).toEqual([]);
    expect(result.incomplete).toEqual([
      expect.objectContaining({ kind: 'trail_db_unavailable', sections: ['cochange_partners'] }),
    ]);
  });

  test('getPlanContext は activity.db 接続済みなら incomplete を付けない', () => {
    const trailHandle = BetterSqlite3CaravanDb.openInCaravan();
    trailHandle.run(`CREATE TABLE activity_commit_files (
      id INTEGER PRIMARY KEY, commit_hash TEXT NOT NULL, repo_id INTEGER NOT NULL,
      file_path TEXT NOT NULL, change_type TEXT NOT NULL DEFAULT 'M'
    ) STRICT`);
    attachTrailDbFromHandle(db, trailHandle);
    try {
      const result = getPlanContext(db, { target_paths: ['src/a.ts'] });
      expect(result.incomplete).toBeUndefined();
    } finally {
      trailHandle.close();
    }
  });

  test('getPlanContext は activity.db 接続済みで SQL が失敗したら例外を投げる', () => {
    const trailHandle = BetterSqlite3CaravanDb.openInCaravan();
    // activity_commit_files が無い trail を接続する（スキーマ不整合の代理）
    trailHandle.run('CREATE TABLE placeholder (id INTEGER)');
    attachTrailDbFromHandle(db, trailHandle);
    try {
      expect(() => getPlanContext(db, { target_paths: ['src/a.ts'] })).toThrow(/activity_commit_files/);
    } finally {
      trailHandle.close();
    }
  });
});
