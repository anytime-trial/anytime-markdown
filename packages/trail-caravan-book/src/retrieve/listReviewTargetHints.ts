import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { capSources, sourceRef, type CappedSources, type SourceRef } from './sourceRef';
import type { Page } from './page';
import { truncateDetail, type IncompleteReason } from './incomplete';
import { isTrustExcluded, type Trust } from './trust';

export type ReviewTargetHint = {
  target_ref: string;
  priority: 'high' | 'medium' | 'low';
  reason: string;
  /**
   * 信頼区分（FR-22）。候補の根拠（ドリフト検出・修正コミット・コード解析）はどれも機械が書いた記録なので primary。
   * ドリフトの元になった指摘の区分は問わない（候補に挙げる理由は「未解決のまま残っている」という事実のほう）
   */
  trust: Trust;
} & CappedSources;

/** 候補を組み立てる途中の形。出典は同じ理由で挙がった行から集め、最後に上限で切る（FR-20） */
type HintDraft = Omit<ReviewTargetHint, 'sources' | 'sources_omitted' | 'trust'> & { refs: SourceRef[] };

/** コードの記録の出典。コミットが分かればコミット、分からなければ記録そのもの */
function codeFactSource(commitSha: unknown, factId: unknown): SourceRef {
  return typeof commitSha === 'string' && commitSha !== ''
    ? sourceRef('commit', commitSha)
    : sourceRef('code_fact', String(factId));
}

type Priority = ReviewTargetHint['priority'];

const PRIORITY_ORDER: readonly Priority[] = ['high', 'medium', 'low'];

// 優先度ごとの枠の比率。high 候補（未対処レビュー指摘 + 直近 30 日の regression fix）は
// 実 DB で数百件に達するため、素直に上から詰めると medium / low が一度も返らない。
// 呼び出し側からは「該当なし」と区別が付かないので、優先度ごとに枠を割り当てる。
/** 1 経路（直近の変更・未レビュー）から読む候補ファイルの上限。全ファイルを走査しないための頭打ち */
const ROUTE_CAP = 50;

const QUOTA_RATIO: Record<Priority, number> = { high: 0.5, medium: 0.35, low: 0.15 };

// 時刻比較は strftime('%Y-%m-%dT%H:%M:%SZ', ...) で ISO 8601 の閾値を作る（列は T/Z 付きで
// 格納されるため datetime() の 'YYYY-MM-DD HH:MM:SS' とは比較できない）。閾値にミリ秒が
// 付かないため、境界の 1 秒内にあるミリ秒付きの行は文字列比較で「小さい」と判定され得る
// （'.' < 'Z'）。日単位の窓では影響が無いため、既知の不精度として許容する。
export interface ListReviewTargetHintsInput {
  db: CaravanDbConnection;
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  logger: CaravanLogger;
}

/**
 * 候補の一覧と、上限で切る前の候補数。incomplete は読めなかった経路（section_failed）。
 * 読めた経路だけで数えるので、incomplete があるとき total も下限でしかない
 */
export type ReviewTargetHintsPage = Page<ReviewTargetHint> & {
  readonly total_is_lower_bound?: true;
  readonly incomplete?: IncompleteReason[];
};

export function listReviewTargetHints(input: ListReviewTargetHintsInput): ReviewTargetHint[] {
  return listReviewTargetHintsPage(input).items;
}

/**
 * listReviewTargetHints に、上限で切る前の候補数（total）を添える（FR-21）。
 * 各経路のクエリ自体も 50 件で頭打ちにしているため、total は候補の下限になり得る
 */
