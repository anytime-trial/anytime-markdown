import type { IncompleteReason } from '@anytime-markdown/trail-caravan-book/query';

/**
 * 応答の共通メタ（mcp-trail 要件 FR-04・FR-23、提案 K2）。対象は R2（取得）・R3（構造）の 19 本。
 *
 * 形の決定（2026-11-29、doctrine judgment 132）: 既存キーを `data` で包まず、末尾に `meta` を足す。
 * 包む案はすべての応答を 1 階層深くし、スキル文書が書く `gate.verdict` などの読み方を陳腐化させるため採らない。
 */

/** asOf の取り元。R2 は取込スコープ（caravan_pipeline_state）、R3 はこの 3 種類のどれか */
export type AsOfSourceKind = 'ingest' | 'code_graph' | 'session_commits' | 'caravan_layout';

export type MetaIncompleteReason =
  | IncompleteReason
  /** 元データの時点が読めなかった（DB 不在・未解析・取込記録なし）。時点を推測で埋めない */
  | { readonly kind: 'as_of_unavailable'; readonly source: AsOfSourceKind; readonly detail: string };

export interface ResponseMeta {
  /** 元データの時点（UTC の ISO 8601）。読めなければ null で、理由は incomplete に載る */
  readonly asOf: string | null;
  /** asOf を取った元。R2 は取込スコープ名、R3 は AsOfSourceKind */
  readonly asOfSource: string;
  /** 応答が完全でない理由。完全な応答では省く（NFR-02 の応答量を増やさない） */
  readonly incomplete?: readonly MetaIncompleteReason[];
}

export type MetaSource =
  | { readonly kind: 'ingest'; readonly scopes: readonly string[] }
  | { readonly kind: 'code_graph' }
  | { readonly kind: 'session_commits' }
  | { readonly kind: 'caravan_layout' };

const REVIEW_SCOPES = ['review_incremental', 'review_session_incremental'] as const;
const BUG_SCOPES = ['bug_history_incremental'] as const;
const CONVERSATION_SCOPES = ['conversation_incremental'] as const;

const ingest = (...scopes: readonly string[]): MetaSource => ({ kind: 'ingest', scopes });
const CODE_GRAPH: MetaSource = { kind: 'code_graph' };

/**
 * ツールごとの時点の取り元。R2 はそのツールが読むエンティティを入れる取込スコープを並べる。
 * backfill・再試行・FTS 再構築のスコープは、増分取込の後追いで時点の意味を持たないため入れない。
 */
export const META_SOURCES = {
  // R2 取得
  search_caravan_book: ingest(
    ...CONVERSATION_SCOPES, 'code_incremental', ...BUG_SCOPES, ...REVIEW_SCOPES, 'spec_incremental',
  ),
  get_plan_context: ingest(...REVIEW_SCOPES, ...BUG_SCOPES, ...CONVERSATION_SCOPES, 'spec_incremental'),
  get_bug_history: ingest(...BUG_SCOPES),
  list_recurring_bugs: ingest(...BUG_SCOPES),
  get_bug_causality: ingest(...BUG_SCOPES, ...REVIEW_SCOPES, ...CONVERSATION_SCOPES),
  get_review_history: ingest(...REVIEW_SCOPES),
  list_unaddressed_review_findings: ingest(...REVIEW_SCOPES),
  list_review_target_hints: ingest(...REVIEW_SCOPES, ...BUG_SCOPES, 'code_incremental'),
  // R3 構造
  get_code_dependencies: CODE_GRAPH,
  get_important_files: CODE_GRAPH,
  query_code_graph: CODE_GRAPH,
  find_code_path: CODE_GRAPH,
  get_c4_model: CODE_GRAPH,
  list_elements: CODE_GRAPH,
  list_groups: CODE_GRAPH,
  list_communities: CODE_GRAPH,
  list_community_nodes: CODE_GRAPH,
  /** 共変更は解析結果でなく、コミット履歴（activity_session_commits）から呼び出し時に計算される */
  get_cochange_partners: { kind: 'session_commits' },
  list_caravan_communities: { kind: 'caravan_layout' },
} as const satisfies Record<string, MetaSource>;

export type MetaToolName = keyof typeof META_SOURCES;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIncompleteList(value: unknown): value is MetaIncompleteReason[] {
  return Array.isArray(value) && value.every((v) => isRecord(v) && typeof v['kind'] === 'string');
}

/** 同じ取込スコープの ingest_error は 1 件にする（R2 の整形関数と meta の両方が申告し得るため） */
function mergeIncomplete(
  fromResult: readonly MetaIncompleteReason[],
  fromMeta: readonly MetaIncompleteReason[],
): MetaIncompleteReason[] {
  const stoppedScopes = new Set<string>();
  const merged: MetaIncompleteReason[] = [];
  for (const reason of [...fromResult, ...fromMeta]) {
    if (reason.kind === 'ingest_error') {
      if (stoppedScopes.has(reason.scope)) continue;
      stoppedScopes.add(reason.scope);
    }
    merged.push(reason);
  }
  return merged;
}

/**
 * 応答に meta を付ける。オブジェクトは既存キーを残して末尾に meta を足し、
 * 配列は `{ items, meta }` に変える（配列にキーは足せないため）。
 * R2 の整形関数が返した `incomplete` は meta.incomplete へ寄せ、トップレベルからは消す。
 */
export function attachMeta(result: unknown, meta: ResponseMeta): Record<string, unknown> {
  if (!isRecord(result)) {
    return Array.isArray(result) ? { items: result, meta } : { value: result, meta };
  }
  const { incomplete: resultIncomplete, ...rest } = result;
  // 想定外の形の incomplete は黙って捨てず、元の位置に残す（申告を失わない）
  const movable = resultIncomplete === undefined || isIncompleteList(resultIncomplete);
  const incomplete = mergeIncomplete(
    movable && resultIncomplete !== undefined ? resultIncomplete : [],
    meta.incomplete ?? [],
  );
  const { incomplete: _dropped, ...baseMeta } = meta;
  return {
    ...(movable ? rest : result),
    meta: incomplete.length > 0 ? { ...baseMeta, incomplete } : baseMeta,
  };
}
