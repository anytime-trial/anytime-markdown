import { createHash } from 'node:crypto';
import type { CaravanDbConnection } from '../../db/connection/types';
import { entityId } from '../../canonical/entityId';
import type { ParsedSpec } from './parseFrontmatter';
import { reviveSpecDocValidity } from './reviveValidity';

// ── Type defs ────────────────────────────────────────────────────────────────

export interface UpsertSpecDocInput {
  db: CaravanDbConnection;
  parsed: ParsedSpec;
  source_hash: string;
  recordedAt: string;
}

export interface UpsertSpecDocResult {
  specDocId: string;
  specEntityId: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Convert YYYY-MM-DD date string to ISO 8601 UTC timestamp.
 * If already contains 'T', return as-is.
 */
function toTimestamp(dateStr: string): string {
  if (dateStr.includes('T')) {
    return dateStr.endsWith('Z') ? dateStr : `${dateStr}Z`;
  }
  return `${dateStr}T00:00:00.000Z`;
}

// ── upsertSpecDoc ─────────────────────────────────────────────────────────────

/**
 * Upsert a spec document into caravan_spec_documents and create a corresponding
 * Concept entity (kind='spec_doc') in caravan_entities.
 */
export function upsertSpecDoc(input: UpsertSpecDocInput): UpsertSpecDocResult {
  const { db, parsed, source_hash, recordedAt } = input;
  const { rel_path, frontmatter } = parsed;

  // specDocId: sha1(rel_path).substring(0, 16)
  const specDocId = createHash('sha1').update(rel_path).digest('hex').slice(0, 16);

  // specEntityId: entityId('Concept', rel_path)
  const specEntityId = entityId('Concept', rel_path);

  // updated_at: frontmatter.updated ?? frontmatter.date, normalized to ISO 8601
  const rawDate = frontmatter.updated ?? frontmatter.date;
  const updated_at = toTimestamp(rawDate);

  // c4_scope_json
  const c4_scope_json = JSON.stringify(frontmatter.c4Scope ?? []);

  // Upsert into caravan_spec_documents.
  db.run(
    `INSERT INTO caravan_spec_documents
      (id, rel_path, type, title, c4_scope_json, updated_at, source_hash, summary, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)
     ON CONFLICT(id) DO UPDATE SET
       rel_path      = excluded.rel_path,
       type          = excluded.type,
       title         = excluded.title,
       c4_scope_json = excluded.c4_scope_json,
       updated_at    = excluded.updated_at,
       source_hash   = excluded.source_hash,
       recorded_at   = excluded.recorded_at`,
    [
      specDocId,
      rel_path,
      frontmatter.type,
      frontmatter.title,
      c4_scope_json,
      updated_at,
      source_hash,
      recordedAt,
    ],
  );

  // INSERT OR IGNORE Concept entity for this spec doc
  const attributes_json = JSON.stringify({ kind: 'spec_doc', rel_path });
  db.run(
    `INSERT OR IGNORE INTO caravan_entities
      (id, type, canonical_name, display_name, attributes_json, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Concept', ?, ?, ?, ?, ?, ?)`,
    [specEntityId, rel_path, frontmatter.title, attributes_json, recordedAt, recordedAt, recordedAt],
  );

  // Link spec doc to its entity in caravan_spec_doc_entities
  db.run(
    `INSERT OR IGNORE INTO caravan_spec_doc_entities (spec_doc_id, entity_id, line_hint)
     VALUES (?, ?, NULL)`,
    [specDocId, specEntityId],
  );

  // 一度消えて戻ってきた設計書の valid_until / valid_to を剥がす。
  // 上の INSERT は OR IGNORE / ON CONFLICT で既存行を温存するため、
  // runSpecReconciliation が立てた無効化フラグはここで明示的に戻す必要がある。
  reviveSpecDocValidity({ db, specDocId, specEntityId });

  return { specDocId, specEntityId };
}

