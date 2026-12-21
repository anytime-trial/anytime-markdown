import type { CaravanDbConnection } from '../connection/types';
import { rebuildContentlessFtsIndexes } from '../../maintenance/rebuildContentlessFts';

/**
 * 040: Trail の情報源の限定に伴い、廃止した機能のテーブルと派生行を削除する
 * （plan 20261221-trail-scope-reduction）。
 *
 * ## caravan_search_events（031 / 032）
 * 知識グラフ画面の検索計測とエージェント照会の記録。記録・表示の両経路を削除したため、
 * 蓄積済みの行も含めて捨てる。インデックスはテーブルと一緒に消える。
 *
 * ## 設計書の取り込み（008 / 014。scope `spec_incremental`）
 * 取り込みが作ったものだけを消す。
 *
 * - `caravan_edges.source_type = 'spec'` の辺すべて。c4Scope のリンク（source_ref は生の
 *   spec_doc id）と、廃止済みの主張抽出が残した辺（`spec_doc#<id>`）の両方を含む。
 *   辺を指す `caravan_edge_invalidations` も外す（FK の CASCADE / SET NULL は接続の
 *   pragma 次第なので、明示的に消す）
 * - 設計書ノード（Concept・attributes.kind='spec_doc'）と、c4Scope の解決で作った
 *   C4 要素ノード（attributes.c4_id を持つもの）。**ただし辺・会話・バグ修正・レビュー・
 *   ドリフト・superseded_by のどこからも参照されていないものに限る**。他の取り込みと
 *   共有されているノードは残す（spec 由来の辺だけが消える）
 * - 主張抽出が作ったノード（attributes.source='spec_claim'）は消さない。LLM の生成物は
 *   バックアップと承認を挟める明示コマンド（purgeLlmGeneratedMemory）の担当
 * - `caravan_spec_doc_entities` → `caravan_spec_documents` の順にテーブルを捨てる
 * - `caravan_pipeline_state` の `spec_incremental` 行と、取り込みが記録した失敗
 *   （`caravan_failed_items` の scope `spec`。旧版が使った `spec_incremental` も）
 *
 * `caravan_pipeline_runs` の実行履歴は記録として残す。CHECK 制約の兄弟値
 * （pipeline_state.scope の 'spec_incremental'、edges.source_type の 'spec'）は表の
 * 再作成を避けて残す。
 *
 * ノードを消したときだけ contentless FTS5（caravan_entities_fts）を作り直す。索引は
 * 本体とトリガ連動せず、消した rowid が索引に残る。rowid 単位の一括 DELETE は索引を
 * 壊した実績があるため、索引ごと作り直す（rebuildContentlessFtsIndexes）。
 *
 * 008 / 014 / 031 / 032 は削除しない: 適用済み DB の _migrations とバージョン連番を保つため。
 * 新規 DB では作って 040 で消す順になる。再適用しても失敗しない（IF EXISTS と存在確認）。
 */
export function applyDropRetiredSources(conn: CaravanDbConnection): void {
  conn.execMany('DROP TABLE IF EXISTS caravan_search_events');

  if (!tableExists(conn, 'caravan_spec_documents') && !tableExists(conn, 'caravan_spec_doc_entities')) {
    return;
  }

  let removedEntities = 0;
  conn.execMany('BEGIN');
  try {
    conn.execMany(`
      DROP TABLE IF EXISTS temp.mig040_spec_edges;
      DROP TABLE IF EXISTS temp.mig040_spec_entities;
      CREATE TEMP TABLE mig040_spec_edges (id TEXT PRIMARY KEY);
      INSERT INTO mig040_spec_edges SELECT id FROM caravan_edges WHERE source_type = 'spec';

      DELETE FROM caravan_edge_invalidations WHERE edge_id IN (SELECT id FROM temp.mig040_spec_edges);
      UPDATE caravan_edge_invalidations SET superseding_edge_id = NULL
       WHERE superseding_edge_id IN (SELECT id FROM temp.mig040_spec_edges);
      DELETE FROM caravan_edges WHERE id IN (SELECT id FROM temp.mig040_spec_edges);

      DROP TABLE IF EXISTS caravan_spec_doc_entities;
      DROP TABLE IF EXISTS caravan_spec_documents;

      CREATE TEMP TABLE mig040_spec_entities (id TEXT PRIMARY KEY);
      INSERT INTO mig040_spec_entities
        SELECT e.id FROM caravan_entities e
         WHERE (json_extract(e.attributes_json, '$.kind') = 'spec_doc'
                OR json_extract(e.attributes_json, '$.c4_id') IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM caravan_edges x
                            WHERE x.subject_entity_id = e.id OR x.object_entity_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM caravan_episode_entities x WHERE x.entity_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM caravan_bug_fixes x WHERE x.bug_entity_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM caravan_reviews x WHERE x.review_entity_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM caravan_review_findings x WHERE x.finding_entity_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM caravan_drift_events x WHERE x.subject_entity_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM caravan_entities x WHERE x.superseded_by = e.id);
    `);
    removedEntities = Number(conn.exec('SELECT COUNT(*) FROM temp.mig040_spec_entities')[0]?.values[0]?.[0] ?? 0);
    conn.execMany(`
      DELETE FROM caravan_entity_layout WHERE entity_id IN (SELECT id FROM temp.mig040_spec_entities);
      DELETE FROM caravan_entities WHERE id IN (SELECT id FROM temp.mig040_spec_entities);

      DELETE FROM caravan_pipeline_state WHERE scope = 'spec_incremental';
      DELETE FROM caravan_failed_items WHERE scope IN ('spec', 'spec_incremental');

      DROP TABLE temp.mig040_spec_edges;
      DROP TABLE temp.mig040_spec_entities;
    `);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }

  if (removedEntities > 0 && tableExists(conn, 'caravan_entities_fts')) {
    rebuildContentlessFtsIndexes(conn);
  }
}

function tableExists(conn: CaravanDbConnection, name: string): boolean {
  const rows = conn.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return (rows[0]?.values.length ?? 0) > 0;
}
