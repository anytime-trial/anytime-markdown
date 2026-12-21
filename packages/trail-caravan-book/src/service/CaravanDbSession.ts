import * as fs from 'node:fs';
import * as path from 'node:path';

import type { CaravanBookDb } from '../db/connection';
import {
  resolveWorkspaceScope,
  type MemoryWorkspaceScope,
  type WorkspaceScopeMode,
} from '../ingest/workspaceScope';
import { runCodeIncremental } from '../pipeline/runCodeIncremental';
import { runCodeReconciliation } from '../pipeline/runCodeReconciliation';
import { runBugHistoryIncremental } from '../pipeline/runBugHistoryIncremental';
import { runReviewIncremental } from '../pipeline/runReviewIncremental';
import { runReviewBackfill } from '../pipeline/runReviewBackfill';
import { JUDGMENT_LOG_SCOPE, runJudgmentLogIncremental } from '../pipeline/runJudgmentLogIncremental';
import { runDriftDetection } from '../pipeline/runDriftDetection';
import { PipelineRunLedger } from '../pipeline/PipelineRunLedger';
import type { PipelineStatusWriter } from '../status/PipelineStatusWriter';
import type { PipelineLogger } from './types';

/**
 * trail-caravan-book の 1 scope 実行結果。`run*Incremental` の `status` をそのまま伝播し、
 * 失敗時は `error` にメッセージを載せる (scope メソッド自体は throw しない)。
 */
export interface ScopeResult {
  scope: string;
  status: string;
  itemsProcessed: number;
  itemsFailed: number;
  error?: string;
}

/**
 * trail-caravan-book の 5 pipeline scope を 4 ドメインメソッドにグルーピングした実行 API。
 *
 * - `runCode`:         code incremental + reconciliation (current_entity_ids を内部受け渡し)
 * - `runBugHistory`:   bug history incremental
 * - `runReview`:       review incremental
 * - `runDrift`:        多源 drift detection
 * - `runJudgmentLog`:  判断ログ（log.md）の取り込み（drift の解決・レビュー対処を書くので review / drift の後）
 */
export interface CaravanBookScopeRunner {
  runCode(): Promise<ScopeResult>;
  runBugHistory(): Promise<ScopeResult>;
  runReview(): Promise<ScopeResult>;
  runDrift(): Promise<ScopeResult>;
  runJudgmentLog(): Promise<ScopeResult>;
}

export interface CaravanDbSessionDeps {
  /** open 済み trail-caravan-book DB (activity.db を ATTACH 済みであること)。 */
  memDb: CaravanBookDb;
  logger: PipelineLogger;
  /** UI 表示用 status writer。省略時は status を書かない (テスト等)。 */
  statusWriter?: PipelineStatusWriter;
  /** Git working tree ルート (code / bug history / tsconfig 解決に使用)。 */
  gitRoot: string;
  /**
   * 設計書リポジトリのルート (lep.json `sources.docs.root`)。review の取込元を
   * ここから解決する。空・未指定なら `<gitRoot>/docs` へ落とす。
   *
   * 特定ワークスペースの絶対パスを内蔵既定にしない。既定が他リポジトリを指していると、
   * 設定していない環境では取込が恒久的に空振りし、しかも「0 件成功」として通る
   * (2026-08-21 anytime-trade 実測)。
   */
  docsRoot?: string;
  /**
   * activity.db から記憶へ昇格させる対象ワークスペース (lep.json `memory.workspaceScope`)。
   *
   * `import_sessions` は `~/.claude/projects/` 配下の全プロジェクトを取り込むため、
   * activity.db には他ワークスペースのセッションも入っている。既定の `'own'` は
   * `basename(gitRoot)` に一致するリポジトリのセッションだけを記憶へ入れる
   * (code / bug history / review が既に使っている repoName と同じ値)。
   */
  workspaceScopeMode?: WorkspaceScopeMode;
}

/**
 * Wave 3 (memory) のライフサイクルで **1 回だけ** open / attach / close する
 * trail-caravan-book DB セッション。全 memory analyzer がこのインスタンスを共有し、
 * 各 scope メソッドを呼ぶ (analyzer ごとに DB を open すると ATTACH 競合・性能劣化)。
 *
 * 各 scope メソッドは `run*Incremental` を呼ぶ薄いラッパで、cursor 管理
 * (`caravan_pipeline_state`) は `run*Incremental` 内に閉じたまま。メソッドは
 * 内部で例外を捕捉し `ScopeResult.status==='error'` を返す (throw しない)。
 * 呼び出し側 (analyzer / runCaravanBookPipeline) が error を見て throw する。
 *
 * 注意: ファイルベースの open / attach / watchdog / backup は {@link openCaravanDbSession}
 * が担う。本クラスは open 済みハンドルを受け取るだけなので、テストは in-memory DB を
 * 直接渡せる。
 */
