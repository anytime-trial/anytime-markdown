import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { sourceRef, type SourceRef } from './sourceRef';
import { totalOf, type Page } from './page';
import type { Trust } from './trust';
import { findingTrustSql, toTrust, trustExclusionSql } from './trustSql';

export type UnaddressedReviewFinding = {
  finding_id: string;
  review_id: string;
  category: string;
  severity: string;
  finding_text: string;
  suggestion_text: string;
  target_file_path: string | null;
  target_symbol: string | null;
  checklist_ref: string | null;
  /** 抽出元。'' = 書式準拠のパーサ、'llm:<model>' = LLM 再抽出（精度が劣る） */
  extracted_by: string;
  recorded_at: string;
  /** 出典（FR-20）: 指摘 */
  source: SourceRef;
  /** 信頼区分（FR-22）: 親レビューと抽出経路のうち弱いほう */
  trust: Trust;
};

export interface ListUnaddressedReviewFindingsInput {
  db: CaravanDbConnection;
  severity?: string;
  daysSinceMin?: number;
  target_file_path?: string;
  category?: string;
  checklist_ref?: string;
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  /** 現在は使わない（失敗は投げる）。既存の呼び出し側との互換のため受け取る */
  logger?: CaravanLogger;
}

const TRUST_EXPR = findingTrustSql('r', 'rf');

export function listUnaddressedReviewFindings(input: ListUnaddressedReviewFindingsInput): UnaddressedReviewFinding[] {
  return listUnaddressedReviewFindingsPage(input).items;
}

/** listUnaddressedReviewFindings に、上限で切る前の件数（total）を添える（FR-21） */
export function listUnaddressedReviewFindingsPage(
  input: ListUnaddressedReviewFindingsInput,
): Page<UnaddressedReviewFinding> {
  const { db, limit = 50 } = input;

  const conditions: string[] = ['rf.addressed_at IS NULL'];
  const params: (string | number)[] = [];

  if (input.severity != null) {
    conditions.push('rf.severity = ?');
    params.push(input.severity);
  }
  if (input.daysSinceMin != null) {
    conditions.push(`rf.recorded_at <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')`);
    params.push(input.daysSinceMin);
  }
  if (input.target_file_path != null) {
    conditions.push('rf.target_file_path = ?');
    params.push(input.target_file_path);
  }
  if (input.category != null) {
    conditions.push('rf.category = ?');
    params.push(input.category);
  }
  if (input.checklist_ref != null) {
    conditions.push('rf.checklist_ref = ?');
    params.push(input.checklist_ref);
  }
  const exclusion = trustExclusionSql(TRUST_EXPR, input.exclude_trust);
  params.push(...exclusion.params, limit);

  const where = conditions.join(' AND ') + exclusion.sql;
  // SQL 例外は投げる。空配列に畳むと「未対処の指摘なし」と読まれ、ゲートが素通りする（FR-23）
  const rows = db.exec(
      `SELECT rf.id, rf.review_id, rf.category, rf.severity,
              rf.finding_text, rf.suggestion_text,
              rf.target_file_path, rf.target_symbol, rf.checklist_ref,
              rf.extracted_by, rf.recorded_at, ${TRUST_EXPR},
              COUNT(*) OVER () AS total
       FROM caravan_review_findings rf
       LEFT JOIN caravan_reviews r ON r.id = rf.review_id
       WHERE ${where}
       ORDER BY rf.recorded_at ASC
       LIMIT ?`,
      params,
    );

  const items = (rows[0]?.values ?? []).map((row) => ({
    finding_id: row[0] as string,
    review_id: row[1] as string,
    category: row[2] as string,
    severity: row[3] as string,
    finding_text: row[4] as string,
    suggestion_text: row[5] as string,
    target_file_path: row[6] as string | null,
    target_symbol: row[7] as string | null,
    checklist_ref: row[8] as string | null,
    extracted_by: (row[9] as string | null) ?? '',
    recorded_at: row[10] as string,
    source: sourceRef('finding', row[0] as string),
    trust: toTrust(row[11]),
  }));
  return { items, total: totalOf(rows) };
}