export function listReviewTargetHintsPage(
  input: ListReviewTargetHintsInput,
): ReviewTargetHintsPage {
  const { db, limit: requestedLimit = 20, logger } = input;
  // 非整数・負値は枠計算（Math.floor(limit * ratio)）と slice を壊す。負値は枠が負に
  // なって配分が破綻し、変更前は slice(0, -n) が「末尾 n 件を落とした全件」を返していた。
  const limit = Math.max(0, Math.floor(requestedLimit));
  if (isTrustExcluded('primary', input.exclude_trust)) return { items: [], total: 0 };
  const buckets: Record<Priority, HintDraft[]> = { high: [], medium: [], low: [] };
  const seen = new Map<string, HintDraft>();

  // 同じファイルが先に別の理由で挙がっていれば、後の理由の出典は足さない（理由と出典を対応させる）
  function add(ref: string, priority: Priority, reason: string, source: SourceRef) {
    const existing = seen.get(ref);
    if (existing === undefined) {
      const draft: HintDraft = { target_ref: ref, priority, reason, refs: [source] };
      seen.set(ref, draft);
      buckets[priority].push(draft);
    } else if (existing.reason === reason) {
      existing.refs.push(source);
    }
  }

  // 読めなかった経路。他の経路の候補は信用できるので、全体は投げずに section_failed で申告する（FR-23）。
  // 黙って落とすと、その経路の候補が「無い」と読まれる
  const failed: { section: string; error: string }[] = [];
  function recordFailure(section: string, err: unknown): void {
    logger.error(`[listReviewTargetHints] ${section} query failed: ${String(err)}, Stack: ${err instanceof Error ? err.stack : ''}`);
    failed.push({ section, error: String(err) });
  }

  // 経路ごとの上限で頭打ちになったか。頭打ちなら total は候補の下限でしかない（FR-23）
  let routeCapped = false;

  /**
   * 各行は [ファイル, 出典を作る値...]。toSource が行から出典を作る。
   * routeCap を渡した経路は ROUTE_CAP + 1 行を読み、上限を超えたかを検出してから ROUTE_CAP 行だけ使う
   */
  function addRows(
    sql: string,
    priority: Priority,
    reason: string,
    section: string,
    toSource: (row: readonly unknown[]) => SourceRef,
    routeCap?: number,
  ): void {
    try {
      const rows = db.exec(sql);
      const values = rows[0]?.values ?? [];
      if (routeCap !== undefined && values.length > routeCap) routeCapped = true;
      for (const row of routeCap === undefined ? values : values.slice(0, routeCap)) {
        const ref = row[0] as string;
        if (ref) add(ref, priority, reason, toSource(row));
      }
    } catch (err) {
      recordFailure(section, err);
    }
  }

  // High: files from unresolved review_unfixed / recurring_review_finding drift events
  try {
    const driftRows = db.exec(
      `SELECT id, detail_json FROM caravan_drift_events
       WHERE drift_type IN ('review_unfixed', 'recurring_review_finding')
         AND resolved_at IS NULL
       ORDER BY detected_at DESC, id`,
    );
    for (const row of driftRows[0]?.values ?? []) {
      try {
        const detail = JSON.parse(row[1] as string);
        const ref: string | undefined = detail.target_file_path ?? detail.grouping_value;
        if (ref) add(ref, 'high', 'unresolved review finding drift', sourceRef('drift', row[0] as string));
      } catch (err) {
        logger.error(`[listReviewTargetHints] malformed detail_json drift=${String(row[0])}: ${String(err)}`);
      }
    }
  } catch (err) {
    recordFailure('review_drift', err);
  }

  // High: files with regression fixes in the last 30 days
  // category を絞らないと通常の fix コミットまで high に入り、仕様（trail-caravan-book.ja.md §6.5.2
  // 「直近 30 日に regression fix が発生した file」）から外れて high が数百件に膨らむ。
  addRows(
    `SELECT DISTINCT je.value, bf.commit_sha
     FROM caravan_bug_fixes bf, json_each(bf.affected_file_paths_json) je
     WHERE bf.category = 'regression'
       AND bf.committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-30 days')
     ORDER BY bf.committed_at DESC`,
    'high',
    'regression fix in last 30 days',
    'regression_fixes',
    (row) => sourceRef('commit', row[1] as string),
  );

  // Medium: spec/code files changed in the last 7 days (caravan_code_facts)
  // ファイル単位の上限（50）を保つため GROUP BY で 1 ファイル 1 行にし、出典は代表 1 件にする
  addRows(
    `SELECT file_path, MAX(commit_sha), MIN(id) FROM caravan_code_facts
     WHERE recorded_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')
     GROUP BY file_path
     LIMIT ${ROUTE_CAP + 1}`,
    'medium',
    'code changed in last 7 days',
    'recent_code_changes',
    (row) => codeFactSource(row[1], row[2]),
    ROUTE_CAP,
  );

  // Low: files without a review in the last 90 days
  addRows(
    `SELECT je.value, MAX(cf.commit_sha), MIN(cf.id)
     FROM caravan_code_facts cf, json_each('["' || REPLACE(cf.file_path, ',', '","') || '"]') je
     WHERE cf.file_path NOT IN (
       SELECT DISTINCT rf.target_file_path FROM caravan_review_findings rf
       WHERE rf.recorded_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-90 days')
         AND rf.target_file_path IS NOT NULL
     )
     GROUP BY je.value
     LIMIT ${ROUTE_CAP + 1}`,
    'low',
    'no review in last 90 days',
    'unreviewed_files',
    (row) => codeFactSource(row[1], row[2]),
    ROUTE_CAP,
  );

  const items = selectWithinQuota(buckets, limit);
  // 読めなかった経路の候補数は分からないので、経路が失敗したときも total は下限
  const page: ReviewTargetHintsPage =
    routeCapped || failed.length > 0
      ? { items, total: seen.size, total_is_lower_bound: true }
      : { items, total: seen.size };
  if (failed.length === 0) return page;
  return {
    ...page,
    incomplete: [
      {
        kind: 'section_failed',
        sections: failed.map((f) => f.section),
        detail: truncateDetail(failed.map((f) => `${f.section}: ${f.error}`).join('; ')),
      },
    ],
  };
}

/**
 * 優先度ごとの枠で詰め、余った枠を優先度順に再配分する。
 * 候補が枠に満たない優先度があっても総数は `limit` を下回らない（候補総数が足りない場合を除く）。
 */
function selectWithinQuota(
  buckets: Record<Priority, HintDraft[]>,
  limit: number,
): ReviewTargetHint[] {
  const taken: Record<Priority, number> = { high: 0, medium: 0, low: 0 };
  let total = 0;

  for (const priority of PRIORITY_ORDER) {
    const quota = Math.floor(limit * QUOTA_RATIO[priority]);
    const n = Math.min(quota, buckets[priority].length, limit - total);
    taken[priority] = n;
    total += n;
  }

  for (const priority of PRIORITY_ORDER) {
    if (total >= limit) break;
    const extra = Math.min(buckets[priority].length - taken[priority], limit - total);
    taken[priority] += extra;
    total += extra;
  }

  return PRIORITY_ORDER.flatMap((priority) =>
    buckets[priority].slice(0, taken[priority]).map(({ refs, ...hint }) => ({ ...hint, trust: 'primary' as const, ...capSources(refs) })),
  );
}
