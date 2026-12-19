/**
 * CaravanDbSession のユニットテスト。
 *
 * 各 scope メソッド・初期化・cursor 前進・no-op 経路・エラーハンドリング・
 * statusWriter 分岐を実 in-memory DB への出力で検証する。
 * pipeline 関数は jest.mock でモックし、LLM 呼び出しは発生しない。
 */

import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { attachTrailDbFromHandle } from '../../src/db/attach';
import type { CaravanBookDb } from '../../src/db/connection';
import type { CaravanLogger } from '../../src/logger';
import { CaravanDbSession, type CaravanDbSessionDeps } from '../../src/service/CaravanDbSession';

jest.mock('../../src/pipeline/runCodeIncremental', () => ({
  runCodeIncremental: jest.fn(),
}));
jest.mock('../../src/pipeline/runCodeReconciliation', () => ({
  runCodeReconciliation: jest.fn(),
}));
jest.mock('../../src/pipeline/runBugHistoryIncremental', () => ({
  runBugHistoryIncremental: jest.fn(),
}));
// 既定では実装をそのまま通す（実 DB への出力で検証する本スイートの方針を保つ）。
// jest.fn で包むのは呼び出し回数を数えるため。個々のテストで mockImplementation を
// 差し替えれば、失敗・例外の握り潰し経路も検証できる。
jest.mock('../../src/pipeline/runReviewBackfill', () => {
  const actual = jest.requireActual('../../src/pipeline/runReviewBackfill');
  return { runReviewBackfill: jest.fn((...args: unknown[]) => actual.runReviewBackfill(...args)) };
});
jest.mock('../../src/pipeline/runReviewIncremental', () => ({
  runReviewIncremental: jest.fn(),
}));
jest.mock('../../src/pipeline/runSpecIncremental', () => ({
  runSpecIncremental: jest.fn(),
}));
// runSpecIncremental とセットでモックする。実装は specRoot（既定は開発機の
// /Shared/anytime-markdown-docs/spec）を実際に読むため、モックし忘れると
// そのパスを持つ環境でだけ通り、持たない CI でだけ落ちる。
jest.mock('../../src/pipeline/runSpecReconciliation', () => ({
  runSpecReconciliation: jest.fn(),
}));
jest.mock('../../src/pipeline/runDriftDetection', () => ({
  runDriftDetection: jest.fn(),
}));

import { runCodeIncremental } from '../../src/pipeline/runCodeIncremental';
import { runCodeReconciliation } from '../../src/pipeline/runCodeReconciliation';
import { runBugHistoryIncremental } from '../../src/pipeline/runBugHistoryIncremental';
import { runReviewIncremental } from '../../src/pipeline/runReviewIncremental';
import { runReviewBackfill } from '../../src/pipeline/runReviewBackfill';
import { runSpecIncremental } from '../../src/pipeline/runSpecIncremental';
import { runSpecReconciliation } from '../../src/pipeline/runSpecReconciliation';
import { runDriftDetection } from '../../src/pipeline/runDriftDetection';

const mockRunCodeIncremental = runCodeIncremental as jest.MockedFunction<typeof runCodeIncremental>;
const mockRunCodeReconciliation = runCodeReconciliation as jest.MockedFunction<typeof runCodeReconciliation>;
const mockRunBugHistoryIncremental = runBugHistoryIncremental as jest.MockedFunction<typeof runBugHistoryIncremental>;
const mockRunReviewIncremental = runReviewIncremental as jest.MockedFunction<typeof runReviewIncremental>;
const mockRunReviewBackfill = runReviewBackfill as jest.MockedFunction<typeof runReviewBackfill>;
const mockRunSpecIncremental = runSpecIncremental as jest.MockedFunction<typeof runSpecIncremental>;
const mockRunSpecReconciliation = runSpecReconciliation as jest.MockedFunction<typeof runSpecReconciliation>;

/** runSpecReconciliation の成功戻り値。件数はすべて 0（掃除対象なし）。 */
const specReconciliationOk = {
  status: 'success',
  scanned: 0,
  removed_docs: 0,
  soft_deleted_doc_entities: 0,
  invalidated_edges: 0,
  soft_deleted_orphan_entities: 0,
  error_detail: '',
  duration_ms: 0,
} as const;
const mockRunDriftDetection = runDriftDetection as jest.MockedFunction<typeof runDriftDetection>;

