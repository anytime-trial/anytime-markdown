import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { CaravanDbConnection } from '../db/connection/types';
import { ensureJudgmentLogSourceColumns } from '../db/migrations/043_judgment_log_entries';
import { ensureJudgmentMaterialsColumns } from '../db/migrations/046_judgment_materials';
import { deriveJudgmentLog, parseTaskIndex } from '../ingest/judgment-log/deriveJudgmentLog';
import { parseJudgmentLog } from '../ingest/judgment-log/parseJudgmentLog';
import { isRecordableJudgmentLogWarning, type JudgmentLogWarning } from '../ingest/judgment-log/types';
import { type CaravanLogger,noopLogger } from '../logger';
import {
  clearJudgmentLogDerivedRows,
  existingTables,
  JUDGMENT_LOG_FAILED_SCOPE,
} from './judgmentLog/clearJudgmentLogDerivedRows';
import { ensureJudgmentLogTargetTables } from './judgmentLog/ensureJudgmentLogTargetTables';
import { type DerivationIssue,insertJudgmentLogDerivedRows } from './judgmentLog/insertJudgmentLogDerivedRows';
import { PipelineRunLedger } from './PipelineRunLedger';

/**
 * 解釈の規則の版。内容ハッシュに含め、規則（見出しの種類・必須の子項目・代行の条件・警告の分類）を変えたら上げる。
 * 上げないと、本文の変わらない取り込み済みの log.md は読み直されず、古い規則の解釈が DB に残る。
 */
export const JUDGMENT_LOG_INTERPRETER_VERSION = 'judgment-log-interpreter/3';

/**
 * 判断ログ（`<docsRoot>/records/tasks/<タスク ID>/log.md`）の取り込み（spec 31.trail/24 FR-JL-1〜5）。
 *
 * - 内容ハッシュ（log.md と index.md の行の説明）が変わったファイルだけを読み直す。ハッシュは
 *   caravan_judgment_log_sources に持つ（caravan_pipeline_state は scope の CHECK でこの取り込みを受けない）
 * - 参照先が見つからなかったファイル（pending_refs > 0）は、ハッシュが同じでも毎回読み直す
 * - ファイル単位で、派生行の削除と入れ直しを 1 トランザクションで行う（FR-JL-2）
 * - 1 ファイルの失敗は他を止めない（fail-open。§4.3）。失敗したファイルはハッシュを進めず、次の回に読み直す
 * - 消えたファイルの派生行は消す。ただし records/tasks が無いとき（docs リポジトリの未配置・
 *   マウント外れ）は、全ファイルが消えたように見えるので何も消さない
 */
export const JUDGMENT_LOG_SCOPE = 'judgment_log_incremental';

type PipelineStatus = 'success' | 'partial' | 'error';

export interface JudgmentLogIncrementalResult {
  status: PipelineStatus;
  /** 読み直したファイル数 */
  items_processed: number;
  files_skipped: number;
  files_removed: number;
  items_failed: number;
  entries_inserted: number;
  /** caravan_failed_items へ積んだ警告の数（書式外の行・欠けた代行・見つからない参照） */
  warnings: number;
  duration_ms: number;
}

export interface RunJudgmentLogIncrementalInput {
  db: CaravanDbConnection;
  /**
   * `<docsRoot>/records/tasks`。**必須**（runReviewIncremental の reviewDir と同じ理由で、
   * 特定ワークスペースの既定へ倒さない）。
   */
  tasksDir: string;
  /** 指示の workspace_path に入れる、取り込みを実行しているワークスペースのルート */
  workspacePath: string;
  logger?: CaravanLogger;
  /** 規範文書の読み取り（引用の解決）。テスト用。既定は fs */
  readDoc?: (docPath: string) => string | null;
  /** 現在時刻。テスト用 */
  now?: () => string;
}

interface SourceState {
  readonly hash: string;
  readonly pendingRefs: number;
}

