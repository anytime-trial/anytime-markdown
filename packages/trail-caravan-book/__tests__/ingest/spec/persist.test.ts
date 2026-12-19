/**
 * Tests for src/ingest/spec/persist.ts
 *
 * upsertSpecDoc の
 * upsert・重複・更新・型マッピングを検証する。
 */
import { BetterSqlite3CaravanDb } from '../../../src/db/connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../../src/db/migrations/runner';
import {
  upsertSpecDoc,
} from '../../../src/ingest/spec/persist';
import { entityId } from '../../../src/canonical/entityId';
import type { ParsedSpec } from '../../../src/ingest/spec/parseFrontmatter';

// ── Helpers ───────────────────────────────────────────────────────────────────

const TS = '2026-05-01T00:00:00.000Z';

function makeDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  runMigrations(db);
  return db;
}

function makeParsedSpec(overrides: Partial<ParsedSpec> = {}): ParsedSpec {
  return {
    rel_path: 'spec/01.core/design.md',
    frontmatter: {
      title: 'Core Design Spec',
      type: 'spec',
      date: '2026-05-01',
      updated: undefined,
      c4Scope: ['pkg_trail-caravan-book'],
      lang: 'ja',
    },
    raw_body: '# Design\n\nContent here.',
    ...overrides,
  };
}

// ── upsertSpecDoc ─────────────────────────────────────────────────────────────

