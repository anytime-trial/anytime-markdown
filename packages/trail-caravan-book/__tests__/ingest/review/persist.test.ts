/**
 * Tests for src/ingest/review/persist.ts
 *
 * upsertReviewDoc, upsertReviewSession, upsertReviewFinding の
 * upsert・重複・更新・エラーハンドリングを検証する。
 */
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../../src/db/connection';
import {
  upsertReviewDoc,
  upsertReviewSession,
  upsertReviewFinding,
} from '../../../src/ingest/review/persist';
import { entityId } from '../../../src/canonical/entityId';
import type { CaravanDbConnection } from '../../../src/db/connection/types';
import type { CaravanLogger } from '../../../src/logger';
import type { ParsedFinding } from '../../../src/ingest/review/findingHelpers';
import type { ParsedReviewDoc } from '../../../src/ingest/review/parseReviewDoc';
import type { ParsedReviewSession } from '../../../src/ingest/review/parseReviewSession';

// ── Helpers ───────────────────────────────────────────────────────────────────

const TS = '2026-05-01T00:00:00.000Z';

function makeLogger(): CaravanLogger & { errors: unknown[]; warns: string[] } {
  const errors: unknown[] = [];
  const warns: string[] = [];
  return {
    info: jest.fn(),
    error: jest.fn((_msg: string, err?: unknown) => { errors.push(err); }),
    warn: jest.fn((msg: string) => { warns.push(msg); }),
    errors,
    warns,
  };
}

async function openFresh(): Promise<{ db: CaravanDbConnection; close: () => void }> {
  const tmpPath = path.join(os.tmpdir(), `review-persist-${process.pid}-${Date.now()}.db`);
  const { db, close } = await openCaravanBookDb(tmpPath);
  return {
    db,
    close: () => {
      close();
      try { fs.unlinkSync(tmpPath); } catch (_) {}
    },
  };
}

function makeFinding(overrides: Partial<ParsedFinding> = {}): ParsedFinding {
  return {
    finding_index: 0,
    category: 'logic',
    severity: 'warn',
    target_file_path: 'src/foo.ts',
    target_symbol: null,
    target_line_start: 10,
    target_line_end: 20,
    finding_text: 'Some logic issue',
    suggestion_text: 'Fix it like this',
    checklist_ref: null,
    ...overrides,
  };
}

function makeDoc(overrides: Partial<ParsedReviewDoc> = {}): ParsedReviewDoc {
  return {
    frontmatter: {
      title: 'Test Review',
      date: '2026-05-01',
      reviewer: 'claude',
      target_refs: [],
    },
    findings: [makeFinding()],
    targetRefs: ['src/foo.ts'],
    bodyExcerpt: '## レビュー本文\n\n**問題:** これ\n**提案:** あれ',
    ...overrides,
  };
}

function makeSession(overrides: Partial<ParsedReviewSession> = {}): ParsedReviewSession {
  return {
    session_id: 'session-abc-123',
    message_uuid_start: '550e8400-e29b-41d4-a716-446655440000',
    message_uuid_end: '550e8400-e29b-41d4-a716-446655440001',
    subagent_invocation_id: null,
    reviewer: 'pr-review-toolkit:code-reviewer',
    target_kind: 'code',
    target_refs: ['src/bar.ts'],
    body_excerpt: 'review body',
    summary: '指摘 1 件（error 0 / warn 0 / info 1）・本文 11 文字',
    reviewed_at: TS,
    findings: [makeFinding({ finding_index: 0 })],
    ...overrides,
  };
}

// ── Setup helpers for upsertReviewFinding unit tests ──────────────────────────

/**
 * Inserts the minimum rows needed for upsertReviewFinding to succeed:
 *   caravan_entities (Review) + caravan_reviews
 */
async function openFreshWithReview(
  relPath: string,
): Promise<{ db: CaravanDbConnection; reviewEntityId: string; close: () => void }> {
  const { db, close } = await openFresh();
  const reviewEntityId = entityId('Review', relPath);

  db.run(
    `INSERT OR IGNORE INTO caravan_entities
       (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
        first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Review', ?, 'Test Review', '[]', '[]', '{}', ?, ?, ?)`,
    [reviewEntityId, relPath, TS, TS, TS],
  );
  db.run(
    `INSERT OR IGNORE INTO caravan_reviews
       (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewed_at, recorded_at)
     VALUES (?, 'review_doc', ?, ?, 'code', 'Test Review', ?, ?)`,
    [reviewEntityId, relPath, reviewEntityId, TS, TS],
  );

  return { db, reviewEntityId, close };
}

