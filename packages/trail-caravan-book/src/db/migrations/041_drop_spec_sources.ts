import type { CaravanDbConnection } from '../connection/types';

/**
 * 041: 設計書の取り込み（008 / 014。scope `spec_incremental`）を廃止したので、
 * そのテーブルと派生行を削除する（plan 20261221-trail-scope-reduction）。
 *
 * ## 登録の条件（まだ runner.ts の MIGRATIONS に入れていない）
 * **拡張の新版を Marketplace へリリースした後に、041 → 042 の順で登録する。**
 * mcp-trail は main チェックアウトのソースから起動するため、登録した migration は
 * マージ直後に既存 DB へ適用される。リリース前の旧拡張は設計書の取り込みで
 * caravan_spec_documents を読むので、先に消すと取り込みが失敗し、
 * defaultCaravanBookPipelineRunner の assertOk(runSpec) が throw してドリフト検出まで止まる。
 * 登録を忘れると設計書の行が残り続ける（新版には読む経路が無いので害は容量だけ）。
 *
 * ## 消すもの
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
 * 削除は 1 トランザクションで行い、途中で失敗したら ROLLBACK して throw する（041 は
 * 記帳されず、次回起動で再試行される）。
 *
 * 消したノードの rowid は contentless FTS5（caravan_entities_fts）に残る。索引の作り直しは
 * ここで行わず 042（applyRebuildContentlessFts）に分けた。COMMIT 後に同じ関数で作り直すと、
 * 作り直しが失敗したとき再実行がテーブル不在の早期 return に入り、索引が不整合のまま
 * 記帳されるため。
 *
 * 008 / 014 は削除しない: 適用済み DB の _migrations とバージョン連番を保つため。
 * 新規 DB では作って 041 で消す順になる。再適用しても失敗しない（IF EXISTS と存在確認）。
 */
export function applyDestructiveDropSpecSources(conn: CaravanDbConnection): void {
  if (!tableExists(conn, 'caravan_spec_documents') && !tableExists(conn, 'caravan_spec_doc_entities')) {
    return;
  }

  conn.execMany('BEGIN');
  try {
    conn.execMany(`
      DROP TABLE IF EXISTS temp.mig041_spec_edges;
      DROP TABLE IF EXISTS temp.mig041_spec_entities;
      CREATE TEMP TABLE mig041_spec_edges (id TEXT PRIMARY KEY);
      INSERT INTO mig041_spec_edges SELECT id FROM caravan_edges WHERE source_type = 'spec';

      DELETE FROM caravan_edge_invalidations WHERE edge_id IN (SELECT id FROM temp.mig041_spec_edges);
      UPDATE caravan_edge_invalidations SET superseding_edge_id = NULL
       WHERE superseding_edge_id IN (SELECT id FROM temp.mig041_spec_edges);
      DELETE FROM caravan_edges WHERE id IN (SELECT id FROM temp.mig041_spec_edges);

      DROP TABLE IF EXISTS caravan_spec_doc_entities;
      DROP TABLE IF EXISTS caravan_spec_documents;

      CREATE TEMP TABLE mig041_spec_entities (id TEXT PRIMARY KEY);
      INSERT INTO mig041_spec_entities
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

      DELETE FROM caravan_entity_layout WHERE entity_id IN (SELECT id FROM temp.mig041_spec_entities);
      DELETE FROM caravan_entities WHERE id IN (SELECT id FROM temp.mig041_spec_entities);

      DELETE FROM caravan_pipeline_state WHERE scope = 'spec_incremental';
      DELETE FROM caravan_failed_items WHERE scope IN ('spec', 'spec_incremental');

      DROP TABLE temp.mig041_spec_edges;
      DROP TABLE temp.mig041_spec_entities;
    `);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }
}

function tableExists(conn: CaravanDbConnection, name: string): boolean {
  const rows = conn.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return (rows[0]?.values.length ?? 0) > 0;
}