// ── Helper ────────────────────────────────────────────────────────────────

const silentLogger: CaravanLogger = { info: () => {}, error: () => {} };

function makeTrailDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  db.run(`CREATE TABLE activity_sessions (
    id TEXT PRIMARY KEY, slug TEXT NOT NULL DEFAULT '', repo_name TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'claude_code'
      CHECK (source IN ('claude_code','codex','gemini','cursor','other'))
  ) STRICT`);
  // レビュー取込が参照する列まで含めた最小 fixture（本番 trail.activity_messages は 37 列）。
  // tool_calls / subagent_type / skill が欠けると parseReviewSessions の SELECT が
  // SQL エラーになり、失敗が catch で握り潰されて経路ごと黙って死ぬ。
  db.run(`CREATE TABLE activity_messages (
    uuid TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES activity_sessions(id) ON DELETE CASCADE,
    type TEXT NOT NULL, timestamp TEXT, text_content TEXT, user_content TEXT,
    tool_calls TEXT, subagent_type TEXT, skill TEXT,
    is_sidechain INTEGER NOT NULL DEFAULT 0
  ) STRICT`);
  return db;
}

async function makeCaravanDb(): Promise<CaravanBookDb> {
  const rawDb = BetterSqlite3CaravanDb.openInCaravan();
  rawDb.run('PRAGMA foreign_keys = ON');
  const { runMigrations } = await import('../../src/db/migrations/runner');
  runMigrations(rawDb);
  return { db: rawDb, save: jest.fn(), close: jest.fn(() => rawDb.close()) };
}