// ── upsertReviewFinding ───────────────────────────────────────────────────────

describe('upsertReviewFinding', () => {
  test('inserts finding entity + finding row + flagged edge on first call', async () => {
    const { db, reviewEntityId, close } = await openFreshWithReview('test-review-doc.md');
    try {
      const logger = makeLogger();
      const finding = makeFinding();
      const result = upsertReviewFinding(db, reviewEntityId, finding, TS, logger);

      expect(result.inserted).toBe(true);
      expect(result.finding_entity_id).toBeTruthy();

      // caravan_review_findings: 1 row
      const rows = db.exec(
        `SELECT finding_index, category, severity, finding_text FROM caravan_review_findings WHERE review_id = ?`,
        [reviewEntityId],
      );
      expect(rows[0]?.values).toHaveLength(1);
      expect(rows[0].values[0][0]).toBe(0); // finding_index
      expect(rows[0].values[0][1]).toBe('logic');
      expect(rows[0].values[0][2]).toBe('warn');
      expect(rows[0].values[0][3]).toBe('Some logic issue');

      // caravan_edges: flagged edge
      const edgeRows = db.exec(
        `SELECT predicate, subject_entity_id, object_entity_id FROM caravan_edges WHERE predicate = 'flagged'`,
      );
      expect(edgeRows[0]?.values).toHaveLength(1);
      expect(edgeRows[0].values[0][1]).toBe(reviewEntityId);
      expect(edgeRows[0].values[0][2]).toBe(result.finding_entity_id);
    } finally {
      close();
    }
  });

  // P1 (観点キー): checklist_ref の永続化と checklist_ref フィルタ付き取得のラウンドトリップ。
  // 015_checklist_ref.sql の列追加が openCaravanBookDb のマイグレーションで効いていることも兼ねて検証する。
  test('persists checklist_ref and round-trips through listUnaddressedReviewFindings filter', async () => {
    const { db, reviewEntityId, close } = await openFreshWithReview('checklist-ref-review.md');
    try {
      const logger = makeLogger();
      upsertReviewFinding(db, reviewEntityId, makeFinding({ checklist_ref: '§14' }), TS, logger);
      upsertReviewFinding(
        db, reviewEntityId,
        makeFinding({ finding_index: 1, checklist_ref: 'none', finding_text: 'チェックリスト外の指摘' }),
        TS, logger,
      );
      upsertReviewFinding(
        db, reviewEntityId,
        makeFinding({ finding_index: 2, finding_text: '観点マーカーなしの指摘' }),
        TS, logger,
      );

      const rows = db.exec(
        `SELECT finding_index, checklist_ref FROM caravan_review_findings WHERE review_id = ? ORDER BY finding_index`,
        [reviewEntityId],
      );
      expect(rows[0]?.values).toEqual([[0, '§14'], [1, 'none'], [2, null]]);

      const { listUnaddressedReviewFindings } = await import('../../../src/retrieve/listUnaddressedReviewFindings');
      const noneOnly = listUnaddressedReviewFindings({ db, checklist_ref: 'none', logger });
      expect(noneOnly).toHaveLength(1);
      expect(noneOnly[0].finding_text).toBe('チェックリスト外の指摘');
      expect(noneOnly[0].checklist_ref).toBe('none');

      const all = listUnaddressedReviewFindings({ db, logger });
      expect(all.map((f) => f.checklist_ref).sort()).toEqual(['none', '§14', null].sort());
    } finally {
      close();
    }
  });

  test('second call with same finding_index is no-op (INSERT OR IGNORE)', async () => {
    const { db, reviewEntityId, close } = await openFreshWithReview('idem-review.md');
    try {
      const logger = makeLogger();
      const finding = makeFinding();

      const r1 = upsertReviewFinding(db, reviewEntityId, finding, TS, logger);
      expect(r1.inserted).toBe(true);

      const r2 = upsertReviewFinding(db, reviewEntityId, finding, TS, logger);
      expect(r2.inserted).toBe(false); // INSERT OR IGNORE = no-op

      // Only 1 finding row in DB
      const count = db.exec(`SELECT COUNT(*) FROM caravan_review_findings WHERE review_id = ?`, [reviewEntityId]);
      expect(count[0]?.values[0][0]).toBe(1);

      // Only 1 edge
      const edgeCount = db.exec(`SELECT COUNT(*) FROM caravan_edges WHERE predicate = 'flagged'`);
      expect(edgeCount[0]?.values[0][0]).toBe(1);
    } finally {
      close();
    }
  });

  test('finding with null target fields is handled', async () => {
    const { db, reviewEntityId, close } = await openFreshWithReview('null-fields.md');
    try {
      const logger = makeLogger();
      const finding = makeFinding({
        target_file_path: null,
        target_symbol: null,
        target_line_start: null,
        target_line_end: null,
      });
      const result = upsertReviewFinding(db, reviewEntityId, finding, TS, logger);

      expect(result.inserted).toBe(true);
      const rows = db.exec(
        `SELECT target_file_path, target_symbol, target_line_start, target_line_end
           FROM caravan_review_findings WHERE review_id = ?`,
        [reviewEntityId],
      );
      expect(rows[0]?.values[0][0]).toBeNull();
      expect(rows[0]?.values[0][1]).toBeNull();
      expect(rows[0]?.values[0][2]).toBeNull();
      expect(rows[0]?.values[0][3]).toBeNull();
    } finally {
      close();
    }
  });
});