interface Totals {
  processed: number;
  skipped: number;
  removed: number;
  failed: number;
  entries: number;
  warnings: number;
}

export function runJudgmentLogIncremental(input: RunJudgmentLogIncrementalInput): JudgmentLogIncrementalResult {
  const { db, tasksDir } = input;
  const logger = input.logger ?? noopLogger;
  const now = input.now ?? (() => new Date().toISOString());
  const readDoc = input.readDoc ?? readDocFromFs(logger);
  const startMs = Date.now();
  const ledger = new PipelineRunLedger({ db, scope: JUDGMENT_LOG_SCOPE, wave: 'memory', tier: 3, logger });
  ledger.start(now());
  const totals: Totals = { processed: 0, skipped: 0, removed: 0, failed: 0, entries: 0, warnings: 0 };

  let dirMissing = false;
  try {
    ensureJudgmentLogTargetTables(db, logger);
    ensureJudgmentLogSourceColumns(db);
    // source_path の後に足す（新規 DB の列順に揃える）
    ensureJudgmentMaterialsColumns(db);
    if (fs.existsSync(tasksDir)) {
      const states = readSourceStates(db);
      const files = listLogFiles(tasksDir, logger);
      const index = readTaskIndex(tasksDir, logger);
      for (const file of files) {
        processFile({ db, file, index, states, input, readDoc, now: now(), logger, totals });
      }
      removeVanishedSources(db, tasksDir, new Set(files), states, now(), logger, totals);
    } else {
      dirMissing = true;
      logger.error(`[judgment-log] runJudgmentLogIncremental: tasksDir does not exist, skip (dir=${tasksDir})`);
    }
  } catch (err) {
    logger.error(`[judgment-log] runJudgmentLogIncremental: aborted`, err);
    totals.failed += 1;
  }

  const degraded = totals.failed > 0 || dirMissing;
  const status: PipelineStatus =
    totals.failed > 0 && totals.processed === 0 ? 'error' : degraded ? 'partial' : 'success';
  const detail = [
    dirMissing ? `tasks_dir_missing: ${tasksDir}` : '',
    totals.failed > 0 ? `${totals.failed} file(s) failed to ingest` : '',
  ].filter((s) => s !== '');
  ledger.finish(
    status,
    { items_processed: totals.processed, entities_inserted: totals.entries, edges_inserted: 0, items_failed: totals.failed },
    detail.join('; '),
  );
  const result: JudgmentLogIncrementalResult = {
    status,
    items_processed: totals.processed,
    files_skipped: totals.skipped,
    files_removed: totals.removed,
    items_failed: totals.failed,
    entries_inserted: totals.entries,
    warnings: totals.warnings,
    duration_ms: Date.now() - startMs,
  };
  logger.info(`[judgment-log] runJudgmentLogIncremental: done ${JSON.stringify(result)}`);
  return result;
}

function readDocFromFs(logger: CaravanLogger): (docPath: string) => string | null {
  const cache = new Map<string, string | null>();
  return (docPath) => {
    if (cache.has(docPath)) return cache.get(docPath) ?? null;
    let body: string | null = null;
    try {
      body = fs.readFileSync(docPath, 'utf8');
    } catch (err) {
      logger.info(`[judgment-log] cited document unreadable path=${docPath}: ${String(err)}`);
    }
    cache.set(docPath, body);
    return body;
  };
}

/** 取り込み順をロケールに依存させないため、localeCompare は使わない。 */
function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function listLogFiles(tasksDir: string, logger: CaravanLogger): string[] {
  try {
    return fs
      .readdirSync(tasksDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(tasksDir, d.name, 'log.md'))
      .filter((p) => fs.existsSync(p))
      .sort(compareCodeUnits);
  } catch (err) {
    logger.error(`[judgment-log] failed to list tasksDir=${tasksDir}`, err);
    throw err;
  }
}