function makeSession(
  memDb: CaravanBookDb,
  trailDb: BetterSqlite3CaravanDb,
  // Deps 型を直接使う。旧実装の conditional type は constructor を関数型として判定して
  // never へ潰れ、overrides の実型が undefined になっていた（jest は transpile-only なので
  // 気づけず、初めて overrides を渡したテストで tsc だけが落ちた）。
  overrides: Partial<CaravanDbSessionDeps> = {},
): CaravanDbSession {
  attachTrailDbFromHandle(memDb.db, trailDb);
  return new CaravanDbSession({
    memDb,
    logger: silentLogger,
    gitRoot: '/tmp/test-repo',
    ...overrides,
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('CaravanDbSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // デフォルト: backfill window 拡張なし
    // デフォルト: failed-items retry は常に成功 no-op
    // デフォルト: spec の掃除は成功 no-op（失敗経路は個別テストで差し替える）
    mockRunSpecReconciliation.mockReturnValue({ ...specReconciliationOk });
  });

  // ── close() ────────────────────────────────────────────────────────────

  describe('close()', () => {
    it('calls memDb.save() and memDb.close()', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);
      session.close();
      expect(memDb.save).toHaveBeenCalled();
      expect(memDb.close).toHaveBeenCalled();
      trailDb.close();
    });
  });

  // ── runCode ────────────────────────────────────────────────────────────

  describe('runCode', () => {
    it('calls runCodeIncremental then runCodeReconciliation and returns ScopeResult', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunCodeIncremental.mockResolvedValue({
        status: 'ok',
        items_processed: 5,
        current_entity_ids: new Set(['e1', 'e2']),
      });
      mockRunCodeReconciliation.mockReturnValue({ status: 'ok', soft_deleted: 0 });

      const result = await session.runCode();

      expect(mockRunCodeIncremental).toHaveBeenCalledTimes(1);
      expect(mockRunCodeReconciliation).toHaveBeenCalledTimes(1);
      expect(result.scope).toBe('code_incremental');
      expect(result.status).toBe('ok');
      expect(result.itemsProcessed).toBe(5);
      expect(memDb.save).toHaveBeenCalled();

      trailDb.close();
    });

    it('skips reconciliation when code_incremental returns skipped', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunCodeIncremental.mockResolvedValue({
        status: 'skipped',
        items_processed: 0,
        current_entity_ids: new Set<string>(),
      });

      const result = await session.runCode();

      expect(mockRunCodeReconciliation).not.toHaveBeenCalled();
      expect(result.status).toBe('skipped');

      trailDb.close();
    });

    it('returns error ScopeResult when runCodeIncremental throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunCodeIncremental.mockRejectedValue(new Error('code fail'));

      const result = await session.runCode();

      expect(result.status).toBe('error');
      expect(result.scope).toBe('code_incremental');
      expect(result.error).toContain('code fail');
      expect(mockRunCodeReconciliation).not.toHaveBeenCalled();

      trailDb.close();
    });

    it('returns error ScopeResult when runCodeReconciliation throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunCodeIncremental.mockResolvedValue({
        status: 'ok',
        items_processed: 2,
        current_entity_ids: new Set(['e1']),
      });
      mockRunCodeReconciliation.mockImplementation(() => { throw new Error('recon fail'); });

      const result = await session.runCode();

      expect(result.status).toBe('error');
      expect(result.scope).toBe('code_reconciliation');
      expect(result.error).toContain('recon fail');

      trailDb.close();
    });

    it('uses MEMORY_CORE_TSCONFIG env var when set', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      process.env.MEMORY_CORE_TSCONFIG = '/custom/tsconfig.json';
      mockRunCodeIncremental.mockResolvedValue({
        status: 'ok',
        items_processed: 0,
        current_entity_ids: new Set<string>(),
      });
      mockRunCodeReconciliation.mockReturnValue({ status: 'ok', soft_deleted: 0 });

      await session.runCode();

      const callArg = mockRunCodeIncremental.mock.calls[0]?.[0];
      expect(callArg?.tsconfigPath).toBe('/custom/tsconfig.json');
      delete process.env.MEMORY_CORE_TSCONFIG;

      trailDb.close();
    });
  });

  // ── runBugHistory ──────────────────────────────────────────────────────

  describe('runBugHistory', () => {
    it('calls runBugHistoryIncremental and returns ScopeResult', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunBugHistoryIncremental.mockResolvedValue({ status: 'ok', items_processed: 4 });

      const result = await session.runBugHistory();

      expect(mockRunBugHistoryIncremental).toHaveBeenCalledTimes(1);
      expect(result.scope).toBe('bug_history_incremental');
      expect(result.status).toBe('ok');
      expect(result.itemsProcessed).toBe(4);
      expect(result.itemsFailed).toBe(0);
      expect(memDb.save).toHaveBeenCalled();

      trailDb.close();
    });

    it('returns error ScopeResult when runBugHistoryIncremental throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunBugHistoryIncremental.mockRejectedValue(new Error('bug fail'));

      const result = await session.runBugHistory();

      expect(result.status).toBe('error');
      expect(result.error).toContain('bug fail');

      trailDb.close();
    });
  });

  // ── runReview ──────────────────────────────────────────────────────────

  describe('runReview', () => {
    it('calls runReviewIncremental with reviewDir and returns ScopeResult', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunReviewIncremental.mockResolvedValue({ status: 'ok', items_processed: 2 });

      const result = await session.runReview();

      expect(mockRunReviewIncremental).toHaveBeenCalledTimes(1);
      expect(result.scope).toBe('review_incremental');
      expect(result.status).toBe('ok');
      expect(result.itemsProcessed).toBe(2);
      expect(memDb.save).toHaveBeenCalled();

      trailDb.close();
    });

    // runReviewBackfillOnce の失敗は「取込は継続」の設計で握り潰されるため、
    // 完了印と呼び出し回数を見ないと壊れていても気づけない（実測: scope の CHECK 制約に
    // 新スコープが無く、印の書き込みが毎回例外になっていた）。
    it('review_body_backfill の完了印を残し、2 回目は本体を呼ばない', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      // 走査対象を 1 件用意する（0 件だと印を保留する仕様）。
      // attach はハンドルの内容を取り込むため、**makeSession より前**に入れる。
      trailDb.run("INSERT INTO activity_sessions (id) VALUES ('s1')");
      trailDb.run(
        `INSERT INTO activity_messages (uuid, session_id, type, timestamp, text_content, subagent_type)
         VALUES ('m1', 's1', 'assistant', '2026-03-02T00:00:00.000Z', 'レビュー本文', 'code-reviewer')`,
      );
      const session = makeSession(memDb, trailDb);
      mockRunReviewIncremental.mockResolvedValue({ status: 'success', items_processed: 0 });

      await session.runReview();

      expect(mockRunReviewBackfill).toHaveBeenCalledTimes(1);
      const first = memDb.db.exec(
        "SELECT last_processed_at FROM caravan_pipeline_state WHERE scope = 'review_body_backfill'",
      );
      expect(String(first[0]?.values?.[0]?.[0] ?? '')).not.toBe('');

      await session.runReview();

      // 実行時間が 0ms でも成立するよう、時刻比較ではなく呼び出し回数で判定する
      expect(mockRunReviewBackfill).toHaveBeenCalledTimes(1);

      trailDb.close();
    });

    it('走査対象が 0 件のときは完了印を残さない（次回再試行できる）', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);
      mockRunReviewIncremental.mockResolvedValue({ status: 'success', items_processed: 0 });
      // trail.activity_messages が空 = 差し替え直後・取込ラグ中。何も是正できていない

      await session.runReview();

      const rows = memDb.db.exec(
        "SELECT scope FROM caravan_pipeline_state WHERE scope = 'review_body_backfill'",
      );
      expect(rows[0]?.values ?? []).toEqual([]);

      await session.runReview();
      expect(mockRunReviewBackfill).toHaveBeenCalledTimes(2);

      trailDb.close();
    });

    it('backfill が error を返したら印を残さずログを出す（取込は継続）', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() };
      const session = makeSession(memDb, trailDb, { logger });
      mockRunReviewIncremental.mockResolvedValue({ status: 'success', items_processed: 0 });
      mockRunReviewBackfill.mockReturnValueOnce({
        status: 'error',
        parsed_blocks: 0,
        bodies_filled: 0,
        shells_removed: 0,
        shell_entities_invalidated: 0,
        error_detail: 'boom',
      });

      const result = await session.runReview();

      expect(result.status).toBe('success');
      expect(logger.error).toHaveBeenCalled();
      const rows = memDb.db.exec(
        "SELECT scope FROM caravan_pipeline_state WHERE scope = 'review_body_backfill'",
      );
      expect(rows[0]?.values ?? []).toEqual([]);

      trailDb.close();
    });

    it('backfill が例外を投げても取込は完走し、ログを出す', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() };
      const session = makeSession(memDb, trailDb, { logger });
      mockRunReviewIncremental.mockResolvedValue({ status: 'success', items_processed: 3 });
      mockRunReviewBackfill.mockImplementationOnce(() => {
        throw new Error('CHECK constraint failed');
      });

      const result = await session.runReview();

      expect(result.status).toBe('success');
      expect(result.itemsProcessed).toBe(3);
      expect(logger.error).toHaveBeenCalled();

      trailDb.close();
    });

    it('uses MEMORY_CORE_REVIEW_DIR env var', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      process.env.MEMORY_CORE_REVIEW_DIR = '/custom/review';
      mockRunReviewIncremental.mockResolvedValue({ status: 'ok', items_processed: 0 });

      await session.runReview();

      const callArg = mockRunReviewIncremental.mock.calls[0]?.[0];
      expect(callArg?.reviewDir).toBe('/custom/review');
      delete process.env.MEMORY_CORE_REVIEW_DIR;

      trailDb.close();
    });

    it('returns error ScopeResult when runReviewIncremental throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunReviewIncremental.mockRejectedValue(new Error('review fail'));

      const result = await session.runReview();

      expect(result.status).toBe('error');
      expect(result.error).toContain('review fail');

      trailDb.close();
    });
  });

  // ── runSpec ────────────────────────────────────────────────────────────

  describe('runSpec', () => {
    it('calls runSpecIncremental with specRoot and returns ScopeResult', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunSpecIncremental.mockResolvedValue({ status: 'ok', items_processed: 1 });

      const result = await session.runSpec();

      expect(mockRunSpecIncremental).toHaveBeenCalledTimes(1);
      expect(result.scope).toBe('spec_incremental');
      expect(result.status).toBe('ok');
      expect(result.itemsProcessed).toBe(1);
      expect(memDb.save).toHaveBeenCalled();

      trailDb.close();
    });

    it('uses MEMORY_CORE_SPEC_DIR env var', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      process.env.MEMORY_CORE_SPEC_DIR = '/custom/spec';
      mockRunSpecIncremental.mockResolvedValue({ status: 'ok', items_processed: 0 });

      await session.runSpec();

      const callArg = mockRunSpecIncremental.mock.calls[0]?.[0];
      expect(callArg?.specRoot).toBe('/custom/spec');
      expect(mockRunSpecReconciliation.mock.calls[0]?.[0]?.specRoot).toBe('/custom/spec');
      delete process.env.MEMORY_CORE_SPEC_DIR;

      trailDb.close();
    });

    // 掃除の失敗は取込が成功していても error として上げる。ここを緩めると
    // specRoot が読めない状態が続いてもパイプラインは success を報告し続ける。
    it('reports error when reconciliation fails even if the incremental run succeeded', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunSpecIncremental.mockResolvedValue({ status: 'ok', items_processed: 3 });
      mockRunSpecReconciliation.mockReturnValue({
        ...specReconciliationOk,
        status: 'error',
        error_detail: 'specRoot unreadable',
      });

      const result = await session.runSpec();

      expect(result.status).toBe('error');
      expect(result.error).toBe('specRoot unreadable');
      expect(result.itemsProcessed).toBe(3);

      trailDb.close();
    });

    it('returns error ScopeResult when runSpecIncremental throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunSpecIncremental.mockRejectedValue(new Error('spec fail'));

      const result = await session.runSpec();

      expect(result.status).toBe('error');
      expect(result.error).toContain('spec fail');

      trailDb.close();
    });
  });

  // ── runDrift ───────────────────────────────────────────────────────────

  describe('runDrift', () => {
    it('calls runDriftDetection and returns ScopeResult with combined event count', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunDriftDetection.mockResolvedValue({
        status: 'ok',
        events_inserted: 3,
        events_updated: 2,
        events_reopened: 1,
        events_redetect_suppressed: 0,
      });

      const result = await session.runDrift();

      expect(mockRunDriftDetection).toHaveBeenCalledTimes(1);
      expect(result.scope).toBe('drift_detection');
      expect(result.status).toBe('ok');
      expect(result.itemsProcessed).toBe(6); // 3 + 2 + 1(reopen)
      expect(result.itemsFailed).toBe(0);
      expect(memDb.save).toHaveBeenCalled();

      trailDb.close();
    });

    it('returns error ScopeResult when runDriftDetection throws', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunDriftDetection.mockRejectedValue(new Error('drift fail'));

      const result = await session.runDrift();

      expect(result.status).toBe('error');
      expect(result.scope).toBe('drift_detection');
      expect(result.error).toContain('drift fail');

      trailDb.close();
    });

    it('returns no-op result when drift returns 0 events', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      mockRunDriftDetection.mockResolvedValue({ status: 'ok', events_inserted: 0, events_updated: 0, events_reopened: 0, events_redetect_suppressed: 0 });

      const result = await session.runDrift();

      expect(result.itemsProcessed).toBe(0);
      expect(result.status).toBe('ok');

      trailDb.close();
    });
  });

  // ── statusWriter 分岐 ──────────────────────────────────────────────────

  describe('statusWriter integration', () => {
    it('calls statusWriter.start and statusWriter.finish when provided', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();

      const statusWriter = {
        start: jest.fn(),
        update: jest.fn(),
        finish: jest.fn(),
        markAllSkipped: jest.fn(),
        initialize: jest.fn(),
      };

      attachTrailDbFromHandle(memDb.db, trailDb);
      const session = new CaravanDbSession({
        memDb,
        logger: silentLogger,
        gitRoot: '/tmp/test-repo',
        statusWriter: statusWriter as unknown as import('../../src/status/PipelineStatusWriter').PipelineStatusWriter,
      });

      mockRunDriftDetection.mockResolvedValue({ status: 'ok', events_inserted: 1, events_updated: 0, events_reopened: 0, events_redetect_suppressed: 0 });

      await session.runDrift();

      expect(statusWriter.start).toHaveBeenCalledWith('drift_detection');
      expect(statusWriter.finish).toHaveBeenCalledWith('drift_detection', 'ok', 1, 0);

      trailDb.close();
    });

    it('calls statusWriter.finish with error on exception', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();

      const statusWriter = {
        start: jest.fn(),
        update: jest.fn(),
        finish: jest.fn(),
        markAllSkipped: jest.fn(),
        initialize: jest.fn(),
      };

      attachTrailDbFromHandle(memDb.db, trailDb);
      const session = new CaravanDbSession({
        memDb,
        logger: silentLogger,
        gitRoot: '/tmp/test-repo',
        statusWriter: statusWriter as unknown as import('../../src/status/PipelineStatusWriter').PipelineStatusWriter,
      });

      mockRunDriftDetection.mockRejectedValue(new Error('status fail'));

      const result = await session.runDrift();

      expect(statusWriter.finish).toHaveBeenCalledWith('drift_detection', 'error', 0, 0, expect.stringContaining('status fail'));
      expect(result.status).toBe('error');

      trailDb.close();
    });

  });

  // ── repoName はgitRootのbasename ─────────────────────────────────────

  describe('repoName from gitRoot', () => {
    it('passes repoName (basename of gitRoot) to runBugHistoryIncremental', async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      attachTrailDbFromHandle(memDb.db, trailDb);
      const session = new CaravanDbSession({
        memDb,
        logger: silentLogger,
        gitRoot: '/path/to/my-special-repo',
      });

      mockRunBugHistoryIncremental.mockResolvedValue({ status: 'ok', items_processed: 0 });

      await session.runBugHistory();

      const callArg = mockRunBugHistoryIncremental.mock.calls[0]?.[0];
      expect(callArg?.repoName).toBe('my-special-repo');

      trailDb.close();
    });
  });

  // ── コールバック経路 (save / progress / onTotal) ───────────────────────

  /** Incremental/Backfill Result の counter 部分（stub 用の全量ゼロ） */
  const zeroConversationCounters = {
    items_skipped: 0,
    entities_inserted: 0,
    entities_updated: 0,
    entities_suppressed: 0,
    edges_inserted: 0,
    edges_invalidated: 0,
    edges_suppressed: 0,
  } as const;

