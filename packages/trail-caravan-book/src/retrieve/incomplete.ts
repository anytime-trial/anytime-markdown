import type { CaravanDbConnection } from '../db/connection/types';
import { tableExists } from '../db/tableExists';
import { RETIRED_PIPELINE_SCOPES } from '../service/pipelineScopes';

/**
 * 応答が不完全である理由（mcp-trail 要件 FR-23）。
 *
 * 取得結果を判定の材料にするエージェントは、空や少ない結果を「該当なし」と読む。
 * 縮退して返すときは、何が欠けたかをこの型で申告する。SQL 例外のように結果そのものが
 * 信用できない失敗は、ここへ載せずに例外として投げる（空結果に畳まない）。
 */
export type IncompleteReason =
  /** activity.db が接続されておらず、それに依存するセクションを空で返した */
  | { readonly kind: 'trail_db_unavailable'; readonly sections: readonly string[]; readonly detail: string }
  /** 補助セクションの取得が失敗し、そのセクションだけを空で返した（他セクションは信用できる） */
  | { readonly kind: 'section_failed'; readonly sections: readonly string[]; readonly detail: string }
  /** 取込パイプラインが止まっており、last_processed_at より後のデータが入っていない可能性がある */
  | {
      readonly kind: 'ingest_error';
      readonly scope: string;
      readonly status: 'error' | 'quarantine';
      readonly last_processed_at: string;
      readonly detail: string;
    }
  /**
   * 上限（limit）で打ち切った。unit は数えた単位（bug_fixes・review_findings など）、total は切る前の件数。
   * total_is_lower_bound は、取得の途中にも上限があり total が実際の件数の下限でしかないことを示す
   */
  | {
      readonly kind: 'truncated_by_limit';
      readonly unit: string;
      readonly returned: number;
      readonly total: number;
      readonly total_is_lower_bound?: true;
    };

/** detail の上限。DB の error_detail や例外文は長いことがあり、token_budget 付き応答を押し広げるため切る */
export const INCOMPLETE_DETAIL_MAX_CHARS = 200;

export function truncateDetail(text: string): string {
  return text.length > INCOMPLETE_DETAIL_MAX_CHARS ? `${text.slice(0, INCOMPLETE_DETAIL_MAX_CHARS)}…` : text;
}

/** caravan_pipeline_state の 1 行。読み手の DB ドライバ（sql.js 互換 / better-sqlite3）に依らず同じ形で扱う */
export interface PipelineStateRow {
  readonly scope: string;
  readonly status: string;
  readonly last_processed_at: string;
  readonly error_detail: string;
}

/** 元データの時点（FR-04）。asOfSource はその時点を持つ取込スコープ */
export interface IngestAsOf {
  readonly asOf: string;
  readonly asOfSource: string;
}

function isStoppedStatus(status: string): status is 'error' | 'quarantine' {
  return status === 'error' || status === 'quarantine';
}

/**
 * error / quarantine で止まっている取込を理由にする。scopes を渡せばそのスコープだけに絞る
 * （ツールが依存しないスコープの停止は、そのツールの応答を不完全にしない）。
 */
export function ingestErrorsFromRows(
  rows: readonly PipelineStateRow[],
  scopes?: readonly string[],
): IncompleteReason[] {
  return rows.flatMap((r): IncompleteReason[] => {
    if (RETIRED_PIPELINE_SCOPES.includes(r.scope)) return [];
    if (!isStoppedStatus(r.status) || (scopes !== undefined && !scopes.includes(r.scope))) return [];
    return [{
      kind: 'ingest_error',
      scope: r.scope,
      status: r.status,
      last_processed_at: r.last_processed_at,
      detail: truncateDetail(r.error_detail),
    }];
  });
}

/**
 * 依存スコープのうち最も古い最終取込日時を返す。新しいスコープの時点を返すと、
 * 古いデータを新しいものとして読ませてしまうため最古を採る。
 * 一度も処理していない（last_processed_at が空の）スコープは、使われていないスコープと区別できないため比較から外す。
 */
export function oldestIngest(rows: readonly PipelineStateRow[], scopes: readonly string[]): IngestAsOf | null {
  let oldest: { ms: number; row: PipelineStateRow } | null = null;
  for (const row of rows) {
    if (!scopes.includes(row.scope) || row.last_processed_at === '') continue;
    const ms = Date.parse(row.last_processed_at);
    if (Number.isNaN(ms)) continue;
    if (oldest === null || ms < oldest.ms) oldest = { ms, row };
  }
  return oldest === null ? null : { asOf: oldest.row.last_processed_at, asOfSource: oldest.row.scope };
}

/** caravan_pipeline_state の全行。テーブルが無い DB（取込を一度も走らせていない）は空を返す */
export function readPipelineState(db: CaravanDbConnection): PipelineStateRow[] {
  if (!tableExists(db, 'caravan_pipeline_state')) return [];
  const rows = db.exec(
    `SELECT scope, status, COALESCE(last_processed_at, ''), COALESCE(error_detail, '')
       FROM caravan_pipeline_state
      ORDER BY scope`,
  );
  return (rows[0]?.values ?? []).map((r) => ({
    scope: String(r[0]),
    status: String(r[1]),
    last_processed_at: String(r[2]),
    error_detail: String(r[3]),
  }));
}

/** error / quarantine で止まっている取込スコープを返す */
export function readIngestErrors(db: CaravanDbConnection): IncompleteReason[] {
  return ingestErrorsFromRows(readPipelineState(db));
}

/** 理由が 1 件も無ければ undefined（応答からフィールドごと省く。NFR-02 の応答量を増やさない） */
export function toIncompleteField(reasons: readonly IncompleteReason[]): IncompleteReason[] | undefined {
  return reasons.length > 0 ? [...reasons] : undefined;
}

/** activity.db（スキーマ名 trail）が ATTACH 済みか */
export function isTrailDbAttached(db: CaravanDbConnection): boolean {
  const rows = db.exec('PRAGMA database_list');
  return (rows[0]?.values ?? []).some((r) => r[1] === 'trail');
}

/** 上限で打ち切っていれば truncated_by_limit の理由を 1 件返す（FR-21・FR-23）。切っていなければ空 */
export function truncationReasons(
  unit: string,
  returned: number,
  total: number,
  opts: { readonly totalIsLowerBound?: boolean } = {},
): IncompleteReason[] {
  // total が下限なら、total <= returned でも数えていない候補が残っている
  if (opts.totalIsLowerBound === true) {
    return [{ kind: 'truncated_by_limit', unit, returned, total, total_is_lower_bound: true }];
  }
  return total > returned ? [{ kind: 'truncated_by_limit', unit, returned, total }] : [];
}
