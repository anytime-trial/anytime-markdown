import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { sourceRef, type SourceRef } from './sourceRef';
import { totalOf, type Page } from './page';
import type { Trust } from './trust';
import { findingTrustSql, toTrust, trustExclusionSql } from './trustSql';
import { packagePathCondition } from './packagePathSql';

export type ReviewFindingSummary = {
  finding_id: string;
  finding_index: number;
  category: string;
  severity: string;
  finding_text: string;
  suggestion_text: string;
  target_file_path: string | null;
  target_symbol: string | null;
  addressed_commit_sha: string | null;
  addressed_at: string | null;
  recorded_at: string;
  precedes_bug_entity_ids: string[];
  /** 出典（FR-20）: 指摘 */
  source: SourceRef;
  /** 信頼区分（FR-22）: 親レビューと抽出経路のうち弱いほう */
  trust: Trust;
};

export type ReviewHistoryEntry = {
  review_id: string;
  source_kind: string;
  source_ref: string;
  target_kind: string;
  title: string;
  reviewer: string;
  severity_overall: string;
  reviewed_at: string;
  findings: ReviewFindingSummary[];
  /** 出典（FR-20）: レビュー */
  source: SourceRef;
  /** 信頼区分（FR-22）: 取込時に確定した caravan_reviews.trust */
  trust: Trust;
};

type QueryRows = ReturnType<CaravanDbConnection['exec']>;

/** 絞り込み条件を WHERE 句とバインド値へ組み立てる（LIMIT は末尾に付く）。 */
function buildHistoryQuery(
  input: { target_file_path?: string; package?: string; category?: string; exclude_trust?: readonly Trust[] },
  limit: number,
): { where: string; params: (string | number)[] } {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (input.target_file_path != null) {
    conditions.push('rf.target_file_path = ?');
    params.push(input.target_file_path);
  }
  if (input.package != null) {
    const pkg = packagePathCondition('rf.target_file_path', input.package);
    conditions.push(pkg.sql);
    params.push(...pkg.params);
  }
  if (input.category != null) {
    conditions.push('rf.category = ?');
    params.push(input.category);
  }
  // レビュー自身と指摘の両方で除外する。指摘の区分はレビュー以下だが、レビューの区分だけを除外したとき
  // 抽出経路で弱くなった指摘が、除外したはずのレビューの見出しと一緒に返るのを防ぐ
  for (const expr of ['r.trust', findingTrustSql('r', 'rf')]) {
    const exclusion = trustExclusionSql(expr, input.exclude_trust);
    if (exclusion.sql !== '') {
      conditions.push(exclusion.sql.replace(/^ AND /, ''));
      params.push(...exclusion.params);
    }
  }
  params.push(limit);

  return { where: conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '', params };
}

/** レビュー行と指摘行の join 結果を、レビュー単位へ畳み込む。 */
function foldReviewRows(rows: QueryRows): {
  reviewMap: Map<string, ReviewHistoryEntry>;
  findingEntityIds: Map<string, string>;
} {
  const reviewMap = new Map<string, ReviewHistoryEntry>();
  const findingEntityIds = new Map<string, string>();

  for (const row of rows[0]?.values ?? []) {
    const reviewId = row[0] as string;
    let entry = reviewMap.get(reviewId);
    if (entry === undefined) {
      entry = {
        review_id: reviewId,
        source_kind: row[1] as string,
        source_ref: row[2] as string,
        target_kind: row[3] as string,
        title: row[4] as string,
        reviewer: row[5] as string,
        severity_overall: row[6] as string,
        reviewed_at: row[7] as string,
        findings: [],
        source: sourceRef('review', reviewId),
        trust: toTrust(row[20]),
      };
      reviewMap.set(reviewId, entry);
    }

    const findingId = row[8] as string;
    findingEntityIds.set(findingId, row[19] as string);

    entry.findings.push({
      finding_id: findingId,
      finding_index: row[9] as number,
      category: row[10] as string,
      severity: row[11] as string,
      finding_text: row[12] as string,
      suggestion_text: row[13] as string,
      target_file_path: row[14] as string | null,
      target_symbol: row[15] as string | null,
      addressed_commit_sha: row[16] as string | null,
      addressed_at: row[17] as string | null,
      recorded_at: row[18] as string,
      precedes_bug_entity_ids: [],
      source: sourceRef('finding', findingId),
      trust: toTrust(row[21]),
    });
  }

  return { reviewMap, findingEntityIds };
}

