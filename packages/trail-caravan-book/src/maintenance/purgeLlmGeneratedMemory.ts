/**
 * ローカル LLM が過去に生成した記憶を数える／削除する保守処理。
 *
 * 会話の事実抽出・仕様書の主張抽出と要約・指摘カテゴリの推論・埋め込みは取り込みごと
 * 廃止したが、生成済みの行は DB に残る。DB を開いただけで消えるとバックアップと承認を
 * 挟めないため、マイグレーションではなく明示コマンドから呼ぶ。
 */

import type { CaravanDbConnection } from '../db/connection/types';
import { noopLogger, type CaravanLogger } from '../logger';
import { RETIRED_PIPELINE_SCOPES } from '../service/pipelineScopes';

export interface LlmGeneratedMemoryCounts {
  /** 会話エピソード（原文の抜粋を含む）。 */
  episodes: number;
  /** 会話から抽出した辺。 */
  conversationEdges: number;
  /** 仕様書から抽出した主張の辺。`c4Scope` 由来の辺は含まない。 */
  specClaimEdges: number;
  /** 上の削除でどこからも参照されなくなる実体。 */
  entities: number;
  /** 仕様書の要約（行は残し、空文字へ戻す）。 */
  specSummaries: number;
  /** LLM が決めた、または推論待ちの指摘カテゴリ（行は残し、推論分を 'other' へ戻す）。 */
  findingCategories: number;
  /** 埋め込み（実体と仕様書。行は残し、NULL へ戻す）。 */
  embeddings: number;
  /** エピソードを指すバグ修正のリンク（行は残し、NULL へ戻す）。 */
  detachedBugFixLinks: number;
  /** 廃止した取り込みの進捗行と失敗記録。 */
  pipelineRows: number;
}

/** `linkByC4Scope` は同じ source_type='spec' に接頭辞なしの id を書くため、接頭辞で区別する。 */
const SPEC_CLAIM_EDGE = `source_type = 'spec' AND source_ref LIKE 'spec\\_doc#%' ESCAPE '\\'`;
const CONVERSATION_EDGE = `source_type = 'conversation'`;
const GENERATED_EDGE = `(${CONVERSATION_EDGE} OR (${SPEC_CLAIM_EDGE}))`;
const RETIRED_SCOPE_LIST = RETIRED_PIPELINE_SCOPES.map((s) => `'${s}'`).join(', ');
const RETIRED_FAILED_ITEM = `(scope IN (${RETIRED_SCOPE_LIST}, 'conversation')
  OR (scope = 'spec' AND reason IN ('llm_error', 'llm_connection_error')))`;

/**
 * 生成物からだけ参照されている実体を一時表へ集める。
 *
 * 会話は、コード・バグ履歴・レビューの取り込みが作った実体にも紐づく。属性を持つ実体と、
 * 生成物以外の辺・外部キーから参照される実体は残す。
 */
function collectPurgeableEntities(db: CaravanDbConnection): void {
  db.execMany(`
    DROP TABLE IF EXISTS temp.llm_purge_entities;
    CREATE TEMP TABLE llm_purge_entities (id TEXT PRIMARY KEY);
    INSERT OR IGNORE INTO llm_purge_entities
      SELECT entity_id FROM caravan_episode_entities
      UNION SELECT subject_entity_id FROM caravan_edges WHERE ${GENERATED_EDGE}
      UNION SELECT object_entity_id FROM caravan_edges
             WHERE ${GENERATED_EDGE} AND object_entity_id IS NOT NULL
      UNION SELECT id FROM caravan_entities
             WHERE json_extract(attributes_json, '$.source') = 'spec_claim';
    DELETE FROM llm_purge_entities WHERE id IN (
      SELECT id FROM caravan_entities
       WHERE attributes_json <> '{}'
         AND COALESCE(json_extract(attributes_json, '$.source'), '') <> 'spec_claim'
      UNION SELECT subject_entity_id FROM caravan_edges WHERE NOT ${GENERATED_EDGE}
      UNION SELECT object_entity_id FROM caravan_edges
             WHERE NOT ${GENERATED_EDGE} AND object_entity_id IS NOT NULL
      UNION SELECT bug_entity_id FROM caravan_bug_fixes
      UNION SELECT review_entity_id FROM caravan_reviews
      UNION SELECT finding_entity_id FROM caravan_review_findings
      UNION SELECT entity_id FROM caravan_spec_doc_entities
      UNION SELECT subject_entity_id FROM caravan_drift_events
    );
  `);
}

