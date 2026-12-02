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

/** bugs の既定の上限（FR-21）。bug_count は上限で切る前の件数を持つ */
export const DEFAULT_RECURRING_BUGS_LIMIT = 20;

/**
 * グループの出典は構成する修正コミット（新しい順に最大 MAX_SOURCES 件。FR-20）。
 * bugs は新しい順に limit 件で切り、bug_count には切る前の件数を残す（再発の回数は切らない）
 */
function toGroup(
  grouping: RecurringBugGroup['grouping'],
  value: string,
  bugs: BugFixSummary[],
  opts: { limit: number; trust?: Trust },
): RecurringBugGroup {
  return {
    grouping,
    grouping_value: value,
    bug_count: bugs.length,
    bugs: bugs.slice(0, opts.limit),
    trust: opts.trust ?? 'primary',
    ...capSources(bugs.map((b) => b.source)),
  };
}

interface GroupQuery {
  readonly db: CaravanDbConnection;
  readonly windowDays: number;
  readonly minCount: number;
  readonly limit: number;
}

// 各クエリの SQL 例外は投げる。null（該当なし）に畳むと「再発なし」と読まれる（FR-23）

function queryPackageBugs(q: GroupQuery, pkg: string): RecurringBugGroup | null {
  const rows = q.db.exec(
    `SELECT id, commit_sha, subject_summary, committed_at
     FROM caravan_bug_fixes
     WHERE package = ?
       AND committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
     ORDER BY committed_at DESC`,
    [pkg, q.windowDays],
  );
  const bugs = (rows[0]?.values ?? []).map(toBugFixSummary);
  return bugs.length >= q.minCount ? toGroup('package', pkg, bugs, { limit: q.limit }) : null;
}

function queryFilePathBugs(q: GroupQuery, filePath: string): RecurringBugGroup | null {
  const rows = q.db.exec(
    `SELECT caravan_bug_fixes.id, commit_sha, subject_summary, committed_at
     FROM caravan_bug_fixes, json_each(affected_file_paths_json)
     WHERE json_each.value = ?
       AND committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
     ORDER BY committed_at DESC`,
    [filePath, q.windowDays],
  );
  const bugs = (rows[0]?.values ?? []).map(toBugFixSummary);
  return bugs.length >= q.minCount ? toGroup('file_path', filePath, bugs, { limit: q.limit }) : null;
}

function queryCausedByBugs(
  q: GroupQuery,
  causedByEntityId: string,
  excludeTrust: readonly Trust[] | undefined,
): RecurringBugGroup | null {
  const trustExpr = edgeTrustSql('e');
  const exclusion = trustExclusionSql(trustExpr, excludeTrust);
  const bugEntityRows = q.db.exec(
    `SELECT DISTINCT e.subject_entity_id, ${trustExpr}
     FROM caravan_edges e
     WHERE e.predicate = 'caused_by'
       AND e.object_entity_id = ?
       AND e.valid_to IS NULL
       AND e.confidence_label != 'AMBIGUOUS'${exclusion.sql}`,
    [causedByEntityId, ...exclusion.params],
  );

  const edgeRows = bugEntityRows[0]?.values ?? [];
  const bugEntityIds = [...new Set(edgeRows.map((r) => r[0] as string))];
  if (bugEntityIds.length < q.minCount) return null;
  const groupTrust = weakestTrust(...edgeRows.map((r) => toTrust(r[1])));

  const bugs: BugFixSummary[] = [];
  for (const bugEntityId of bugEntityIds) {
    const fixRows = q.db.exec(
      `SELECT id, commit_sha, subject_summary, committed_at
       FROM caravan_bug_fixes
       WHERE bug_entity_id = ?
         AND committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
       ORDER BY committed_at DESC LIMIT 1`,
      [bugEntityId, q.windowDays],
    );
    const row = fixRows[0]?.values?.[0];
    if (row !== undefined) bugs.push(toBugFixSummary(row));
  }
  // バグ実体ごとに引いた順は新しい順ではないので、切る前に並べ直す
  bugs.sort((a, b) => b.committed_at.localeCompare(a.committed_at));
  return bugs.length >= q.minCount
    ? toGroup('caused_by', causedByEntityId, bugs, { limit: q.limit, trust: groupTrust })
    : null;
}

/**
 * 再発しているバグのまとまりを返す。package / file_path / caused_by_entity_id のどれか 1 つが要る
 * （複数あれば先の順で 1 つだけ使う）。条件なしは例外にする — 以前は黙って空を返し、
 * 「再発なし」と区別できなかった（FR-23）。
 */
export function listRecurringBugs(input: {
  db: CaravanDbConnection;
  package?: string;
  file_path?: string;
  caused_by_entity_id?: string;
  windowDays?: number;
  minCount?: number;
  /** グループ内の bugs の上限（既定 20）。bug_count は切る前の件数 */
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  /** 現在は使わない（失敗は投げる）。既存の呼び出し側との互換のため受け取る */
  logger?: CaravanLogger;
}): RecurringBugGroup[] {
  const { package: pkg, file_path: filePath, caused_by_entity_id: causedBy } = input;
  if (pkg == null && filePath == null && causedBy == null) {
    throw new Error('listRecurringBugs requires one of package, file_path or caused_by_entity_id');
  }
  // まとまりを構成する修正コミットはすべて primary。primary を除外したら返す項目は無い
  if (isTrustExcluded('primary', input.exclude_trust)) return [];

  const q: GroupQuery = {
    db: input.db,
    windowDays: input.windowDays ?? 90,
    minCount: input.minCount ?? 2,
    limit: Math.max(0, Math.floor(input.limit ?? DEFAULT_RECURRING_BUGS_LIMIT)),
  };
  let group: RecurringBugGroup | null = null;
  if (pkg != null) group = queryPackageBugs(q, pkg);
  else if (filePath != null) group = queryFilePathBugs(q, filePath);
  else if (causedBy != null) group = queryCausedByBugs(q, causedBy, input.exclude_trust);
  return group ? [group] : [];
}