// ── upsertReviewDoc ───────────────────────────────────────────────────────────

describe('upsertReviewDoc', () => {
  test('new doc → is_new=true, findings_inserted=1, reviewed_by edge inserted', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const doc = makeDoc();
      const result = upsertReviewDoc(db, doc, 'review/2026-test.md', 'hash001', TS, logger);

      expect(result.is_new).toBe(true);
      expect(result.findings_inserted).toBe(1);
      expect(result.edges_inserted).toBeGreaterThanOrEqual(1); // flagged + reviewed_by

      // caravan_reviews has 1 row
      const reviewRows = db.exec(
        `SELECT source_kind, source_hash, title FROM caravan_reviews WHERE id = ?`,
        [result.review_id],
      );
      expect(reviewRows[0]?.values).toHaveLength(1);
      expect(reviewRows[0].values[0][0]).toBe('review_doc');
      expect(reviewRows[0].values[0][1]).toBe('hash001');
      expect(reviewRows[0].values[0][2]).toBe('Test Review');

      // reviewed_by edge from File entity
      const edgeRows = db.exec(
        `SELECT predicate FROM caravan_edges WHERE predicate = 'reviewed_by'`,
      );
      expect(edgeRows[0]?.values).toHaveLength(1);
    } finally {
      close();
    }
  });

  test('findings に extracted_by=parser:review_doc を刻む（経路別の充足率測定の前提）', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const result = upsertReviewDoc(db, makeDoc(), 'review/extracted-by.md', 'hash-eb', TS, logger);
      const rows = db.exec(
        `SELECT DISTINCT extracted_by FROM caravan_review_findings WHERE review_id = ?`,
        [result.review_id],
      );
      expect(rows[0]?.values.map((v) => v[0])).toEqual(['parser:review_doc']);
    } finally {
      close();
    }
  });

  test('same hash → returns is_new=false, no duplicate rows', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const doc = makeDoc();
      const r1 = upsertReviewDoc(db, doc, 'review/same-hash.md', 'hash-same', TS, logger);
      expect(r1.is_new).toBe(true);

      const r2 = upsertReviewDoc(db, doc, 'review/same-hash.md', 'hash-same', TS, logger);
      expect(r2.is_new).toBe(false);
      expect(r2.findings_inserted).toBe(0);

      const reviewCount = db.exec(`SELECT COUNT(*) FROM caravan_reviews`);
      expect(reviewCount[0]?.values[0][0]).toBe(1);
    } finally {
      close();
    }
  });

  test('changed hash → source_hash is updated in caravan_reviews', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const doc = makeDoc();

      // First ingest
      upsertReviewDoc(db, doc, 'review/changed.md', 'hash-v1', TS, logger);

      // Second ingest with different hash but same relPath
      const doc2 = makeDoc({
        frontmatter: { title: 'Test Review Updated', date: '2026-05-02', reviewer: 'claude', target_refs: [] },
        findings: [],
      });
      upsertReviewDoc(db, doc2, 'review/changed.md', 'hash-v2', TS, logger);

      const rows = db.exec(
        `SELECT source_hash FROM caravan_reviews WHERE source_ref = 'review/changed.md'`,
      );
      expect(rows[0]?.values[0][0]).toBe('hash-v2');
    } finally {
      close();
    }
  });

  // FR-22（提案 K3）: 区分は取込時に確定する。再取込で reviewer が変わったら区分も確定し直す。
  // 旧版の指摘は行に残り得るので、旧い区分より強くはしない（最も弱い区分を採る）
  test.each([
    ['claude', 'claude+codex', 'external'],
    ['codex', 'claude', 'external'],
    ['claude', 'claude (pr-review-toolkit:code-reviewer)', 'agent'],
  ])('changed hash → reviewer %s → %s で trust は %s', async (before, after, expected) => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const rel = 'review/reviewer-changed.md';
      upsertReviewDoc(db, makeDoc({ frontmatter: { title: 'T', date: '2026-05-01', reviewer: before, target_refs: [] } }), rel, 'hash-v1', TS, logger);
      upsertReviewDoc(db, makeDoc({ frontmatter: { title: 'T', date: '2026-05-01', reviewer: after, target_refs: [] } }), rel, 'hash-v2', TS, logger);

      const row = db.exec(`SELECT reviewer, trust FROM caravan_reviews WHERE source_ref = ?`, [rel])[0]?.values[0];
      expect(row).toEqual([after, expected]);
    } finally {
      close();
    }
  });

  test('doc with no targetRefs → target_kind=mixed, no reviewed_by edges', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const doc = makeDoc({ targetRefs: [], findings: [] });
      const result = upsertReviewDoc(db, doc, 'review/no-refs.md', 'hash-norefs', TS, logger);

      expect(result.is_new).toBe(true);
      const rows = db.exec(`SELECT target_kind FROM caravan_reviews WHERE id = ?`, [result.review_id]);
      expect(rows[0]?.values[0][0]).toBe('mixed');

      const edgeCount = db.exec(`SELECT COUNT(*) FROM caravan_edges WHERE predicate = 'reviewed_by'`);
      expect(edgeCount[0]?.values[0][0]).toBe(0);
    } finally {
      close();
    }
  });

  test('YYYY-MM-DD date in frontmatter → reviewed_at ends with T00:00:00.000Z', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const doc = makeDoc({
        frontmatter: { title: 'Date Test', date: '2026-04-15', reviewer: '', target_refs: [] },
        findings: [],
        targetRefs: [],
      });
      const result = upsertReviewDoc(db, doc, 'review/date-test.md', 'hash-date', TS, logger);

      const rows = db.exec(`SELECT reviewed_at FROM caravan_reviews WHERE id = ?`, [result.review_id]);
      expect(rows[0]?.values[0][0]).toBe('2026-04-15T00:00:00.000Z');
    } finally {
      close();
    }
  });

  test('ISO 8601 with Z date → reviewed_at returned as-is', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const isoDate = '2026-04-15T12:34:56.000Z';
      const doc = makeDoc({
        frontmatter: { title: 'ISO Date', date: isoDate, reviewer: '', target_refs: [] },
        findings: [],
        targetRefs: [],
      });
      const result = upsertReviewDoc(db, doc, 'review/iso-date.md', 'hash-iso', TS, logger);

      const rows = db.exec(`SELECT reviewed_at FROM caravan_reviews WHERE id = ?`, [result.review_id]);
      expect(rows[0]?.values[0][0]).toBe(isoDate);
    } finally {
      close();
    }
  });

  test('ISO 8601 without Z → converted to UTC via new Date().toISOString()', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      // ISO 8601 without trailing Z (line 28 branch)
      const isoNoZ = '2026-04-15T12:34:56+09:00';
      const doc = makeDoc({
        frontmatter: { title: 'ISO No Z', date: isoNoZ, reviewer: '', target_refs: [] },
        findings: [],
        targetRefs: [],
      });
      const result = upsertReviewDoc(db, doc, 'review/iso-no-z.md', 'hash-noz', TS, logger);

      const rows = db.exec(`SELECT reviewed_at FROM caravan_reviews WHERE id = ?`, [result.review_id]);
      const reviewedAt = rows[0]?.values[0][0] as string;
      // Should end with Z after conversion
      expect(reviewedAt).toMatch(/Z$/);
    } finally {
      close();
    }
  });

  test('empty date string → reviewed_at is current ISO timestamp', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      // empty date (line 21 branch)
      const doc = makeDoc({
        frontmatter: { title: 'Empty Date', date: '', reviewer: '', target_refs: [] },
        findings: [],
        targetRefs: [],
      });
      const before = new Date().toISOString();
      const result = upsertReviewDoc(db, doc, 'review/empty-date.md', 'hash-empty-date', TS, logger);
      const after = new Date().toISOString();

      const rows = db.exec(`SELECT reviewed_at FROM caravan_reviews WHERE id = ?`, [result.review_id]);
      const reviewedAt = rows[0]?.values[0][0] as string;
      expect(reviewedAt >= before).toBe(true);
      expect(reviewedAt <= after).toBe(true);
    } finally {
      close();
    }
  });

  test('non-standard date fallback → converted via new Date()', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      // fallback branch (line 35)
      const doc = makeDoc({
        frontmatter: { title: 'Weird Date', date: 'April 15 2026', reviewer: '', target_refs: [] },
        findings: [],
        targetRefs: [],
      });
      const result = upsertReviewDoc(db, doc, 'review/weird-date.md', 'hash-weird', TS, logger);

      const rows = db.exec(`SELECT reviewed_at FROM caravan_reviews WHERE id = ?`, [result.review_id]);
      const reviewedAt = rows[0]?.values[0][0] as string;
      expect(reviewedAt).toMatch(/Z$/);
    } finally {
      close();
    }
  });

  test('multiple findings → findings_inserted matches count', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const doc = makeDoc({
        findings: [
          makeFinding({ finding_index: 0, category: 'logic' }),
          makeFinding({ finding_index: 1, category: 'security', severity: 'error' }),
          makeFinding({ finding_index: 2, category: 'a11y' }),
        ],
      });
      const result = upsertReviewDoc(db, doc, 'review/multi.md', 'hash-multi', TS, logger);

      expect(result.findings_inserted).toBe(3);

      const findingCount = db.exec(`SELECT COUNT(*) FROM caravan_review_findings WHERE review_id = ?`, [result.review_id]);
      expect(findingCount[0]?.values[0][0]).toBe(3);
    } finally {
      close();
    }
  });
});