// ── review / spec の取込元パス解決 ────────────────────────────────────
  //
  // 既定が /Shared/anytime-markdown-docs を指していたため、その docs リポジトリを持たない
  // ワークスペースでは Route A が恒久的に空振りしていた（2026-08-21 anytime-trade 実測）。
  describe("reviewDir / specRoot の解決", () => {
    const ENV_KEYS = ["MEMORY_CORE_REVIEW_DIR", "MEMORY_CORE_SPEC_DIR"] as const;
    const saved: Record<string, string | undefined> = {};

    beforeEach(() => {
      for (const k of ENV_KEYS) {
        saved[k] = process.env[k];
        delete process.env[k];
      }
      mockRunReviewIncremental.mockResolvedValue({ status: "success", items_processed: 0 } as never);
      mockRunSpecIncremental.mockResolvedValue({ status: "success", items_processed: 0 } as never);
    });

    afterEach(() => {
      for (const k of ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });

    it("docsRoot 未指定・env 未設定なら <gitRoot>/docs 配下へ解決する（他ワークスペースの絶対パスへ倒さない）", async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb);

      await session.runReview();
      await session.runSpec();

      expect(mockRunReviewIncremental.mock.calls[0]?.[0]?.reviewDir).toBe("/tmp/test-repo/docs/review");
      expect(mockRunSpecIncremental.mock.calls[0]?.[0]?.specRoot).toBe("/tmp/test-repo/docs/spec");
      trailDb.close();
    });

    it("docsRoot 指定時はその配下へ解決する", async () => {
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb, { docsRoot: "/Shared/some-docs" });

      await session.runReview();
      await session.runSpec();

      expect(mockRunReviewIncremental.mock.calls[0]?.[0]?.reviewDir).toBe("/Shared/some-docs/review");
      expect(mockRunSpecIncremental.mock.calls[0]?.[0]?.specRoot).toBe("/Shared/some-docs/spec");
      trailDb.close();
    });

    it("env は docsRoot より優先する（既存環境の上書き手段を壊さない）", async () => {
      process.env["MEMORY_CORE_REVIEW_DIR"] = "/env/review";
      const memDb = await makeCaravanDb();
      const trailDb = makeTrailDb();
      const session = makeSession(memDb, trailDb, { docsRoot: "/Shared/some-docs" });

      await session.runReview();

      expect(mockRunReviewIncremental.mock.calls[0]?.[0]?.reviewDir).toBe("/env/review");
      trailDb.close();
    });
  });
});
