/**
 * runDriftDetection — pipeline integration tests
 *
 * Strategy: use openCaravanBookDb() for the full schema (all drift tables exist),
 * then seed caravan_edges / caravan_entities / caravan_bug_fixes etc. to exercise
 * each detector pathway. 
 */

import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanDbConnection } from '../../src/db/connection/types';
import { attachTrailDbFromHandle } from '../../src/db/attach';
import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { runDriftDetection } from '../../src/pipeline/runDriftDetection';
import { noopLogger } from '../../src/logger';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeTmpPath() {
  return path.join(os.tmpdir(), `drift-det-${process.pid}-${Date.now()}.db`);
}

async function openTestDb() {
  const tmpPath = makeTmpPath();
  const { db, close } = await openCaravanBookDb(tmpPath);

  // Attach a minimal trail DB (drift detection may query trail via attach)
  const trailHandle = BetterSqlite3CaravanDb.openInCaravan();
  trailHandle.run(`CREATE TABLE activity_session_commits (
    id INTEGER PRIMARY KEY,
    commit_hash TEXT NOT NULL,
    commit_message TEXT NOT NULL,
    repo_name TEXT NOT NULL DEFAULT 'repo',
    committed_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
    author TEXT NOT NULL DEFAULT 'test',
    session_id TEXT
  ) STRICT`);
  trailHandle.run(`CREATE TABLE activity_commit_files (
    id INTEGER PRIMARY KEY,
    commit_hash TEXT NOT NULL,
    repo_name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    change_type TEXT NOT NULL DEFAULT 'M'
  ) STRICT`);
  trailHandle.run(`CREATE TABLE activity_messages (
    uuid TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    type TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    text_content TEXT,
    tool_calls TEXT,
    subagent_type TEXT,
    skill TEXT
  ) STRICT`);

  attachTrailDbFromHandle(db, trailHandle);

  return {
    db,
    trailHandle,
    close: () => {
      trailHandle.close();
      close();
      try { fs.unlinkSync(tmpPath); } catch (_) {}
    },
  };
}

const TS = '2026-01-01T00:00:00.000Z';
const ENTITY_ID = 'ent_test_001';

function insertEntity(db: CaravanDbConnection, id: string, name: string): void {
  db.run(
    `INSERT OR IGNORE INTO caravan_entities
       (id, type, canonical_name, display_name, summary, aliases_json, tags_json, attributes_json,
        first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Concept', ?, ?, '', '[]', '[]', '{}', ?, ?, ?)`,
    [id, name, name, TS, TS, TS],
  );
}

function insertRelationType(db: CaravanDbConnection, predicate: string): void {
  db.run(
    `INSERT OR IGNORE INTO caravan_relation_types
       (predicate, cardinality, directionality, description)
     VALUES (?, 'multiple_active', 'subject_to_object', 'test predicate')`,
    [predicate],
  );
}

