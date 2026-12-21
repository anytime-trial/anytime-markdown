import type { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { rebuildContentlessFtsIndexes } from '../../../maintenance/rebuildContentlessFts';

// 041 / 042 のテストが共有する、設計書の取り込みが残したデータ（runMigrations 適用済みの DB に入れる）

const AT = '2026-12-01T00:00:00.000Z';

export function tableExists(db: BetterSqlite3CaravanDb, name: string): boolean {
  const rows = db.exec(`SELECT 1 FROM sqlite_master WHERE type IN ('table', 'index') AND name = ?`, [name]);
  return (rows[0]?.values.length ?? 0) > 0;
}

export function ids(db: BetterSqlite3CaravanDb, sql: string): string[] {
  return (db.exec(sql)[0]?.values ?? []).map((r) => String(r[0]));
}

export function ftsIds(db: BetterSqlite3CaravanDb, term: string): string[] {
  return ids(db, `SELECT rowid FROM caravan_entities_fts WHERE caravan_entities_fts MATCH '${term}'`);
}

export function seedSpecSources(db: BetterSqlite3CaravanDb): void {
  const entity = (id: string, type: string, name: string, attributes: object): void => {
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, attributes_json, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, type, id, name, JSON.stringify(attributes), AT, AT, AT],
    );
  };
  const edge = (id: string, subject: string, object: string, sourceType: string, sourceRef: string): void => {
    db.run(
      `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
       VALUES (?, ?, 'relates_to', ?, ?, ?, ?, ?)`,
      [id, subject, object, AT, AT, sourceType, sourceRef],
    );
  };

  // 設計書ノード: 孤立するもの / ドリフトが指していて残すもの
  entity('sd-ent', 'Concept', 'zzspecdocalpha', { kind: 'spec_doc', rel_path: 'a.md' });
  entity('sd-drift', 'Concept', 'zzspecdocbeta', { kind: 'spec_doc', rel_path: 'b.md' });
  // c4Scope の解決で作ったノード: spec の辺だけを持つもの / コードの辺も持つもの
  entity('c4-only', 'Package', 'zzcfouronly', { c4_id: 'pkg_only' });
  entity('c4-shared', 'Package', 'zzcfourshared', { c4_id: 'pkg_shared' });
  // ほかの取り込みが作ったノード
  entity('file', 'File', 'zzfilenode', { repo: 'r' });
  // 主張抽出が作ったノード（purgeLlmGeneratedMemory の担当なので 041 は消さない）
  entity('claim', 'Concept', 'zzclaimnode', { source: 'spec_claim', spec_doc_id: 'sd1' });

  db.run(
    `INSERT INTO caravan_spec_documents (id, rel_path, type, title, updated_at, source_hash, recorded_at)
     VALUES ('sd1', 'a.md', 'spec', 'A', ?, 'h', ?), ('sd2', 'b.md', 'spec', 'B', ?, 'h', ?)`,
    [AT, AT, AT, AT],
  );
  for (const [doc, ent] of [['sd1', 'sd-ent'], ['sd1', 'c4-only'], ['sd2', 'sd-drift']]) {
    db.run(`INSERT INTO caravan_spec_doc_entities (spec_doc_id, entity_id) VALUES (?, ?)`, [doc, ent]);
  }

  edge('e-scope', 'sd-ent', 'c4-only', 'spec', 'sd1');
  edge('e-scope-shared', 'c4-shared', 'sd-ent', 'spec', 'sd1');
  edge('e-claim', 'claim', 'file', 'spec', 'spec_doc#sd1');
  edge('e-code', 'file', 'c4-shared', 'code', 'ast_node:x');
  db.run(
    `INSERT INTO caravan_edge_invalidations (id, edge_id, invalidated_at, reason, superseding_edge_id, detail)
     VALUES ('inv-spec', 'e-scope', ?, 'spec_updated', NULL, 'spec doc removed: a.md'),
            ('inv-code', 'e-code', ?, 'code_changed', 'e-scope-shared', '')`,
    [AT, AT],
  );
  db.run(
    `INSERT INTO caravan_drift_events (id, subject_entity_id, predicate, drift_type, severity, detected_at)
     VALUES ('d', 'sd-drift', 'p', 'spec_violation_cluster', 'warn', ?)`,
    [AT],
  );
  db.run(
    `INSERT INTO caravan_entity_layout (entity_id, x, y, community_id, graph_version, recorded_at)
     VALUES ('sd-ent', 0, 0, 1, 'g', ?), ('file', 1, 1, 1, 'g', ?)`,
    [AT, AT],
  );
  db.run(
    `INSERT INTO caravan_pipeline_state (scope, status) VALUES ('spec_incremental', 'idle'), ('code_incremental', 'idle')`,
  );
  for (const [scope, key] of [['spec', 'a.md'], ['code_incremental', 'x.ts']]) {
    db.run(
      `INSERT INTO caravan_failed_items (scope, item_key, failed_at, reason, detail) VALUES (?, ?, ?, 'parse_error', '')`,
      [scope, key, AT],
    );
  }
  rebuildContentlessFtsIndexes(db);
}
