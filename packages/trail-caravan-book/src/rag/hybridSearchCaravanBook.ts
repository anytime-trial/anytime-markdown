import type { CaravanDbConnection } from '../db/connection/types';
import { tableExists } from '../db/tableExists';
import type { OllamaClient } from '@anytime-markdown/agent-core';
import {
  fetchGraphContext,
  vectorTopK,
  type SearchInput,
  type SearchResult,
  type SearchEntity,
} from '../retrieve/searchCaravanBook';
import { isLowInformationEntity } from '../canonical/entityQuality';
import { fetchCommunityNames } from '../retrieve/communitySummaries';
import { tokenizeForFts5 } from './tokenizeForFts5';
import { reciprocalRankFusion, type FusedItem, type RankSource } from './reciprocalRankFusion';
import { readIngestErrors, toIncompleteField, truncateDetail, type IncompleteReason } from '../retrieve/incomplete';
import { isTrustExcluded, type Trust } from '../retrieve/trust';
import { resolveEntityTrusts } from '../retrieve/trustSql';

export interface HybridSearchInput extends SearchInput {
  /** BM25 で取得する候補数。default 30 */
  readonly bm25_limit?: number;
  /** ベクトル検索で取得する候補数。default 30 */
  readonly vec_limit?: number;
  /** RRF の k パラメータ。default 60 */
  readonly rrf_k?: number;
  /** 融合後の最終件数。default 12 */
  readonly final_limit?: number;
  /** 実体ごとの文脈エピソード上限。default 3（detail=full で 5。spec §7.5） */
  readonly episodes_per_entity?: number;
}

/**
 * abstain 閾値: BM25 ヒット 0 かつ最上位 cosine がこの値未満なら
 * 「確信できる一致なし」を明示応答する（spec §7.5。RRF 順位スコアだけでは
 * 全滅ケースでも無関係な候補が確からしい顔で返り、消費者が空振りを判定できない）。
 */
// SHORTCUT: abstain 閾値を固定値 0.45 に置く. ceiling: bge-m3 の無関連ペア分布での較正を経ていない仮値. upgrade: 評価ハーネス(§7.8)の golden task で較正して確定する.
export const ABSTAIN_COSINE_THRESHOLD = 0.45;

export interface HybridSearchOptions {
  readonly db: CaravanDbConnection;
  readonly ollama: OllamaClient;
  readonly embedModel?: string;
  readonly input: HybridSearchInput;
}

interface FusedEntity extends SearchEntity {
  readonly sources: ReadonlyArray<RankSource>;
  /** 信頼区分（FR-22）: 繋がる edge のうち最も強い区分。どの edge にも繋がらなければ external */
  trust: Trust;
  /** アームごとの生スコア（RRF は順位の逆数のみで確からしさを持たないため併記する。spec §7.5） */
  raw_scores?: { bm25_rank?: number; cosine?: number };
}