describe('upsertSpecDoc', () => {
  test('new doc → caravan_spec_documents + Concept entity + spec_doc_entities', () => {
    const db = makeDb();
    try {
      const parsed = makeParsedSpec();
      const result = upsertSpecDoc({ db, parsed, source_hash: 'sha001', recordedAt: TS });

      expect(result.specDocId).toBeTruthy();
      expect(result.specEntityId).toBeTruthy();

      // caravan_spec_documents
      const docRows = db.exec(
        `SELECT rel_path, type, title, source_hash FROM caravan_spec_documents WHERE id = ?`,
        [result.specDocId],
      );
      expect(docRows[0]?.values).toHaveLength(1);
      expect(docRows[0].values[0][0]).toBe('spec/01.core/design.md');
      expect(docRows[0].values[0][1]).toBe('spec');
      expect(docRows[0].values[0][2]).toBe('Core Design Spec');
      expect(docRows[0].values[0][3]).toBe('sha001');

      // Concept entity
      const entRows = db.exec(
        `SELECT type, canonical_name FROM caravan_entities WHERE id = ?`,
        [result.specEntityId],
      );
      expect(entRows[0]?.values).toHaveLength(1);
      expect(entRows[0].values[0][0]).toBe('Concept');
      expect(entRows[0].values[0][1]).toBe('spec/01.core/design.md');

      // spec_doc_entities
      const sdeRows = db.exec(
        `SELECT spec_doc_id, entity_id FROM caravan_spec_doc_entities`,
      );
      expect(sdeRows[0]?.values).toHaveLength(1);
      expect(sdeRows[0].values[0][0]).toBe(result.specDocId);
      expect(sdeRows[0].values[0][1]).toBe(result.specEntityId);
    } finally {
      db.close();
    }
  });

  test('second call with same rel_path replaces (INSERT OR REPLACE) → source_hash updated', () => {
    const db = makeDb();
    try {
      const parsed = makeParsedSpec();
      const r1 = upsertSpecDoc({ db, parsed, source_hash: 'sha-v1', recordedAt: TS });

      // Second call with different hash
      const r2 = upsertSpecDoc({ db, parsed, source_hash: 'sha-v2', recordedAt: TS });

      expect(r1.specDocId).toBe(r2.specDocId);
      expect(r1.specEntityId).toBe(r2.specEntityId);

      const rows = db.exec(
        `SELECT source_hash FROM caravan_spec_documents WHERE id = ?`,
        [r1.specDocId],
      );
      expect(rows[0]?.values[0][0]).toBe('sha-v2');
    } finally {
      db.close();
    }
  });

  test('updated date takes precedence over date for updated_at', () => {
    const db = makeDb();
    try {
      const parsed = makeParsedSpec({
        frontmatter: {
          title: 'Updated Test',
          type: 'spec',
          date: '2026-01-01',
          updated: '2026-05-10',
          c4Scope: [],
          lang: 'ja',
        },
      });
      const result = upsertSpecDoc({ db, parsed, source_hash: 'sha-upd', recordedAt: TS });

      const rows = db.exec(
        `SELECT updated_at FROM caravan_spec_documents WHERE id = ?`,
        [result.specDocId],
      );
      expect(rows[0]?.values[0][0]).toBe('2026-05-10T00:00:00.000Z');
    } finally {
      db.close();
    }
  });

  test('date in YYYY-MM-DD format → updated_at ends with T00:00:00.000Z', () => {
    const db = makeDb();
    try {
      const parsed = makeParsedSpec();
      const result = upsertSpecDoc({ db, parsed, source_hash: 'sha-date', recordedAt: TS });

      const rows = db.exec(
        `SELECT updated_at FROM caravan_spec_documents WHERE id = ?`,
        [result.specDocId],
      );
      expect(rows[0]?.values[0][0]).toBe('2026-05-01T00:00:00.000Z');
    } finally {
      db.close();
    }
  });

  test('c4Scope is stored as JSON array', () => {
    const db = makeDb();
    try {
      const parsed = makeParsedSpec({
        frontmatter: {
          title: 'C4 Test',
          type: 'spec',
          date: '2026-05-01',
          updated: undefined,
          c4Scope: ['pkg_trail-caravan-book', 'sys_anytime-markdown'],
          lang: 'ja',
        },
      });
      const result = upsertSpecDoc({ db, parsed, source_hash: 'sha-c4', recordedAt: TS });

      const rows = db.exec(
        `SELECT c4_scope_json FROM caravan_spec_documents WHERE id = ?`,
        [result.specDocId],
      );
      const c4Json = JSON.parse(rows[0]?.values[0][0] as string);
      expect(c4Json).toEqual(['pkg_trail-caravan-book', 'sys_anytime-markdown']);
    } finally {
      db.close();
    }
  });

  test('empty c4Scope → stored as empty array []', () => {
    const db = makeDb();
    try {
      const parsed = makeParsedSpec({
        frontmatter: {
          title: 'No C4',
          type: 'spec',
          date: '2026-05-01',
          updated: undefined,
          c4Scope: [],
          lang: 'ja',
        },
      });
      const result = upsertSpecDoc({ db, parsed, source_hash: 'sha-noc4', recordedAt: TS });

      const rows = db.exec(
        `SELECT c4_scope_json FROM caravan_spec_documents WHERE id = ?`,
        [result.specDocId],
      );
      expect(JSON.parse(rows[0]?.values[0][0] as string)).toEqual([]);
    } finally {
      db.close();
    }
  });

  test('specDocId is deterministic sha1(rel_path).slice(0,16)', () => {
    const db = makeDb();
    try {
      const { createHash } = require('node:crypto');
      const parsed = makeParsedSpec();
      const expectedId = createHash('sha1').update('spec/01.core/design.md').digest('hex').slice(0, 16);
      const result = upsertSpecDoc({ db, parsed, source_hash: 'sha-det', recordedAt: TS });
      expect(result.specDocId).toBe(expectedId);
    } finally {
      db.close();
    }
  });

  test('specEntityId is entityId("Concept", rel_path)', () => {
    const db = makeDb();
    try {
      const parsed = makeParsedSpec();
      const expected = entityId('Concept', 'spec/01.core/design.md');
      const result = upsertSpecDoc({ db, parsed, source_hash: 'sha-eid', recordedAt: TS });
      expect(result.specEntityId).toBe(expected);
    } finally {
      db.close();
    }
  });
});