export class CaravanDbSession implements CaravanBookScopeRunner {
  constructor(private readonly deps: CaravanDbSessionDeps) {}

  private get logger(): PipelineLogger {
    return this.deps.logger;
  }

  private get status(): PipelineStatusWriter | undefined {
    return this.deps.statusWriter;
  }

  private get repoName(): string {
    return path.basename(this.deps.gitRoot);
  }

  /**
   * レビュー会話の取込対象ワークスペース。
   *
   * 未指定を `'own'` へ倒すのは、activity.db が複数ワークスペース分を持つ器であり、
   * 「設定を書き忘れた」が「他ワークスペースの会話まで記憶へ入る」を意味しないように
   * するため（広い側を既定にすると、限定の意図が配線 1 本の欠落で無言に消える）。
   */
  private get workspaceScope(): MemoryWorkspaceScope {
    return resolveWorkspaceScope(this.deps.workspaceScopeMode ?? 'own', this.repoName);
  }

  /**
   * docs リポジトリ配下のサブディレクトリを解決する。
   *
   * 優先順は env > lep.json の docsRoot > `<gitRoot>/docs`。env を最優先に残すのは
   * 既存環境の上書き手段を壊さないため。内蔵既定として他ワークスペースの絶対パスを
   * 持たせないのが本メソッドの主目的で、フォールバック先は必ず自分の作業ツリー内にする。
   */
  private resolveDocsSubdir(envKey: string, subdir: string): string {
    const fromEnv = process.env[envKey];
    if (fromEnv) return fromEnv;
    const docsRoot = this.deps.docsRoot?.trim();
    if (docsRoot) return path.join(docsRoot, subdir);
    return path.join(this.deps.gitRoot, 'docs', subdir);
  }

  /**
   * 判断ログの置き場所 `<docsRoot>/records/tasks`。
   *
   * 優先順は env > lep.json の docsRoot（review と同じ値）> `<gitRoot>/CLAUDE.md` の `- docsRoot:` 行
   * （spec 31.trail/24 FR-JL-1。anytime-dev-cycle の preflight・agent-core の findTaskRecordsDir と同じ行）>
   * `<gitRoot>/docs`。CLAUDE.md を読むのは、lep.json に docsRoot を書いていない環境でも log.md が
   * 取り込めるようにするため（log.md の置き場所は CLAUDE.md の docsRoot が正）。
   */
  private resolveTasksDir(): string {
    const fromEnv = process.env['MEMORY_CORE_JUDGMENT_LOG_DIR'];
    if (fromEnv) return fromEnv;
    const docsRoot = this.deps.docsRoot?.trim() || readDocsRootFromClaudeMd(this.deps.gitRoot, this.logger);
    return path.join(docsRoot ?? path.join(this.deps.gitRoot, 'docs'), 'records', 'tasks');
  }

  private save(): void {
    this.deps.memDb.save();
  }

  /** セッションを保存して閉じる。 */
  close(): void {
    this.deps.memDb.save();
    this.deps.memDb.close();
  }