// ── upsertReviewSession ───────────────────────────────────────────────────────

describe('upsertReviewSession', () => {
  test('new session → is_new=true, findings_inserted=1', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const session = makeSession();
      const result = upsertReviewSession(db, session, TS, logger);

      expect(result.is_new).toBe(true);
      expect(result.findings_inserted).toBe(1);
      expect(result.review_id).toBeTruthy();

      // caravan_reviews: source_kind='session'
      const rows = db.exec(
        `SELECT source_kind, target_kind FROM caravan_reviews WHERE id = ?`,
        [result.review_id],
      );
      expect(rows[0]?.values[0][0]).toBe('session');
      expect(rows[0]?.values[0][1]).toBe('code');
    } finally {
      close();
    }
  });

  test('findings に extracted_by=parser:session を刻む（経路別の充足率測定の前提）', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const result = upsertReviewSession(db, makeSession(), TS, logger);
      const rows = db.exec(
        `SELECT DISTINCT extracted_by FROM caravan_review_findings WHERE review_id = ?`,
        [result.review_id],
      );
      expect(rows[0]?.values.map((v) => v[0])).toEqual(['parser:session']);
    } finally {
      close();
    }
  });

  test('same session submitted twice → second is no-op', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const session = makeSession();

      const r1 = upsertReviewSession(db, session, TS, logger);
      expect(r1.is_new).toBe(true);
      expect(r1.findings_inserted).toBe(1);

      const r2 = upsertReviewSession(db, session, TS, logger);
      expect(r2.is_new).toBe(false);
      expect(r2.findings_inserted).toBe(0);

      const reviewCount = db.exec(`SELECT COUNT(*) FROM caravan_reviews`);
      expect(reviewCount[0]?.values[0][0]).toBe(1);
    } finally {
      close();
    }
  });

  test('session with no findings → findings_inserted=0', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const session = makeSession({ findings: [] });
      const result = upsertReviewSession(db, session, TS, logger);

      expect(result.is_new).toBe(true);
      expect(result.findings_inserted).toBe(0);
      expect(result.edges_inserted).toBe(0);
    } finally {
      close();
    }
  });

  // RC1: reviewer / severity_overall を caravan_reviews に書き込む（旧実装は両列を INSERT から
  // 省略し、reviewer='' / severity_overall='info' のまま全レビューが記録されていた）。
  test('persists reviewer label and severity_overall (max finding severity)', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const session = makeSession({
        reviewer: 'pr-review-toolkit:code-reviewer',
        findings: [
          makeFinding({ finding_index: 0, severity: 'warn' }),
          makeFinding({ finding_index: 1, severity: 'error' }),
        ],
      });
      const result = upsertReviewSession(db, session, TS, logger);

      const rows = db.exec(
        `SELECT reviewer, severity_overall FROM caravan_reviews WHERE id = ?`,
        [result.review_id],
      );
      expect(rows[0]?.values[0][0]).toBe('pr-review-toolkit:code-reviewer');
      expect(rows[0]?.values[0][1]).toBe('error'); // error > warn
    } finally {
      close();
    }
  });

  test('severity_overall falls back to info when there are no findings', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const session = makeSession({ reviewer: 'superpowers:requesting-code-review', findings: [] });
      const result = upsertReviewSession(db, session, TS, logger);

      const rows = db.exec(
        `SELECT reviewer, severity_overall FROM caravan_reviews WHERE id = ?`,
        [result.review_id],
      );
      expect(rows[0]?.values[0][0]).toBe('superpowers:requesting-code-review');
      expect(rows[0]?.values[0][1]).toBe('info');
    } finally {
      close();
    }
  });

  test('session review_id is derived from session_id + message_uuid_start', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const session = makeSession({
        session_id: 'my-session-001',
        message_uuid_start: 'aaaabbbb-cccc-dddd-eeee-ffff00001111',
      });
      const result = upsertReviewSession(db, session, TS, logger);

      // The source_ref in caravan_reviews should match the canonical name
      const rows = db.exec(
        `SELECT source_ref FROM caravan_reviews WHERE id = ?`,
        [result.review_id],
      );
      expect(rows[0]?.values[0][0]).toBe('my-session-001#aaaabbbb-cccc-dddd-eeee-ffff00001111');
    } finally {
      close();
    }
  });

  test('multiple findings in session → all persisted', async () => {
    const { db, close } = await openFresh();
    try {
      const logger = makeLogger();
      const session = makeSession({
        findings: [
          makeFinding({ finding_index: 0, category: 'logic' }),
          makeFinding({ finding_index: 1, category: 'design' }),
        ],
      });
      const result = upsertReviewSession(db, session, TS, logger);

      expect(result.findings_inserted).toBe(2);
      const count = db.exec(`SELECT COUNT(*) FROM caravan_review_findings WHERE review_id = ?`, [result.review_id]);
      expect(count[0]?.values[0][0]).toBe(2);
    } finally {
      close();
    }
  });
  test('source_hash 一致でも本文列が空なら補完する（早期 return で素通りさせない）', async () => {
    const { db, close } = await openFresh();
    const logger = makeLogger();
    const doc = makeDoc();
    try {
      upsertReviewDoc(db, doc, 'review/backfill.md', 'hash-1', TS, logger);
      // 修正前の取込が作った状態（本文列が空）を再現する
      db.run("UPDATE caravan_reviews SET summary = '', body_excerpt = '' WHERE source_ref = 'review/backfill.md'");

      const result = upsertReviewDoc(db, doc, 'review/backfill.md', 'hash-1', TS, logger);

      expect(result.is_new).toBe(false);
      const rows = db.exec("SELECT body_excerpt FROM caravan_reviews WHERE source_ref = 'review/backfill.md'");
      expect(String(rows[0]?.values[0][0]).length).toBeGreaterThan(0);
    } finally {
      close();
    }
  });

  test('既に埋まっている summary を空の excerpt で潰さない', async () => {
    const { db, close } = await openFresh();
    const logger = makeLogger();
    const doc = makeDoc();
    try {
      upsertReviewDoc(db, doc, 'review/keep-summary.md', 'hash-1', TS, logger);
      db.run("UPDATE caravan_reviews SET summary = '既存の要約', body_excerpt = '' WHERE source_ref = 'review/keep-summary.md'");

      upsertReviewDoc(db, doc, 'review/keep-summary.md', 'hash-1', TS, logger);

      const rows = db.exec("SELECT summary, body_excerpt FROM caravan_reviews WHERE source_ref = 'review/keep-summary.md'");
      expect(rows[0]?.values[0][0]).toBe('既存の要約');
      expect(String(rows[0]?.values[0][1]).length).toBeGreaterThan(0);
    } finally {
      close();
    }
  });
});