/** 各指摘に precedes（後続バグ）の entity id を載せる。取得の失敗は投げる（空にすると「後続バグなし」と読まれる）。 */
function attachPrecedesBugs(
  db: CaravanDbConnection,
  args: { reviewMap: ReadonlyMap<string, ReviewHistoryEntry>; findingEntityIds: ReadonlyMap<string, string> },
): void {
  // Build a flat index of finding_id → finding object across all review entries
  const findingById = new Map<string, ReviewFindingSummary>();
  for (const entry of args.reviewMap.values()) {
    for (const f of entry.findings) {
      findingById.set(f.finding_id, f);
    }
  }

  for (const [findingId, entityId] of args.findingEntityIds) {
    const edgeRows: QueryRows = db.exec(
        `SELECT object_entity_id FROM caravan_edges
         WHERE subject_entity_id = ? AND predicate = 'precedes' AND valid_to IS NULL`,
        [entityId],
      );
    const bugEntityIds = (edgeRows[0]?.values ?? []).map((r) => r[0] as string);
    if (bugEntityIds.length === 0) continue;
    const f = findingById.get(findingId);
    if (f) f.precedes_bug_entity_ids = bugEntityIds;
  }
}

export interface GetReviewHistoryInput {
  db: CaravanDbConnection;
  target_file_path?: string;
  package?: string;
  category?: string;
  include_precedes_bugs?: boolean;
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  /** 現在は使わない（失敗は投げる）。既存の呼び出し側との互換のため受け取る */
  logger?: CaravanLogger;
}

/** 上限はレビューでなく指摘の行に掛かるため、returned と total は指摘の行数で数える */
export type ReviewHistoryPage = Page<ReviewHistoryEntry> & { readonly returned: number };

export function getReviewHistory(input: GetReviewHistoryInput): ReviewHistoryEntry[] {
  return getReviewHistoryPage(input).items;
}

/** getReviewHistory に、上限で切る前の指摘の行数（total）を添える（FR-21） */
export function getReviewHistoryPage(input: GetReviewHistoryInput): ReviewHistoryPage {
  const { db, limit = 20, include_precedes_bugs = false } = input;
  const { where, params } = buildHistoryQuery(input, limit);

  // SQL 例外は投げる。空配列に畳むと「このファイルへのレビュー指摘なし」と読まれる（FR-23）
  const rows: QueryRows = db.exec(
      `SELECT r.id, r.source_kind, r.source_ref, r.target_kind,
              r.title, r.reviewer, r.severity_overall, r.reviewed_at,
              rf.id, rf.finding_index, rf.category, rf.severity,
              rf.finding_text, rf.suggestion_text,
              rf.target_file_path, rf.target_symbol,
              rf.addressed_commit_sha, rf.addressed_at, rf.recorded_at,
              rf.finding_entity_id,
              r.trust, ${findingTrustSql('r', 'rf')},
              COUNT(*) OVER () AS total
       FROM caravan_reviews r
       JOIN caravan_review_findings rf ON rf.review_id = r.id
       ${where}
       ORDER BY r.reviewed_at DESC, rf.finding_index ASC
       LIMIT ?`,
      params,
    );

  const { reviewMap, findingEntityIds } = foldReviewRows(rows);

  if (include_precedes_bugs && findingEntityIds.size > 0) {
    attachPrecedesBugs(db, { reviewMap, findingEntityIds });
  }

  return { items: Array.from(reviewMap.values()), returned: rows[0]?.values.length ?? 0, total: totalOf(rows) };
}