function readTaskIndex(tasksDir: string, logger: CaravanLogger): ReadonlyMap<string, string> {
  const indexPath = path.join(tasksDir, 'index.md');
  if (!fs.existsSync(indexPath)) return new Map();
  try {
    return parseTaskIndex(fs.readFileSync(indexPath, 'utf8'));
  } catch (err) {
    logger.error(`[judgment-log] failed to read ${indexPath} (summary の代わりは使わない)`, err);
    return new Map();
  }
}

function readSourceStates(db: CaravanDbConnection): Map<string, SourceState> {
  const rows = db.exec(`SELECT source_path, content_hash, pending_refs FROM caravan_judgment_log_sources`);
  return new Map(
    (rows[0]?.values ?? []).map((r) => [String(r[0]), { hash: String(r[1]), pendingRefs: Number(r[2]) }] as const),
  );
}

function taskIdOf(file: string): string {
  return path.basename(path.dirname(file));
}

interface ProcessFileArgs {
  readonly db: CaravanDbConnection;
  readonly file: string;
  readonly index: ReadonlyMap<string, string>;
  readonly states: ReadonlyMap<string, SourceState>;
  readonly input: RunJudgmentLogIncrementalInput;
  readonly readDoc: (docPath: string) => string | null;
  readonly now: string;
  readonly logger: CaravanLogger;
  readonly totals: Totals;
}

function processFile(args: ProcessFileArgs): void {
  const { db, file, index, states, now, logger, totals } = args;
  let content: string;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch (err) {
    logger.error(`[judgment-log] failed to read ${file}`, err);
    recordFailure(db, `${file}#read`, 'read_error', errorDetail(err), now, logger);
    totals.failed += 1;
    return;
  }
  const indexSummary = index.get(taskIdOf(file)) ?? null;
  const hash = createHash('sha256')
    .update(JUDGMENT_LOG_INTERPRETER_VERSION)
    .update('\0')
    .update(content)
    .update('\0')
    .update(indexSummary ?? '')
    .digest('hex');
  const prev = states.get(file);
  if (prev !== undefined && prev.hash === hash && prev.pendingRefs === 0) {
    totals.skipped += 1;
    return;
  }

  let begun = false;
  try {
    // BEGIN の失敗（SQLITE_BUSY など）も 1 ファイルの失敗として扱い、残りのファイルを止めない
    db.run('BEGIN IMMEDIATE');
    begun = true;
    const tables = existingTables(db);
    clearJudgmentLogDerivedRows(db, file, tables, now);
    const parsed = parseJudgmentLog(content, file);
    const derivation = deriveJudgmentLog(parsed, { indexSummary });
    const inserted =
      derivation === null
        ? { entriesInserted: 0, issues: [], missingTargets: 0 }
        : insertJudgmentLogDerivedRows(
            { db, sourcePath: file, tables, now, workspacePath: args.input.workspacePath, readDoc: args.readDoc, logger },
            derivation,
          );
    const warnings = recordWarnings(db, file, [...parsed.warnings, ...(derivation?.warnings ?? [])], inserted.issues, now);
    const pendingRefs = inserted.issues.filter((i) => i.retry).length + inserted.missingTargets;
    db.run(
      `INSERT INTO caravan_judgment_log_sources (source_path, content_hash, pending_refs, ingested_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(source_path) DO UPDATE SET
         content_hash = excluded.content_hash, pending_refs = excluded.pending_refs, ingested_at = excluded.ingested_at`,
      [file, hash, pendingRefs, now],
    );
    db.run('COMMIT');
    totals.processed += 1;
    totals.entries += inserted.entriesInserted;
    totals.warnings += warnings;
    if (inserted.missingTargets > 0) {
      logger.info(`[judgment-log] ${file}: ${inserted.missingTargets} derivation(s) waiting for target tables`);
    }
  } catch (err) {
    // BEGIN が失敗したならトランザクションは無い。ROLLBACK すると別の接続の状態に触れずに投げるだけになる
    if (begun) rollback(db, file, logger);
    logger.error(`[judgment-log] failed to ${begun ? 'ingest' : 'begin transaction for'} ${file}`, err);
    recordFailure(db, `${file}#ingest`, begun ? 'ingest_error' : 'begin_error', errorDetail(err), now, logger);
    totals.failed += 1;
  }
}