export interface HybridSearchResult extends SearchResult {
  readonly entities: FusedEntity[];
  /** 1 件以上返せたか。false のとき entities は空 */
  matched: boolean;
  /** 両アームとも確信できる一致が無く abstain した（spec §7.5） */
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
 * ベクトルアームを実行する。ollama 不通時は空配列へ縮退する（従来は検索全体が
 * 失敗し、embedding 基盤の無い環境で結果ゼロになっていた）。縮退した事実は degraded で
 * 呼び出し元へ返す（ログだけでは、意味検索で当たるはずの実体が無いことを消費者が知れない）。
 */
async function vectorArmOrDegrade(
  opts: HybridSearchOptions,
  vecLimit: number,
): Promise<{ entities: SearchEntity[]; degraded?: IncompleteReason }> {
  const { db, ollama, embedModel, input } = opts;
  try {
    const entities = await vectorTopK({
      db,
      ollama,
      embedModel,
      input: {
        query: input.query,
        entity_types: input.entity_types,
        since: input.since,
      },
      limit: vecLimit,
    });
    return { entities };
  } catch (err) {
    const stack = err instanceof Error ? (err.stack ?? String(err)) : String(err);
    // eslint-disable-next-line no-console
    console.warn(
      `[${new Date().toISOString()}] [WARN] hybridSearchCaravanBook vector arm degraded to BM25-only: ${stack}`,
    );
    return {
      entities: [],
      degraded: { kind: 'vector_arm_unavailable', detail: truncateDetail(err instanceof Error ? err.message : String(err)) },
    };
  }
}

/**
 * RRF 融合結果を entity 詳細へ解決し、低情報エンティティを除外して finalLimit 件に切る。
 * 既に vec で取れている entity は vecEntities から再利用 (score 取得済)、
 * BM25-only でヒットした id は別途 hydrate する。
 */
function buildFusedEntities(
  db: CaravanDbConnection,
  fused: ReadonlyArray<FusedItem>,
  vecEntities: ReadonlyArray<SearchEntity>,
  bm25Hits: ReadonlyArray<{ id: string; rank: number }>,
  limits: { finalLimit: number; excludeTrust: readonly Trust[] | undefined },
): FusedEntity[] {
  const { finalLimit } = limits;
  // 区分は融合後の全候補について引き、最終件数で切る前に除外する（除外のせいで件数が減らないように）
  const trustById = resolveEntityTrusts(db, fused.map((f) => f.id));
  const vecById = new Map(vecEntities.map((e) => [e.id, e]));
  const missingIds = fused.filter((f) => !vecById.has(f.id)).map((f) => f.id);
  const extraEntities = missingIds.length > 0 ? hydrateEntities(db, missingIds) : [];
  const extraById = new Map(extraEntities.map((e) => [e.id, e]));

  const bm25RankById = new Map(bm25Hits.map((h) => [h.id, h.rank]));
  const entities: FusedEntity[] = [];
  for (const f of fused) {
    if (entities.length >= finalLimit) break;
    const base = vecById.get(f.id) ?? extraById.get(f.id);
    if (!base) continue;
    // vec アームは vectorTopK 内で除外済みだが、BM25 のみで hit した id はここが唯一の関所
    if (isLowInformationEntity(base.display_name, base.summary)) continue;
    const trust = trustById.get(f.id) ?? 'external';
    if (isTrustExcluded(trust, limits.excludeTrust)) continue;
    entities.push({
      ...base,
      score: f.score,
      sources: f.sources,
      raw_scores: buildRawScores(bm25RankById.get(f.id), vecById.get(f.id)?.score),
      trust,
    });
  }

  attachCommunityNames(db, entities);
  return entities;
}

/** アームごとの生スコア。そのアームでヒットしなかった項目は省略する。 */
function buildRawScores(bm25Rank: number | undefined, cosine: number | undefined): FusedEntity['raw_scores'] {
  return {
    ...(bm25Rank !== undefined ? { bm25_rank: bm25Rank } : {}),
    ...(cosine !== undefined ? { cosine } : {}),
  };
}

/** 要約済みコミュニティの名前を文脈として同梱する（T-22。無ければフィールド省略）。 */
function attachCommunityNames(db: CaravanDbConnection, entities: FusedEntity[]): void {
  const communityNames = fetchCommunityNames(db, entities.map((e) => e.id));
  for (const entity of entities) {
    const communityName = communityNames.get(entity.id);
    if (communityName !== undefined) entity.community = { name: communityName };
  }
}

export async function hybridSearchCaravanBook(opts: HybridSearchOptions): Promise<HybridSearchResult> {
  const { db, input } = opts;
  const bm25Limit = input.bm25_limit ?? 30;
  const vecLimit = input.vec_limit ?? 30;
  const rrfK = input.rrf_k ?? 60;
  const finalLimit = input.final_limit ?? 12;

  const t0 = nowMs();
  // 1. BM25 (FTS5)
  const bm25Hits = bm25Search(db, input.query, bm25Limit, {
    entity_types: input.entity_types,
    since: input.since,
  });
  const tBm25 = nowMs();

  // 2. Vector top-K（ollama 不通時は BM25 のみへ縮退し、理由を incomplete で申告する）
  const { entities: vecEntities, degraded } = await vectorArmOrDegrade(opts, vecLimit);
  const incomplete = toIncompleteField([...(degraded ? [degraded] : []), ...readIngestErrors(db)]);
  const withIncomplete = <T extends object>(r: T): T & Pick<HybridSearchResult, 'incomplete'> =>
    incomplete ? { ...r, incomplete } : r;
  const vecHits = vecEntities.map((e, i) => ({ id: e.id, rank: i }));
  const tVec = nowMs();

  // 2.5 abstain: 字句一致ゼロかつ意味類似も閾値未満なら、確信できる一致なしを
  //     明示して返す（無関係な上位 N を確からしい顔で返すより、空振りの自己申告が
  //     消費者にとっての有効情報。spec §7.5）
  const topCosine = vecEntities.length > 0 ? vecEntities[0].score : 0;
  if (bm25Hits.length === 0 && topCosine < ABSTAIN_COSINE_THRESHOLD) {
    logPerf({
      bm25_ms: tBm25 - t0,
      vec_ms: tVec - tBm25,
      abstain: true,
      top_cosine: topCosine,
    });
    return withIncomplete({ entities: [], edges: [], episodes: [], matched: false, no_confident_match: true as const });
  }

  // 3. RRF（低情報エンティティ除外後に finalLimit へ切るため、ここでは切らない）
  const fused = reciprocalRankFusion(bm25Hits, vecHits, rrfK);
  const tRrf = nowMs();
  logPerf({
    bm25_ms: tBm25 - t0,
    vec_ms: tVec - tBm25,
    rrf_ms: tRrf - tVec,
    bm25_hits: bm25Hits.length,
    vec_hits: vecHits.length,
    fused_count: fused.length,
  });
  if (fused.length === 0) {
    return withIncomplete({ entities: [], edges: [], episodes: [], matched: false });
  }

  // 4. Hydrate + 低情報除外 + コミュニティ名の同梱
  const entities = buildFusedEntities(db, fused, vecEntities, bm25Hits, {
    finalLimit,
    excludeTrust: input.exclude_trust,
  });

  // 5. hops=1 のときは fused エンティティの周辺文脈を直接取得する
  //    （従来は searchCaravanBook を再実行してベクトル検索を二重に走らせ、
  //    さらに edges を subject 側だけでフィルタして object 側の接続を落としていた）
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
