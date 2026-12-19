import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { BetterSqlite3CaravanDb } from '../../../src/db/connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../../src/db/migrations/runner';
import { runSpecReconciliation } from '../../../src/pipeline/runSpecReconciliation';
import { upsertSpecDoc } from '../../../src/ingest/spec/persist';
import type { ParsedSpec } from '../../../src/ingest/spec/parseFrontmatter';

const AT = '2026-05-12T00:00:00.000Z';
const REMOVED_AT = '2026-05-12T01:00:00.000Z';
const REVIVED_AT = '2026-05-12T02:00:00.000Z';

function makeDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  runMigrations(db);
  return db;
}

function parsedSpec(relPath: string): ParsedSpec {
  return {
    rel_path: relPath,
    frontmatter: { type: 'spec', title: relPath, updated: '2026-05-12', c4Scope: [] },
    body: '本文',
  } as unknown as ParsedSpec;
}

function writeSpec(root: string, relPath: string): void {
  const abs = join(root, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, '---\ntype: spec\n---\n本文\n', 'utf-8');
}

function validUntil(db: BetterSqlite3CaravanDb, id: string): unknown {
  return db.prepare('SELECT valid_until FROM caravan_entities WHERE id = ?').get(id)?.['valid_until'];
}

/** 主張抽出を廃止する前に書かれた行（既存 DB に残る形）を再現する。 */
function insertLegacyClaim(
  db: BetterSqlite3CaravanDb,
  specDocId: string,
  names: { subject: string; object: string },
): void {
  for (const name of [names.subject, names.object]) {
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, attributes_json, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, 'Concept', ?, ?, ?, ?, ?, ?)`,
      [name, name, name, JSON.stringify({ source: 'spec_claim', spec_doc_id: specDocId }), AT, AT, AT],
    );
  }
  db.run(
    `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
     VALUES (?, ?, 'must', ?, ?, ?, 'spec', ?)`,
    [`claim-${specDocId}`, names.subject, names.object, AT, AT, `spec_doc#${specDocId}`],
  );
}

