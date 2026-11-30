import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { sourceRef, type SourceRef } from './sourceRef';
import { totalOf, type Page } from './page';
import { isTrustExcluded, type Trust } from './trust';
import { edgeTrustSql, toTrust, trustExclusionSql } from './trustSql';

export type CausedByRef = {
  entity_id: string;
  display_name: string;
  confidence_label: string;
  /** 出典（FR-20）: 原因のエンティティ */
  source: SourceRef;
  /** 信頼区分（FR-22）: 原因と結び付けた caused_by の edge の区分（結び付けの主張の出自） */
  trust: Trust;
};

export type BugHistoryEntry = {
  bug_fix_id: string;
  commit_sha: string;
  package: string;
  category: string;
  subject: string;
  committed_at: string;
  affected_file_paths: string[];
  introduced_commit_sha: string | null;
  caused_by: CausedByRef[];
  /** 出典（FR-20）: 修正コミット */
  source: SourceRef;
  /** 信頼区分（FR-22）: 修正コミットは一次記録 */
  trust: Trust;
};

function queryByFilePath(
  db: CaravanDbConnection,
  filePath: string,
  pkg: string | undefined,
  category: string | undefined,
  limit: number,
): ReturnType<CaravanDbConnection['exec']> {
  const fileConds: string[] = [];
  const fileParams: (string | number)[] = [filePath];
  if (pkg != null) { fileConds.push('bf.package = ?'); fileParams.push(pkg); }
  if (category != null) { fileConds.push('bf.category = ?'); fileParams.push(category); }
  fileParams.push(limit);
  const wherePart = fileConds.length > 0 ? 'AND ' + fileConds.join(' AND ') : '';
  // DISTINCT の後で数えるため、総件数（末尾列）は外側で付ける
  return db.exec(
      `SELECT *, COUNT(*) OVER () AS total FROM (
         SELECT DISTINCT bf.id, bf.commit_sha, bf.package, bf.category,
                bf.subject_summary, bf.committed_at,
                bf.affected_file_paths_json, bf.introduced_commit_sha, bf.bug_entity_id
         FROM caravan_bug_fixes bf, json_each(bf.affected_file_paths_json)
         WHERE json_each.value = ? ${wherePart}
       )
       ORDER BY committed_at DESC
       LIMIT ?`,
      fileParams,
    );
}

export interface GetBugHistoryInput {
  db: CaravanDbConnection;
  package?: string;
  file_path?: string;
  category?: string;
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  logger: CaravanLogger;
}

export function getBugHistory(input: GetBugHistoryInput): BugHistoryEntry[] {
  return getBugHistoryPage(input).items;
}

/** getBugHistory に、上限で切る前の件数（total）を添える（FR-21） */
export function getBugHistoryPage(input: GetBugHistoryInput): Page<BugHistoryEntry> {
  const { db, limit = 20, logger } = input;
  // 修正コミットはすべて primary。primary を除外したら返す項目は無い
  if (isTrustExcluded('primary', input.exclude_trust)) return { items: [], total: 0 };
  const build = (rows: ReturnType<CaravanDbConnection['exec']>): BugHistoryEntry[] =>
    buildEntries(db, rows, { logger, excludeTrust: input.exclude_trust });

  if (input.file_path != null) {
    // SQL 例外は投げる。空配列に畳むと「この file にバグ履歴なし」と読まれる（FR-23）
    const rows = queryByFilePath(db, input.file_path, input.package, input.category, limit);
    return { items: build(rows), total: totalOf(rows) };
  }

  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (input.package != null) { conditions.push('bf.package = ?'); params.push(input.package); }
  if (input.category != null) { conditions.push('bf.category = ?'); params.push(input.category); }
  params.push(limit);

  const wherePart = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

  const rows = db.exec(
      `SELECT bf.id, bf.commit_sha, bf.package, bf.category,
              bf.subject_summary, bf.committed_at,
              bf.affected_file_paths_json, bf.introduced_commit_sha, bf.bug_entity_id,
              COUNT(*) OVER () AS total
       FROM caravan_bug_fixes bf
       ${wherePart}
       ORDER BY bf.committed_at DESC
       LIMIT ?`,
      params,
    );

  return { items: build(rows), total: totalOf(rows) };
}

function buildEntries(
  db: CaravanDbConnection,
  rows: ReturnType<CaravanDbConnection['exec']>,
  opts: { logger: CaravanLogger; excludeTrust: readonly Trust[] | undefined },
): BugHistoryEntry[] {
  const { logger } = opts;
  const entries: BugHistoryEntry[] = [];
  for (const row of rows[0]?.values ?? []) {
    const bugFixId = row[0] as string;
    const commitSha = row[1] as string;
    const pkg = row[2] as string;
    const category = row[3] as string;
    const subject = row[4] as string;
    const committedAt = row[5] as string;
    const pathsJson = row[6] as string;
    const introducedSha = row[7] as string | null;
    const bugEntityId = row[8] as string;

    let affectedPaths: string[] = [];
    try {
      affectedPaths = JSON.parse(pathsJson);
    } catch (err) {
      // 行単位の破損は他の行を返すために縮退する。全体の失敗ではないためログに残して続ける
      logger.error(`[getBugHistory] affected_file_paths_json parse failed bug_fix=${bugFixId}: ${String(err)}`);
      affectedPaths = [];
    }

    const causedBy = fetchCausedBy(db, bugEntityId, opts.excludeTrust);

    entries.push({
      bug_fix_id: bugFixId,
      commit_sha: commitSha,
      package: pkg,
      category,
      subject,
      committed_at: committedAt,
      affected_file_paths: affectedPaths,
      introduced_commit_sha: introducedSha,
      caused_by: causedBy,
      source: sourceRef('commit', commitSha),
      trust: 'primary',
    });
  }
  return entries;
}

/** caused_by を引く。失敗は投げる（空にすると「原因の記録なし」と読まれる） */
function fetchCausedBy(
  db: CaravanDbConnection,
  bugEntityId: string,
  excludeTrust: readonly Trust[] | undefined,
): CausedByRef[] {
  const trustExpr = edgeTrustSql('me');
  const exclusion = trustExclusionSql(trustExpr, excludeTrust);
  const rows = db.exec(
      `SELECT me.object_entity_id, ent.display_name, me.confidence_label, ${trustExpr}
       FROM caravan_edges me
       JOIN caravan_entities ent ON ent.id = me.object_entity_id
       WHERE me.subject_entity_id = ?
         AND me.predicate = 'caused_by'
         AND me.valid_to IS NULL
         AND me.confidence_label != 'AMBIGUOUS'${exclusion.sql}`,
      [bugEntityId, ...exclusion.params],
    );
  return (rows[0]?.values ?? []).map((row) => ({
    entity_id: row[0] as string,
    display_name: row[1] as string,
    confidence_label: row[2] as string,
    source: sourceRef('entity', row[0] as string),
    trust: toTrust(row[3]),
  }));
}
