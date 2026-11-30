import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { capSources, sourceRef, type CappedSources, type SourceRef } from './sourceRef';
import { isTrustExcluded, weakestTrust, type Trust } from './trust';
import { edgeTrustSql, toTrust, trustExclusionSql } from './trustSql';

export type BugFixSummary = {
  bug_fix_id: string;
  commit_sha: string;
  subject: string;
  committed_at: string;
  /** 出典（FR-20）: 修正コミット */
  source: SourceRef;
  /** 信頼区分（FR-22）: 修正コミットは一次記録 */
  trust: Trust;
};

export type RecurringBugGroup = {
  grouping: 'file_path' | 'package' | 'caused_by';
  grouping_value: string;
  bug_count: number;
  bugs: BugFixSummary[];
  /**
   * 信頼区分（FR-22）。package / file_path のまとまりは修正コミットだけで決まるので primary。
   * caused_by のまとまりは「同じ原因」という結び付けの主張に依るので、使った caused_by の edge のうち最も弱い区分
   */
  trust: Trust;
} & CappedSources;

function toBugFixSummary(row: readonly unknown[]): BugFixSummary {
  return {
    bug_fix_id: row[0] as string,
    commit_sha: row[1] as string,
    subject: row[2] as string,
    committed_at: row[3] as string,
    source: sourceRef('commit', row[1] as string),
    trust: 'primary',
  };
}

/** グループの出典は構成する修正コミット（新しい順に最大 MAX_SOURCES 件。FR-20） */
function toGroup(
  grouping: RecurringBugGroup['grouping'],
  value: string,
  bugs: BugFixSummary[],
  trust: Trust = 'primary',
): RecurringBugGroup {
  return { grouping, grouping_value: value, bug_count: bugs.length, bugs, trust, ...capSources(bugs.map((b) => b.source)) };
}

function queryPackageBugs(
  db: CaravanDbConnection,
  pkg: string,
  windowDays: number,
  minCount: number,
  logger: CaravanLogger,
): RecurringBugGroup | null {
  let rows: ReturnType<CaravanDbConnection['exec']>;
  try {
    rows = db.exec(
      `SELECT id, commit_sha, subject_summary, committed_at
       FROM caravan_bug_fixes
       WHERE package = ?
         AND committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
       ORDER BY committed_at DESC`,
      [pkg, windowDays],
    );
  } catch (err) {
    logger.error(`[listRecurringBugs] package query failed: ${String(err)}, Stack: ${err instanceof Error ? err.stack : ''}`);
    return null;
  }
  const bugs = (rows[0]?.values ?? []).map(toBugFixSummary);
  return bugs.length >= minCount ? toGroup('package', pkg, bugs) : null;
}

function queryFilePathBugs(
  db: CaravanDbConnection,
  filePath: string,
  windowDays: number,
  minCount: number,
  logger: CaravanLogger,
): RecurringBugGroup | null {
  let rows: ReturnType<CaravanDbConnection['exec']>;
  try {
    rows = db.exec(
      `SELECT caravan_bug_fixes.id, commit_sha, subject_summary, committed_at
       FROM caravan_bug_fixes, json_each(affected_file_paths_json)
       WHERE json_each.value = ?
         AND committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
       ORDER BY committed_at DESC`,
      [filePath, windowDays],
    );
  } catch (err) {
    logger.error(`[listRecurringBugs] file_path query failed: ${String(err)}, Stack: ${err instanceof Error ? err.stack : ''}`);
    return null;
  }
  const bugs = (rows[0]?.values ?? []).map(toBugFixSummary);
  return bugs.length >= minCount ? toGroup('file_path', filePath, bugs) : null;
}

function queryCausedByBugs(
  db: CaravanDbConnection,
  causedByEntityId: string,
  windowDays: number,
  minCount: number,
  opts: { logger: CaravanLogger; excludeTrust: readonly Trust[] | undefined },
): RecurringBugGroup | null {
  const { logger } = opts;
  const trustExpr = edgeTrustSql('e');
  const exclusion = trustExclusionSql(trustExpr, opts.excludeTrust);
  let bugEntityRows: ReturnType<CaravanDbConnection['exec']>;
  try {
    bugEntityRows = db.exec(
      `SELECT DISTINCT e.subject_entity_id, ${trustExpr}
       FROM caravan_edges e
       WHERE e.predicate = 'caused_by'
         AND e.object_entity_id = ?
         AND e.valid_to IS NULL
         AND e.confidence_label != 'AMBIGUOUS'${exclusion.sql}`,
      [causedByEntityId, ...exclusion.params],
    );
  } catch (err) {
    logger.error(`[listRecurringBugs] caused_by query failed: ${String(err)}, Stack: ${err instanceof Error ? err.stack : ''}`);
    return null;
  }

  const edgeRows = bugEntityRows[0]?.values ?? [];
  const bugEntityIds = [...new Set(edgeRows.map((r) => r[0] as string))];
  if (bugEntityIds.length < minCount) return null;
  const groupTrust = weakestTrust(...edgeRows.map((r) => toTrust(r[1])));

  const bugs: BugFixSummary[] = [];
  for (const bugEntityId of bugEntityIds) {
    let fixRows: ReturnType<CaravanDbConnection['exec']>;
    try {
      fixRows = db.exec(
        `SELECT id, commit_sha, subject_summary, committed_at
         FROM caravan_bug_fixes
         WHERE bug_entity_id = ?
           AND committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
         ORDER BY committed_at DESC LIMIT 1`,
        [bugEntityId, windowDays],
      );
    } catch (err) {
      logger.error(`[listRecurringBugs] bug fix lookup failed entity=${bugEntityId}: ${String(err)}`);
      continue;
    }
    if (fixRows[0]?.values?.length) {
      bugs.push(toBugFixSummary(fixRows[0].values[0]));
    }
  }
  return bugs.length >= minCount
    ? toGroup('caused_by', causedByEntityId, bugs, groupTrust)
    : null;
}

export function listRecurringBugs(input: {
  db: CaravanDbConnection;
  package?: string;
  file_path?: string;
  caused_by_entity_id?: string;
  windowDays?: number;
  minCount?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  logger: CaravanLogger;
}): RecurringBugGroup[] {
  const { db, windowDays = 90, minCount = 2, logger } = input;
  const results: RecurringBugGroup[] = [];
  // まとまりを構成する修正コミットはすべて primary。primary を除外したら返す項目は無い
  if (isTrustExcluded('primary', input.exclude_trust)) return results;

  if (input.package != null) {
    const group = queryPackageBugs(db, input.package, windowDays, minCount, logger);
    if (group) results.push(group);
    return results;
  }

  if (input.file_path != null) {
    const group = queryFilePathBugs(db, input.file_path, windowDays, minCount, logger);
    if (group) results.push(group);
    return results;
  }

  if (input.caused_by_entity_id != null) {
    const group = queryCausedByBugs(db, input.caused_by_entity_id, windowDays, minCount, {
      logger,
      excludeTrust: input.exclude_trust,
    });
    if (group) results.push(group);
  }

  return results;
}