describe('reviveSpecDocValidity（設計書の復活）', () => {
  let specRoot: string;

  beforeEach(() => {
    specRoot = mkdtempSync(join(tmpdir(), 'spec-revive-'));
  });

  afterEach(() => {
    rmSync(specRoot, { recursive: true, force: true });
  });

  test('消える → ファイルが戻る → 再 ingest で entity と edge の無効化が剥がれる', () => {
    const db = makeDb();
    // 生存させる 1 件（消失率ガードに掛からないようにする）
    writeSpec(specRoot, 'keep.ja.md');
    const keep = upsertSpecDoc({ db, parsed: parsedSpec('keep.ja.md'), source_hash: 'h', recordedAt: AT });
    expect(keep.specDocId).toBeTruthy();

    // 対象ドキュメントを ingest（claim edge 付き）
    writeSpec(specRoot, 'target.ja.md');
    const target = upsertSpecDoc({ db, parsed: parsedSpec('target.ja.md'), source_hash: 'h', recordedAt: AT });
    db.run(
      `INSERT OR IGNORE INTO caravan_relation_types (predicate, cardinality, directionality, description)
       VALUES ('must', 'multiple_active', 'subject_to_object', 'test')`,
    );
    insertLegacyClaim(db, target.specDocId, { subject: 'pkg-target', object: 'concept-target' });

    const edgeIdRow = db.prepare(
      `SELECT id FROM caravan_edges WHERE source_ref = ?`,
    ).get(`spec_doc#${target.specDocId}`);
    const edgeId = String(edgeIdRow?.['id']);
    expect(edgeId).not.toBe('undefined');

    // 1. ファイルが消える → 掃除
    rmSync(join(specRoot, 'target.ja.md'));
    const removed = runSpecReconciliation({ db, specRoot, recordedAt: REMOVED_AT });
    expect(removed.removed_docs).toBe(1);
    expect(validUntil(db, target.specEntityId)).toBe(REMOVED_AT);
    expect(db.prepare('SELECT valid_to FROM caravan_edges WHERE id = ?').get(edgeId)?.['valid_to']).toBe(REMOVED_AT);

    // 2. ファイルが戻る → 再 ingest
    writeSpec(specRoot, 'target.ja.md');
    const again = upsertSpecDoc({ db, parsed: parsedSpec('target.ja.md'), source_hash: 'h2', recordedAt: REVIVED_AT });
    expect(again.specDocId).toBe(target.specDocId);

    // 3. 無効化が剥がれている（ゴーストにならない）
    expect(validUntil(db, target.specEntityId)).toBeNull();
    expect(db.prepare('SELECT valid_to FROM caravan_edges WHERE id = ?').get(edgeId)?.['valid_to']).toBeNull();
    expect(db.prepare('SELECT COUNT(*) n FROM caravan_spec_documents').get()?.['n']).toBe(2);

    db.close();
  });

  test('孤立扱いで無効化された claim entity も復活する', () => {
    const db = makeDb();
    writeSpec(specRoot, 'keep.ja.md');
    upsertSpecDoc({ db, parsed: parsedSpec('keep.ja.md'), source_hash: 'h', recordedAt: AT });
    writeSpec(specRoot, 'target.ja.md');
    const target = upsertSpecDoc({ db, parsed: parsedSpec('target.ja.md'), source_hash: 'h', recordedAt: AT });
    db.run(
      `INSERT OR IGNORE INTO caravan_relation_types (predicate, cardinality, directionality, description)
       VALUES ('must', 'multiple_active', 'subject_to_object', 'test')`,
    );
    insertLegacyClaim(db, target.specDocId, { subject: 'only-here-subject', object: 'only-here-object' });
    const subjectId = String(
      db.prepare("SELECT id FROM caravan_entities WHERE canonical_name = 'only-here-subject'").get()?.['id'],
    );

    rmSync(join(specRoot, 'target.ja.md'));
    const removed = runSpecReconciliation({ db, specRoot, recordedAt: REMOVED_AT });
    expect(removed.soft_deleted_orphan_entities).toBe(2);
    expect(validUntil(db, subjectId)).toBe(REMOVED_AT);

    writeSpec(specRoot, 'target.ja.md');
    upsertSpecDoc({ db, parsed: parsedSpec('target.ja.md'), source_hash: 'h2', recordedAt: REVIVED_AT });

    expect(validUntil(db, subjectId)).toBeNull();

    db.close();
  });

  test('rule_exclusive で無効化された edge は復活させない', () => {
    const db = makeDb();
    writeSpec(specRoot, 'keep.ja.md');
    upsertSpecDoc({ db, parsed: parsedSpec('keep.ja.md'), source_hash: 'h', recordedAt: AT });
    writeSpec(specRoot, 'target.ja.md');
    const target = upsertSpecDoc({ db, parsed: parsedSpec('target.ja.md'), source_hash: 'h', recordedAt: AT });
    db.run(
      `INSERT OR IGNORE INTO caravan_relation_types (predicate, cardinality, directionality, description)
       VALUES ('must', 'multiple_active', 'subject_to_object', 'test')`,
    );
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
       VALUES ('sup-a', 'Concept', 'sup-a', 'sup-a', ?, ?, ?)`,
      [AT, AT, AT],
    );
    db.run(
      `INSERT INTO caravan_edges
         (id, subject_entity_id, predicate, object_entity_id, valid_from, valid_to, recorded_at,
          source_type, source_ref, confidence, confidence_label, modality, attributes_json)
       VALUES ('edge-superseded', 'sup-a', 'must', 'sup-a', ?, ?, ?, 'spec', ?, 1.0, 'EXTRACTED', 'mandatory', '{}')`,
      [AT, AT, AT, `spec_doc#${target.specDocId}`],
    );
    db.run(
      `INSERT INTO caravan_edge_invalidations (id, edge_id, invalidated_at, reason, superseding_edge_id, detail)
       VALUES ('inv-1', 'edge-superseded', ?, 'rule_exclusive', NULL, '')`,
      [AT],
    );

    rmSync(join(specRoot, 'target.ja.md'));
    runSpecReconciliation({ db, specRoot, recordedAt: REMOVED_AT });
    writeSpec(specRoot, 'target.ja.md');
    upsertSpecDoc({ db, parsed: parsedSpec('target.ja.md'), source_hash: 'h2', recordedAt: REVIVED_AT });

    expect(db.prepare('SELECT valid_to FROM caravan_edges WHERE id = ?').get('edge-superseded')?.['valid_to']).toBe(AT);

    db.close();
  });
});
