import type { CaravanDbConnection } from '../db/connection/types';

/**
 * 応答が不完全である理由（mcp-trail 要件 FR-23）。
 *
 * 取得結果を判定の材料にするエージェントは、空や少ない結果を「該当なし」と読む。
 * 縮退して返すときは、何が欠けたかをこの型で申告する。SQL 例外のように結果そのものが
 * 信用できない失敗は、ここへ載せずに例外として投げる（空結果に畳まない）。
 */
export type IncompleteReason =
  /** ベクトル検索のアームが使えず、語彙一致（BM25）だけで検索した */
  | { readonly kind: 'vector_arm_unavailable'; readonly detail: string }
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
    };

/** detail の上限。DB の error_detail や例外文は長いことがあり、token_budget 付き応答を押し広げるため切る */
export const INCOMPLETE_DETAIL_MAX_CHARS = 200;

export function truncateDetail(text: string): string {
  return text.length > INCOMPLETE_DETAIL_MAX_CHARS ? `${text.slice(0, INCOMPLETE_DETAIL_MAX_CHARS)}…` : text;
}

function tableExists(db: CaravanDbConnection, name: string): boolean {
  const r = db.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return (r[0]?.values.length ?? 0) > 0;
}

/**
 * error / quarantine で止まっている取込スコープを返す。
 * caravan_pipeline_state が無い DB（取込を一度も走らせていない）は、止まっている取込も無いため空を返す。
 */
export function readIngestErrors(db: CaravanDbConnection): IncompleteReason[] {
  if (!tableExists(db, 'caravan_pipeline_state')) return [];
  const rows = db.exec(
    `SELECT scope, status, last_processed_at, error_detail
       FROM caravan_pipeline_state
      WHERE status IN ('error', 'quarantine')
      ORDER BY scope`,
  );
  return (rows[0]?.values ?? []).map((r) => ({
    kind: 'ingest_error' as const,
    scope: r[0] as string,
    status: r[1] as 'error' | 'quarantine',
    last_processed_at: r[2] as string,
    detail: truncateDetail(r[3] as string),
  }));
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
