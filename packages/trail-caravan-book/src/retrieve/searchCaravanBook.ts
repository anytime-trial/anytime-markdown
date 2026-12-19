import type { CaravanDbConnection } from '../db/connection/types';
import { isTrustExcluded, type Trust } from './trust';
import { edgeTrustSql, toTrust, trustExclusionSql } from './trustSql';

export interface SearchInput {
  query: string;
  entity_types?: string[];
  /**
   * 除外する信頼区分（FR-22）。省略時は何も除外しない。
   * 以前の source_type 引数は宣言だけで検索に効いておらず、出自での絞り込みはこちらに置き換えた
   */
  exclude_trust?: readonly Trust[];
  since?: string;    // ISO 8601, filter by last_updated_at
  limit?: number;    // default 20
  hops?: number;     // 0 or 1, default 1
}

export interface SearchEntity {
  id: string;
  type: string;
  display_name: string;
  summary: string;
  score: number;
  /** 所属コミュニティ（要約が付与済みの場合のみ同梱・T-22） */
  community?: { name: string };
  /** 信頼区分（FR-22）。検索（hybridSearchCaravanBook）が繋がる edge から決めて付ける */
  trust?: Trust;
}

export interface SearchEdge {
  id: string;
  subject_id: string;
  subject_name: string | null;
  predicate: string;
  object_id: string | null;
  object_name: string | null;
  object_literal: string | null;
  source_type: string;
  valid_from: string;
  source_ref: string;
  confidence_label: string;
  /** 信頼区分（FR-22） */
  trust: Trust;
}

export interface SearchEpisode {
  id: string;
  session_id: string;
  valid_from: string;
  raw_excerpt: string;
  /** 信頼区分（FR-22）: 会話はエージェントの応答を含むので agent */
  trust: Trust;
}

export interface SearchResult {
  entities: SearchEntity[];
  edges: SearchEdge[];
  episodes: SearchEpisode[];
}

/** hops=1 で返すエッジの上限。トップエンティティ同士の辺を優先して残す */
const MAX_EDGES = 100;

/**
 * トップエンティティ集合の周辺文脈（エッジ・エピソード）を取得する。
 *
 * - エッジはトップエンティティが subject / object どちら側でも対象にする
 *   （旧実装は subject 側のみで、ハブへ張られた辺が欠落していた）
 * - 両端の display_name を同梱する（hex ID だけの応答は後段で名前解決
 *   できず利用不能だった）
 * - 上限 MAX_EDGES 件。トップ同士を結ぶ辺 → 新しい辺の順で残す
 */
export function fetchGraphContext(
  db: CaravanDbConnection,
  topIds: string[],
  opts?: { maxEpisodesPerEntity?: number; excludeTrust?: readonly Trust[] },
): { edges: SearchEdge[]; episodes: SearchEpisode[] } {
  if (topIds.length === 0) {
    return { edges: [], episodes: [] };
  }
  const maxEpisodesPerEntity = opts?.maxEpisodesPerEntity ?? 3;

  const ph = topIds.map(() => '?').join(', ');
  // 除外は上限（MAX_EDGES）より前に掛ける。後から間引くと、返せる辺があっても件数が減る
  const trustExpr = edgeTrustSql('ed');
  const exclusion = trustExclusionSql(trustExpr, opts?.excludeTrust);
  const edgeRows = db.exec(
    `SELECT ed.id, ed.subject_entity_id, sub.display_name AS subject_display_name, ed.predicate,
            ed.object_entity_id, obj.display_name AS object_display_name, ed.object_literal,
            ed.source_type, ed.valid_from, ed.source_ref, ed.confidence_label,
            (ed.subject_entity_id IN (${ph}) AND ed.object_entity_id IN (${ph})) AS both_top,
            ${trustExpr}
       FROM caravan_edges ed
       LEFT JOIN caravan_entities sub ON sub.id = ed.subject_entity_id
       LEFT JOIN caravan_entities obj ON obj.id = ed.object_entity_id
      WHERE (ed.subject_entity_id IN (${ph}) OR ed.object_entity_id IN (${ph})) AND ed.valid_to IS NULL${exclusion.sql}
      ORDER BY both_top DESC, ed.valid_from DESC
      LIMIT ${MAX_EDGES}`,
    [...topIds, ...topIds, ...topIds, ...topIds, ...exclusion.params],
  );

  const edges: SearchEdge[] = (edgeRows[0]?.values ?? []).map((row) => ({
    id: row[0] as string,
    subject_id: row[1] as string,
    subject_name: row[2] as string | null,
    predicate: row[3] as string,
    object_id: row[4] as string | null,
    object_name: row[5] as string | null,
    object_literal: row[6] as string | null,
    source_type: row[7] as string,
    valid_from: row[8] as string,
    source_ref: row[9] as string,
    confidence_label: row[10] as string,
    trust: toTrust(row[12]),
  }));

  if (isTrustExcluded('agent', opts?.excludeTrust)) {
    return { edges, episodes: [] };
  }

  // Episodes (cap per entity)。task-notification ダンプと短小エピソードは
  // 文脈として情報を持たないため選択から除外する（spec §7.5。「ok」「マージして」等が
  // 新着順で先頭を占めていた実測への対処）
  const epRows = db.exec(
    `SELECT ee.entity_id, me.id, me.session_id, me.valid_from, me.raw_excerpt
     FROM caravan_episode_entities ee
     JOIN caravan_episodes me ON me.id = ee.episode_id
     WHERE ee.entity_id IN (${ph})
       AND me.raw_excerpt NOT LIKE '<task-notification>%'
       AND length(me.raw_excerpt) >= 20
     ORDER BY me.valid_from DESC`,
    topIds,
  );

  const entityEpCount = new Map<string, number>();
  const seenEpisodeIds = new Set<string>();
  const episodes: SearchEpisode[] = [];

  for (const row of epRows[0]?.values ?? []) {
    const entityId = row[0] as string;
    const episodeId = row[1] as string;

    const count = entityEpCount.get(entityId) ?? 0;
    if (count >= maxEpisodesPerEntity) {
      continue;
    }

    // deduplicate episodes across entities
    if (seenEpisodeIds.has(episodeId)) {
      entityEpCount.set(entityId, count + 1);
      continue;
    }

    seenEpisodeIds.add(episodeId);
    entityEpCount.set(entityId, count + 1);

    episodes.push({
      id: episodeId,
      session_id: row[2] as string,
      valid_from: row[3] as string,
      raw_excerpt: row[4] as string,
      trust: 'agent',
    });
  }

  return { edges, episodes };
}
