import type { CaravanDbConnection } from '../db/connection/types';
import { tableExists } from '../db/tableExists';
import {
  fetchGraphContext,
  type SearchInput,
  type SearchResult,
  type SearchEntity,
} from '../retrieve/searchCaravanBook';
import { isLowInformationEntity } from '../canonical/entityQuality';
import { fetchCommunityNames } from '../retrieve/communitySummaries';
import { tokenizeForFts5 } from './tokenizeForFts5';
import { readIngestErrors, toIncompleteField, type IncompleteReason } from '../retrieve/incomplete';
import { isTrustExcluded, type Trust } from '../retrieve/trust';
import { resolveEntityTrusts } from '../retrieve/trustSql';

export interface HybridSearchInput extends SearchInput {
  /** BM25 で取得する候補数。default 30 */
  readonly bm25_limit?: number;
  /** 低情報・信頼区分の除外後に返す最終件数。default 12 */
  readonly final_limit?: number;
  /** 実体ごとの文脈エピソード上限。default 3（detail=full で 5。spec §7.5） */
  readonly episodes_per_entity?: number;
}

export interface HybridSearchOptions {
  readonly db: CaravanDbConnection;
  readonly input: HybridSearchInput;
}

interface MatchedEntity extends SearchEntity {
  /** 信頼区分（FR-22）: 繋がる edge のうち最も強い区分。どの edge にも繋がらなければ external */
  trust: Trust;
  /** BM25 の順位（0 始まり）。score は順位の逆数で確からしさを持たないため併記する（spec §7.5） */
  raw_scores: { bm25_rank: number };
}

export interface HybridSearchResult extends SearchResult {
  readonly entities: MatchedEntity[];
  /** 1 件以上返せたか。false のとき entities は空 */
  matched: boolean;
  /** 字句一致が 1 件も無い（spec §7.5） */
  no_confident_match?: true;
  /** 縮退して返した理由（FR-23）。完全な応答では省く */
  incomplete?: IncompleteReason[];
}

function bm25Search(
  db: CaravanDbConnection,
  rawQuery: string,
  bm25Limit: number,
  filters: Pick<SearchInput, 'entity_types' | 'since'>,
): { id: string; rank: number }[] {
  if (!tableExists(db, 'caravan_entities_fts')) return [];
  const ftsQuery = tokenizeForFts5(rawQuery);
  if (!ftsQuery) return [];

  const params: (string | number)[] = [ftsQuery];
  const conds: string[] = ['caravan_entities_fts MATCH ?', 'e.valid_until IS NULL'];

  if (filters.entity_types && filters.entity_types.length > 0) {
    const placeholders = filters.entity_types.map(() => '?').join(', ');
    conds.push(`e.type IN (${placeholders})`);
    params.push(...filters.entity_types);
  }
  if (filters.since) {
    conds.push('e.last_updated_at >= ?');
    params.push(filters.since);
  }
  params.push(bm25Limit);

  const rows = db.exec(
    `SELECT e.id
       FROM caravan_entities_fts f
       JOIN caravan_entities e ON e.rowid = f.rowid
      WHERE ${conds.join(' AND ')}
      ORDER BY bm25(caravan_entities_fts) ASC
      LIMIT ?`,
    params,
  );
  return (rows[0]?.values ?? []).map((r, i) => ({ id: r[0] as string, rank: i }));
}

function nowMs(): number {
  return Date.now();
}

function logPerf(ctx: Record<string, unknown>): void {
  if (process.env.MEMORY_CHAT_PERF_LOG === '0') return;
  const ts = new Date().toISOString();
  // eslint-disable-next-line no-console
  console.log(`[${ts}] [INFO] hybridSearchCaravanBook ${JSON.stringify(ctx)}`);
}

/**
 * BM25 のヒットを entity 詳細へ解決し、低情報エンティティと除外区分を落として finalLimit 件に切る。
 */
function buildMatchedEntities(
  db: CaravanDbConnection,
  hits: ReadonlyArray<{ id: string; rank: number }>,
  limits: { finalLimit: number; excludeTrust: readonly Trust[] | undefined },
): MatchedEntity[] {
  const ids = hits.map((h) => h.id);
  // 区分は全候補について引き、最終件数で切る前に除外する（除外のせいで件数が減らないように）
  const trustById = resolveEntityTrusts(db, ids);
  const entityById = new Map(hydrateEntities(db, ids).map((e) => [e.id, e]));

  const entities: MatchedEntity[] = [];
  for (const { id, rank } of hits) {
    if (entities.length >= limits.finalLimit) break;
    const base = entityById.get(id);
    if (!base) continue;
    if (isLowInformationEntity(base.display_name, base.summary)) continue;
    const trust = trustById.get(id) ?? 'external';
    if (isTrustExcluded(trust, limits.excludeTrust)) continue;
    entities.push({ ...base, score: 1 / (rank + 1), raw_scores: { bm25_rank: rank }, trust });
  }

  attachCommunityNames(db, entities);
  return entities;
}

/** 要約済みコミュニティの名前を文脈として同梱する（T-22。無ければフィールド省略）。 */
function attachCommunityNames(db: CaravanDbConnection, entities: MatchedEntity[]): void {
  const communityNames = fetchCommunityNames(db, entities.map((e) => e.id));
  for (const entity of entities) {
    const communityName = communityNames.get(entity.id);
    if (communityName !== undefined) entity.community = { name: communityName };
  }
}

/** caravan-book をキーワード（FTS5 / BM25）で検索し、周辺文脈を付けて返す。 */
export function hybridSearchCaravanBook(opts: HybridSearchOptions): HybridSearchResult {
  const { db, input } = opts;
  const bm25Limit = input.bm25_limit ?? 30;
  const finalLimit = input.final_limit ?? 12;

  const startMs = nowMs();
  const hits = bm25Search(db, input.query, bm25Limit, {
    entity_types: input.entity_types,
    since: input.since,
  });
  logPerf({ bm25_ms: nowMs() - startMs, bm25_hits: hits.length });

  const incomplete = toIncompleteField(readIngestErrors(db));
  const withIncomplete = <T extends object>(r: T): T & Pick<HybridSearchResult, 'incomplete'> =>
    incomplete ? { ...r, incomplete } : r;

  // 字句一致ゼロは空振りとして明示する（消費者が「無い」と判定できるように。spec §7.5）
  if (hits.length === 0) {
    return withIncomplete({ entities: [], edges: [], episodes: [], matched: false, no_confident_match: true as const });
  }

  const entities = buildMatchedEntities(db, hits, { finalLimit, excludeTrust: input.exclude_trust });
  if ((input.hops ?? 1) === 0 || entities.length === 0) {
    return withIncomplete({ entities, edges: [], episodes: [], matched: entities.length > 0 });
  }

  const { edges, episodes } = fetchGraphContext(db, entities.map((e) => e.id), {
    maxEpisodesPerEntity: input.episodes_per_entity,
    excludeTrust: input.exclude_trust,
  });
  return withIncomplete({ entities, edges, episodes, matched: true });
}

function hydrateEntities(db: CaravanDbConnection, ids: string[]): SearchEntity[] {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const rows = db.exec(
    `SELECT id, type, display_name, summary FROM caravan_entities
       WHERE id IN (${placeholders}) AND valid_until IS NULL`,
    ids,
  );
  return (rows[0]?.values ?? []).map((row) => ({
    id: row[0] as string,
    type: row[1] as string,
    display_name: row[2] as string,
    summary: row[3] as string,
    score: 0,
  }));
}
