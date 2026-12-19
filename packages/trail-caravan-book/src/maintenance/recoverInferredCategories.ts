/**
 * LLM が推論した指摘カテゴリを、原文の決定論的な解析結果へ置き換える保守処理。
 *
 * 旧パーサは `カテゴリ:` 行を読まず LLM に推論させていたため、レビュアーが明示した
 * 指摘にも category_inferred_by='llm' が付いている。一括で 'other' へ戻すと明示された値まで
 * 失われ、取り込みは既存行を更新しないので再取り込みでも戻らない。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { entityId } from '../canonical/entityId';
import type { CaravanDbConnection } from '../db/connection/types';
import type { ParsedFinding } from '../ingest/review/findingHelpers';
import { parseReviewDoc } from '../ingest/review/parseReviewDoc';
import { parseReviewSessions } from '../ingest/review/parseReviewSession';
import { allWorkspacesScope } from '../ingest/workspaceScope';
import { noopLogger, type CaravanLogger } from '../logger';

const EPOCH = '1970-01-01T00:00:00.000Z';

interface InferredFinding {
  readonly id: string;
  readonly findingIndex: number;
  readonly findingText: string;
}

export interface RecoveredCategory {
  readonly findingId: string;
  readonly category: ParsedFinding['category'];
}

export interface RecoverInferredCategoriesInput {
  /** `trail` スキーマ（activity.db）を接続済みであること。 */
  readonly db: CaravanDbConnection;
  /** レビュー文書の `source_ref`（`review/x.md`）の起点。未設定なら文書由来は復元しない。 */
  readonly docsRoot: string | undefined;
  readonly logger?: CaravanLogger;
}

function loadInferredFindings(db: CaravanDbConnection): {
  byReview: Map<string, InferredFinding[]>;
  docRefs: Map<string, string>;
} {
  const byReview = new Map<string, InferredFinding[]>();
  const docRefs = new Map<string, string>();
  const rows =
    db.exec(
      `SELECT f.id, f.review_id, f.finding_index, f.finding_text, r.source_kind, r.source_ref
         FROM caravan_review_findings f JOIN caravan_reviews r ON r.id = f.review_id
        WHERE f.category_inferred_by <> ''`,
    )[0]?.values ?? [];
  for (const [id, reviewId, index, text, kind, ref] of rows) {
    const key = String(reviewId);
    const list = byReview.get(key) ?? [];
    list.push({ id: String(id), findingIndex: Number(index), findingText: String(text) });
    byReview.set(key, list);
    if (kind === 'review_doc') docRefs.set(key, String(ref));
  }
  return { byReview, docRefs };
}

/** 番号と本文の両方が一致した指摘だけを採る。取り込み後に原文が編集されると番号がずれるため。 */
function matchFindings(
  stored: readonly InferredFinding[],
  parsed: readonly ParsedFinding[],
): RecoveredCategory[] {
  const recovered: RecoveredCategory[] = [];
  for (const finding of stored) {
    const source = parsed.find(
      (p) => p.finding_index === finding.findingIndex && p.finding_text === finding.findingText,
    );
    if (source !== undefined && source.category !== 'other') {
      recovered.push({ findingId: finding.id, category: source.category });
    }
  }
  return recovered;
}

function parseDocFindings(filePath: string, relPath: string, logger: CaravanLogger): readonly ParsedFinding[] {
  try {
    return parseReviewDoc({ rel_path: relPath, content: fs.readFileSync(filePath, 'utf8') })?.findings ?? [];
  } catch (err) {
    logger.error(`[anytime-memory] recoverInferredCategories: 原文を読めません file=${filePath}`, err);
    return [];
  }
}

/** 原文から復元できるカテゴリを集める（書き込まない）。 */
export function findRecoverableCategories(input: RecoverInferredCategoriesInput): RecoveredCategory[] {
  const { db, docsRoot } = input;
  const logger = input.logger ?? noopLogger;
  const { byReview, docRefs } = loadInferredFindings(db);
  if (byReview.size === 0) return [];

  const recovered: RecoveredCategory[] = [];
  if (docsRoot !== undefined) {
    for (const [reviewId, relPath] of docRefs) {
      const parsed = parseDocFindings(path.join(docsRoot, relPath), relPath, logger);
      recovered.push(...matchFindings(byReview.get(reviewId) ?? [], parsed));
    }
  }
  const sessions = parseReviewSessions({
    db,
    sinceISO: EPOCH,
    workspaceScope: allWorkspacesScope(),
    logger: { warn: (msg: string) => logger.info(msg) },
  });
  for (const session of sessions) {
    const reviewId = entityId('Review', `${session.session_id}#${session.message_uuid_start}`);
    recovered.push(...matchFindings(byReview.get(reviewId) ?? [], session.findings));
  }
  return recovered;
}

/** 復元したカテゴリを書き込み、推論の印を外す。 */
export function applyRecoveredCategories(
  db: CaravanDbConnection,
  recovered: readonly RecoveredCategory[],
): void {
  for (const { findingId, category } of recovered) {
    db.run(
      `UPDATE caravan_review_findings SET category = ?, category_inferred_by = '' WHERE id = ?`,
      [category, findingId],
    );
  }
}