function count(db: CaravanDbConnection, fromWhere: string): number {
  return Number(db.exec(`SELECT COUNT(*) FROM ${fromWhere}`)[0]?.values?.[0]?.[0] ?? 0);
}

/** 削除対象を数える。caravan-book の表には書き込まない（一時表だけを使う）。 */
export function countLlmGeneratedMemory(db: CaravanDbConnection): LlmGeneratedMemoryCounts {
  collectPurgeableEntities(db);
  const counts: LlmGeneratedMemoryCounts = {
    episodes: count(db, 'caravan_episodes'),
    conversationEdges: count(db, `caravan_edges WHERE ${CONVERSATION_EDGE}`),
    specClaimEdges: count(db, `caravan_edges WHERE ${SPEC_CLAIM_EDGE}`),
    entities: count(db, 'temp.llm_purge_entities'),
    specSummaries: count(db, `caravan_spec_documents WHERE summary <> ''`),
    findingCategories: count(db, `caravan_review_findings WHERE category_inferred_by <> ''`),
    embeddings:
      count(db, 'caravan_entities WHERE embedding IS NOT NULL') +
      count(db, 'caravan_spec_documents WHERE embedding IS NOT NULL'),
    detachedBugFixLinks: count(db, 'caravan_bug_fixes WHERE root_cause_episode_id IS NOT NULL'),
    pipelineRows:
      count(db, `caravan_pipeline_state WHERE scope IN (${RETIRED_SCOPE_LIST})`) +
      count(db, `caravan_failed_items WHERE ${RETIRED_FAILED_ITEM}`),
  };
  db.run('DROP TABLE temp.llm_purge_entities');
  return counts;
}

/**
 * ローカル LLM が生成した記憶を**削除する**（不可逆）。
 *
 * 呼び出し前に {@link countLlmGeneratedMemory} の結果を人へ示し、承認とバックアップを得ること。
 * 全体を 1 つのトランザクションで囲むため、呼び出し側でトランザクションを張らない。
 * contentless の全文索引は別途 `rebuildContentlessFtsIndexes` で作り直す。
 */
export function unsafePurgeLlmGeneratedMemory(
  db: CaravanDbConnection,
  logger: CaravanLogger = noopLogger,
): LlmGeneratedMemoryCounts {
  let counts: LlmGeneratedMemoryCounts;
  db.run('BEGIN IMMEDIATE');
  try {
    counts = countLlmGeneratedMemory(db);
    collectPurgeableEntities(db);
    // 参照を外してから消す。root_cause_episode_id は ON DELETE を持たず、辺を残したまま実体を
    // 消すと object_entity_id の SET NULL が CHECK 制約を破る。
    // superseded_by は外部キーだが索引が無く、実体を 1 行消すたびに全件を走査するため、
    // 削除の間だけ索引を張る。
    db.execMany(`
      CREATE INDEX idx_llm_purge_superseded_by ON caravan_entities(superseded_by);
      UPDATE caravan_bug_fixes SET root_cause_episode_id = NULL WHERE root_cause_episode_id IS NOT NULL;
      DELETE FROM caravan_edges WHERE ${GENERATED_EDGE};
      DELETE FROM caravan_episode_entities;
      DELETE FROM caravan_episodes;
      DELETE FROM caravan_entities WHERE id IN (SELECT id FROM temp.llm_purge_entities);
      UPDATE caravan_entities SET embedding = NULL WHERE embedding IS NOT NULL;
      UPDATE caravan_spec_documents SET summary = '', embedding = NULL
       WHERE summary <> '' OR embedding IS NOT NULL;
      UPDATE caravan_review_findings SET category = 'other' WHERE category_inferred_by = 'llm';
      UPDATE caravan_review_findings SET category_inferred_by = '' WHERE category_inferred_by <> '';
      DELETE FROM caravan_pipeline_state WHERE scope IN (${RETIRED_SCOPE_LIST});
      DELETE FROM caravan_failed_items WHERE ${RETIRED_FAILED_ITEM};
      DROP INDEX idx_llm_purge_superseded_by;
      DROP TABLE temp.llm_purge_entities;
    `);
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  logger.info(`[anytime-memory] purgeLlmGeneratedMemory: ${JSON.stringify(counts)}`);
  return counts;
}