  // ── code (incremental + reconciliation, in-memory entity_ids 受け渡し) ───────
  async runCode(): Promise<ScopeResult> {
    const { memDb } = this.deps;
    const logger = this.logger;
    const gitRoot = this.deps.gitRoot;
    const tsconfigPath = process.env['MEMORY_CORE_TSCONFIG'] ?? path.join(gitRoot, 'tsconfig.json');
    const repoName = this.repoName;

    this.status?.start('code_incremental');
    let codeEntityIds: Set<string>;
    let codeWasSkipped = false;
    let processed = 0;
    try {
      const codeResult = await runCodeIncremental({ db: memDb.db, repoName, tsconfigPath, gitRoot, logger });
      codeEntityIds = codeResult.current_entity_ids;
      codeWasSkipped = codeResult.status === 'skipped';
      processed = codeResult.items_processed;
      this.status?.finish('code_incremental', codeResult.status === 'skipped' ? 'skipped' : codeResult.status, codeResult.items_processed, 0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish('code_incremental', 'error', 0, 0, msg);
      return { scope: 'code_incremental', status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
    this.save();

    // reconciliation: entity_ids が空なら全 entity 誤 soft-delete になるため skip する
    // (ハード制約)。status==='skipped' だけを見ていると、ingestAstFacts が実行できず
    // entity_ids が空のまま status が success / partial になる経路（TrailGraph 欠落）を
    // 素通りさせるため、集合そのものを条件にする。
    const reconciliationUnsafe = codeWasSkipped || codeEntityIds.size === 0;
    this.status?.start('code_reconciliation');
    try {
      if (reconciliationUnsafe) {
        this.status?.finish('code_reconciliation', 'skipped', 0, 0);
      } else {
        const reconResult = runCodeReconciliation({
          db: memDb.db,
          repoName,
          currentEntityIds: codeEntityIds,
          recordedAt: new Date().toISOString(),
          logger,
        });
        this.status?.finish('code_reconciliation', reconResult.status, reconResult.soft_deleted, 0);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish('code_reconciliation', 'error', 0, 0, msg);
      return { scope: 'code_reconciliation', status: 'error', itemsProcessed: processed, itemsFailed: 0, error: msg };
    }
    this.save();
    return { scope: 'code_incremental', status: codeWasSkipped ? 'skipped' : 'ok', itemsProcessed: processed, itemsFailed: 0 };
  }

  // ── bug history ─────────────────────────────────────────────────────────────
  async runBugHistory(): Promise<ScopeResult> {
    const { memDb } = this.deps;
    const logger = this.logger;
    this.status?.start('bug_history_incremental');
    try {
      const bugResult = await runBugHistoryIncremental({
        db: memDb.db,
        repoName: this.repoName,
        repoRoot: this.deps.gitRoot,
        logger,
      });
      this.status?.finish('bug_history_incremental', bugResult.status, bugResult.items_processed, 0);
      this.save();
      return { scope: 'bug_history_incremental', status: bugResult.status, itemsProcessed: bugResult.items_processed, itemsFailed: 0 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish('bug_history_incremental', 'error', 0, 0, msg);
      return { scope: 'bug_history_incremental', status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
  }

  // ── review ──────────────────────────────────────────────────────────────────
  /**
   * runReviewBackfill を 1 回だけ実行する。
   *
   * 完了印は caravan_pipeline_state の専用スコープに置く。毎回走らせないのは、
   * 全期間のメッセージ再走査が数十秒かかるため。失敗しても取込本体は止めない
   * （是正は次回に持ち越せる）。
   */
  private runReviewBackfillOnce(): void {
    const { memDb } = this.deps;
    // **本スコープに限り** last_processed_at は前進カーソルではなく一回限りの完了印。
    // 他スコープ（code_incremental / rag_fts_rebuild 等）では
    // 「一度でも走った時刻」で、毎回更新される。同じ列に逆の意味を載せているため、
    // last_processed_at を一括操作する処理（例: 本ファイルの backfill window 拡張検知）へ
    // 本スコープを含めてはならない（含めると是正が黙って再実行される）。
    // status に専用値を足さないのは CHECK が idle/running/quarantine/error のため。
    // scope 自体は migration 021 で CHECK へ追加済み。
    //
    // 再実行したいときは `DELETE FROM caravan_pipeline_state WHERE scope='review_body_backfill'`。
    // runReviewBackfill は冪等（空欄のみ補完・削除は対象消滅で 0 件）なので再実行は安全。
    const scope = 'review_body_backfill';
    const stmt = memDb.db.prepare(
      'SELECT last_processed_at FROM caravan_pipeline_state WHERE scope = ?',
    );
    let done = false;
    try {
      done = String(stmt.get(scope)?.['last_processed_at'] ?? '') !== '';
    } finally {
      stmt.free?.();
    }
    if (done) return;

    const recordedAt = new Date().toISOString();
    try {
      const result = runReviewBackfill({ db: memDb.db, recordedAt, logger: this.logger });
      if (result.status !== 'success') {
        this.logger.error(
          `[${recordedAt}] [ERROR] [anytime-memory] runReviewBackfillOnce: ${result.error_detail}`,
        );
        return;
      }
      // 走査対象が 0 件のときは印を打たない。activity.db の差し替え直後・取込ラグ中は
      // ブロックが 0 件で「成功」を返すため、ここで印を打つと**何も是正しないまま
      // 一回限りの機会を消費**し、旧行が永久に空のまま残る（失敗ではないのでログにも
      // 出ない）。次回へ持ち越す。
      if (result.parsed_blocks === 0) {
        this.logger.info(
          `[${recordedAt}] [INFO] [anytime-memory] runReviewBackfillOnce: ` +
            `走査対象 0 件のため完了印を保留（次回再試行）`,
        );
        return;
      }
      memDb.db.run(
        `INSERT INTO caravan_pipeline_state (scope, status, last_processed_at, error_detail)
         VALUES (?, 'idle', ?, '')
         ON CONFLICT(scope) DO UPDATE SET last_processed_at = excluded.last_processed_at`,
        [scope, recordedAt],
      );
      this.logger.info(
        `[${recordedAt}] [INFO] [anytime-memory] runReviewBackfillOnce: ` +
          `bodies_filled=${result.bodies_filled} shells_removed=${result.shells_removed}`,
      );
    } catch (err) {
      this.logger.error(
        `[${recordedAt}] [ERROR] [anytime-memory] runReviewBackfillOnce: 失敗（取込は継続）`,
        err,
      );
    }
  }

  async runReview(): Promise<ScopeResult> {
    const { memDb } = this.deps;
    const logger = this.logger;
    const reviewDir = this.resolveDocsSubdir('MEMORY_CORE_REVIEW_DIR', 'review');
    this.status?.start('review_incremental');
    try {
      // カーソルより古い session review 行の是正。runReviewIncremental は
      // last_processed_at 以降しか読まないため、過去行はこの経路でしか埋まらない。
      // 1 回で収束するので、完了を pipeline_state に記録して以後は走らせない。
      this.runReviewBackfillOnce();

      const reviewResult = await runReviewIncremental({
        db: memDb.db,
        repoName: this.repoName,
        workspaceScope: this.workspaceScope,
        reviewDir,
        logger,
      });
      this.status?.finish('review_incremental', reviewResult.status, reviewResult.items_processed, 0);
      this.save();
      return { scope: 'review_incremental', status: reviewResult.status, itemsProcessed: reviewResult.items_processed, itemsFailed: 0 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish('review_incremental', 'error', 0, 0, msg);
      return { scope: 'review_incremental', status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
  }

  // ── drift detection (純 SQL 多源照合) ───────────────────────────────────────
  async runDrift(): Promise<ScopeResult> {
    const { memDb } = this.deps;
    const logger = this.logger;
    this.status?.start('drift_detection');
    try {
      // 対象ファイル実在ゲート用の resolver。この daemon が管理するのは gitRoot の
      // 1 リポジトリだけなので、repoName 一致以外は null（= 実在チェックせず fail-open）。
      const gitRoot = this.deps.gitRoot;
      const repoName = this.repoName;
      const driftResult = await runDriftDetection({
        db: memDb.db,
        logger,
        resolveRepoRoot: (repo) => (repo === repoName ? gitRoot : null),
      });
      // reopen（再発）も処理件数に含める。除くと再発だけの実行が 0 件処理に見える。
      const driftProcessed =
        driftResult.events_inserted + driftResult.events_updated + driftResult.events_reopened;
      this.status?.finish('drift_detection', driftResult.status, driftProcessed, 0);
      this.save();
      return {
        scope: 'drift_detection',
        status: driftResult.status,
        itemsProcessed: driftProcessed,
        itemsFailed: 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish('drift_detection', 'error', 0, 0, msg);
      return { scope: 'drift_detection', status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
  }

  // ── judgment log (log.md → 判断・指示・drift の解決・レビュー対処・振り返りの訂正) ──────────
  async runJudgmentLog(): Promise<ScopeResult> {
    const { memDb } = this.deps;
    const tasksDir = this.resolveTasksDir();
    this.status?.start(JUDGMENT_LOG_SCOPE);
    try {
      const result = await runJudgmentLogIncremental({
        db: memDb.db,
        tasksDir,
        workspacePath: this.deps.gitRoot,
        logger: this.logger,
      });
      this.status?.finish(JUDGMENT_LOG_SCOPE, result.status, result.items_processed, result.items_failed);
      this.save();
      return {
        scope: JUDGMENT_LOG_SCOPE,
        status: result.status,
        itemsProcessed: result.items_processed,
        itemsFailed: result.items_failed,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status?.finish(JUDGMENT_LOG_SCOPE, 'error', 0, 0, msg);
      return { scope: JUDGMENT_LOG_SCOPE, status: 'error', itemsProcessed: 0, itemsFailed: 0, error: msg };
    }
  }
}

const DOCS_ROOT_LINE = /^- docsRoot:[ \t]*(\S.*)$/m;

/** `<dir>/CLAUDE.md` の `- docsRoot:` 行。無い・読めなければ null（読めないときはログに残す）。 */
function readDocsRootFromClaudeMd(dir: string, logger: PipelineLogger): string | null {
  const claudeMd = path.join(dir, 'CLAUDE.md');
  if (!fs.existsSync(claudeMd)) return null;
  try {
    const value = DOCS_ROOT_LINE.exec(fs.readFileSync(claudeMd, 'utf8'))?.[1].trim();
    if (!value) return null;
    return path.isAbsolute(value) ? value : path.resolve(dir, value);
  } catch (err) {
    logger.error(`[judgment-log] failed to read docsRoot from ${claudeMd}`, err);
    return null;
  }
}