function insertEdge(
  db: CaravanDbConnection,
  opts: {
    id: string;
    subject: string;
    predicate: string;
    objectLiteral?: string;
    objectEntityId?: string;
    sourceType: string;
    confidence?: number;
  },
): void {
  insertRelationType(db, opts.predicate);
  db.run(
    `INSERT OR IGNORE INTO caravan_edges
       (id, subject_entity_id, predicate, object_entity_id, object_literal,
        source_type, source_ref, confidence, valid_from, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, 'test', ?, ?, ?)`,
    [
      opts.id,
      opts.subject,
      opts.predicate,
      opts.objectEntityId ?? null,
      opts.objectLiteral ?? null,
      opts.sourceType,
      opts.confidence ?? 0.9,
      TS,
      TS,
    ],
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('runDriftDetection', () => {
  // D1: empty DB — no drifts detected, status=success
  test('D1: empty DB → status=success, events_inserted=0', async () => {
    const { db, close } = await openTestDb();
    try {
      const result = await runDriftDetection({ db, logger: noopLogger });
      expect(result.status).toBe('success');
      expect(result.events_inserted).toBe(0);
      expect(result.events_updated).toBe(0);
      expect(result.events_resolved).toBe(0);
      expect(result.duration_ms).toBeGreaterThanOrEqual(0);
    } finally {
      close();
    }
  }, 30000);

  // D2: caravan_pipeline_runs row is created with scope='drift_detection'
  test('D2: caravan_pipeline_runs row created with scope=drift_detection and status=success', async () => {
    const { db, close } = await openTestDb();
    try {
      await runDriftDetection({ db, logger: noopLogger });
      const rows = db.exec(
        `SELECT scope, status FROM caravan_pipeline_runs WHERE scope = 'drift_detection'`,
      );
      expect(rows[0]?.values).toHaveLength(1);
      expect(rows[0]?.values[0][0]).toBe('drift_detection');
      expect(rows[0]?.values[0][1]).toBe('success');
    } finally {
      close();
    }
  }, 30000);

  // D7: duration_ms is populated and reasonable
  test('D7: duration_ms is a non-negative number', async () => {
    const { db, close } = await openTestDb();
    try {
      const result = await runDriftDetection({ db, logger: noopLogger });
      expect(typeof result.duration_ms).toBe('number');
      expect(result.duration_ms).toBeGreaterThanOrEqual(0);
    } finally {
      close();
    }
  }, 30000);

  // D-missing: 対象ファイルが消滅した recurring_review_finding は
  // 検出から外れ、既存イベントは auto: target file missing で解決される
  test('D-missing: 対象ファイル消滅 → イベントを解決し新規挿入しない', async () => {
    const { db, close } = await openTestDb();
    try {
      const now = new Date().toISOString();
      const findingEntity = 'ent_finding_gone';
      insertEntity(db, findingEntity, 'FindingEntity');
      const reviewEntity = 'ent_review_gone';
      insertEntity(db, reviewEntity, 'ReviewEntity');
      db.run(
        `INSERT INTO caravan_reviews
           (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewed_at, recorded_at, workspace)
         VALUES ('rev-gone', 'review_doc', 'rev-gone', ?, 'code', 'Test Review', ?, ?, 'ws-a')`,
        [reviewEntity, now, now],
      );
      for (const fid of ['rf-gone-1', 'rf-gone-2']) {
        db.run(
          `INSERT INTO caravan_review_findings
             (id, review_id, finding_entity_id, finding_index, target_file_path,
              severity, category, finding_text, recorded_at, target_repo)
           VALUES (?, 'rev-gone', ?, ?, 'packages/gone.ts', 'warn', 'logic', 'finding text', ?, 'ws-a')`,
          [fid, findingEntity, fid === 'rf-gone-1' ? 1 : 2, now],
        );
      }

      // 1 回目: ファイル実在 → イベント挿入
      const first = await runDriftDetection({
        db,
        logger: noopLogger,
        resolveRepoRoot: (repo) => (repo === 'ws-a' ? '/repo' : null),
        fileExists: () => true,
      });
      expect(first.events_inserted).toBeGreaterThanOrEqual(1);

      // 2 回目: ファイル消滅 → 既存イベントが専用 note で解決され、新規挿入なし
      const second = await runDriftDetection({
        db,
        logger: noopLogger,
        resolveRepoRoot: (repo) => (repo === 'ws-a' ? '/repo' : null),
        fileExists: () => false,
      });
      expect(second.events_resolved).toBeGreaterThanOrEqual(1);
      expect(second.events_inserted).toBe(0);

      const rows = db.exec(
        `SELECT resolved_at, resolution_note FROM caravan_drift_events
         WHERE drift_type = 'recurring_review_finding'`,
      );
      expect(rows[0]?.values).toHaveLength(1);
      expect(rows[0]?.values[0][0]).not.toBeNull();
      expect(rows[0]?.values[0][1]).toBe('auto: target file missing');
    } finally {
      close();
    }
  }, 30000);
});