/** 警告を caravan_failed_items へ積む（FR-JL-5）。キーは `<path>#L<行>:<種類>`。 */
function recordWarnings(
  db: CaravanDbConnection,
  file: string,
  warnings: readonly JudgmentLogWarning[],
  issues: readonly DerivationIssue[],
  now: string,
): number {
  const items = [
    ...warnings
      .filter((w) => isRecordableJudgmentLogWarning(w.kind))
      .map((w) => ({ lineNo: w.lineNo, reason: w.kind as string, message: w.message })),
    ...issues.map((i) => ({ lineNo: i.lineNo, reason: i.reason as string, message: i.message })),
  ];
  for (const w of items) {
    db.run(
      `INSERT INTO caravan_failed_items (scope, item_key, failed_at, reason, detail, attempt_count)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(scope, item_key) DO UPDATE SET
         attempt_count = attempt_count + 1, failed_at = excluded.failed_at, detail = excluded.detail`,
      [JUDGMENT_LOG_FAILED_SCOPE, `${file}#L${w.lineNo}:${w.reason}`, now, w.reason, w.message],
    );
  }
  return items.length;
}

function recordFailure(
  db: CaravanDbConnection,
  itemKey: string,
  reason: string,
  detail: string,
  now: string,
  logger: CaravanLogger,
): void {
  try {
    db.run(
      `INSERT INTO caravan_failed_items (scope, item_key, failed_at, reason, detail, attempt_count)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(scope, item_key) DO UPDATE SET
         attempt_count = attempt_count + 1, failed_at = excluded.failed_at, detail = excluded.detail`,
      [JUDGMENT_LOG_FAILED_SCOPE, itemKey, now, reason, detail],
    );
  } catch (err) {
    logger.error(`[judgment-log] failed to record failure item=${itemKey}`, err);
  }
}

function rollback(db: CaravanDbConnection, file: string, logger: CaravanLogger): void {
  // SQLITE_FULL などでは SQLite が先に巻き戻しており、ROLLBACK 自体が投げる。元の例外を落とさない
  try {
    db.run('ROLLBACK');
  } catch (err) {
    logger.error(`[judgment-log] rollback failed file=${file}`, err);
  }
}

function errorDetail(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err);
}

/** tasksDir 配下にあったが今は無いファイルの派生行を消す。 */
function removeVanishedSources(
  db: CaravanDbConnection,
  tasksDir: string,
  present: ReadonlySet<string>,
  states: ReadonlyMap<string, SourceState>,
  now: string,
  logger: CaravanLogger,
  totals: Totals,
): void {
  const prefix = tasksDir.endsWith(path.sep) ? tasksDir : tasksDir + path.sep;
  for (const sourcePath of states.keys()) {
    if (!sourcePath.startsWith(prefix) || present.has(sourcePath)) continue;
    let begun = false;
    try {
      db.run('BEGIN IMMEDIATE');
      begun = true;
      clearJudgmentLogDerivedRows(db, sourcePath, existingTables(db), now);
      db.run(`DELETE FROM caravan_judgment_log_sources WHERE source_path = ?`, [sourcePath]);
      db.run('COMMIT');
      totals.removed += 1;
      logger.info(`[judgment-log] removed derived rows of vanished ${sourcePath}`);
    } catch (err) {
      if (begun) rollback(db, sourcePath, logger);
      logger.error(`[judgment-log] failed to remove derived rows of ${sourcePath}`, err);
      recordFailure(db, `${sourcePath}#remove`, begun ? 'remove_error' : 'begin_error', errorDetail(err), now, logger);
      totals.failed += 1;
    }
  }
}
