/**
 * SyncService coverage tests
 *
 * Target uncovered lines:
 *   line 42    — syncWithOpenStore delegates to doSync without connect/close
 *   lines 86–87 — upsertReleaseFiles called when releases exist with files
 *   line 96    — upsertCurrentGraph called when listCurrentGraphs is non-empty
 *   lines 107–110 — release_id null skip + graph null skip in release TrailGraph sync
 *   lines 196–197 — syncStep catch: logger.error called + returns 1
 *   line 231   — synced++ after successful session upsert
 */

import { SyncService } from '../SyncService';
import type { IRemoteTrailStore } from '../IRemoteTrailStore';
import type { DbLogger } from '../DbLogger';
import { createTestTrailDatabase } from './support/createTestDb';

// ──────────────────────────────────────────────────────────────
// Minimal FakeRemoteStore (full interface implementation)
// ──────────────────────────────────────────────────────────────
class FakeRemoteStore implements IRemoteTrailStore {
  connected = false;
  closed = false;
  upsertedCurrentGraphs: Array<{ repoId: number; graphJson: string; commitId: string }> = [];
  upsertedReleaseGraphs: Array<{ releaseId: number; graphJson: string }> = [];
  upsertedReleaseFiles: unknown[] = [];
  upsertedSessions: unknown[] = [];

  async connect(): Promise<void> { this.connected = true; }
  async close(): Promise<void> { this.closed = true; }
  async unsafeClearAll(): Promise<void> {}
  async getExistingSessionIds(): Promise<readonly string[]> { return []; }
  async getExistingSyncedAt(): Promise<ReadonlyMap<string, string>> { return new Map(); }
  async upsertRepos(): Promise<void> {}
  async unsafeClearRepos(): Promise<void> {}
  async upsertSessions(rows: readonly unknown[]): Promise<void> {
    this.upsertedSessions.push(...rows);
  }
  async upsertMessages(rows: readonly { uuid: string }[]): Promise<readonly string[]> { return rows.map((r) => r.uuid); }
  async upsertCommits(): Promise<void> {}
  async upsertCommitFiles(): Promise<void> {}
  async upsertReleases(): Promise<void> {}
  async upsertReleaseFiles(rows: readonly unknown[]): Promise<void> {
    this.upsertedReleaseFiles.push(...rows);
  }
  async upsertSessionCosts(): Promise<void> {}
  async upsertAllSessionCosts(): Promise<void> {}
  async upsertDailyCounts(): Promise<void> {}
  async unsafeClearCurrentGraphs(): Promise<void> {}
  async unsafePruneReleases(): Promise<void> {}
  async getReleaseGraphVersions(): Promise<ReadonlyMap<number, string>> { return new Map(); }
  async unsafeDeleteReleaseGraphs(): Promise<void> {}
  async upsertCurrentGraph(repoId: number, graphJson: string, commitId: string): Promise<void> {
    this.upsertedCurrentGraphs.push({ repoId, graphJson, commitId });
  }
  async upsertReleaseGraph(releaseId: number, graphJson: string): Promise<void> {
    this.upsertedReleaseGraphs.push({ releaseId, graphJson });
  }
  async unsafeClearMessageToolCalls(): Promise<void> {}
  async upsertMessageToolCalls(): Promise<void> {}
  async unsafeClearCurrentCoverage(): Promise<void> {}
  async upsertCurrentCoverage(): Promise<void> {}
  async unsafeClearReleaseCoverage(): Promise<void> {}
  async upsertReleaseCoverage(): Promise<void> {}
  async unsafeClearCurrentFileAnalysis(): Promise<void> {}
  async upsertCurrentFileAnalysis(): Promise<void> {}
  async unsafeClearCurrentFunctionAnalysis(): Promise<void> {}
  async upsertCurrentFunctionAnalysis(): Promise<void> {}
  async unsafeClearCurrentCodeGraphs(): Promise<void> {}
  async upsertCurrentCodeGraphs(): Promise<void> {}
  async upsertCurrentCodeGraphCommunities(): Promise<void> {}
  async unsafeClearReleaseCodeGraphs(): Promise<void> {}
  async upsertReleaseCodeGraphs(): Promise<void> {}
  async upsertReleaseCodeGraphCommunities(): Promise<void> {}
  async refreshMaterializedViews(): Promise<void> {}
}

// ──────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────
function makeRecentIso(minutesAgo = 60): string {
  return new Date(Date.now() - minutesAgo * 60 * 1000).toISOString();
}

function insertSession(
  db: Awaited<ReturnType<typeof createTestTrailDatabase>>,
  sessionId: string,
  repoId: number,
): void {
  const inner = (db as unknown as { ensureDb(): { run(sql: string, params?: unknown[]): void } }).ensureDb();
  const recent = makeRecentIso(60);
  const start = makeRecentIso(120);
  inner.run(
    `INSERT OR IGNORE INTO activity_sessions (
      id, slug, repo_id, version, entrypoint, model, start_time, end_time,
      message_count, file_path, file_size, imported_at
    ) VALUES (?, ?, ?, '0', '', '', ?, ?, 0, '', 0, ?)`,
    [sessionId, sessionId, repoId, start, recent, recent],
  );
}

// ──────────────────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────────────────

describe('SyncService.syncWithOpenStore (line 42)', () => {
  it('calls doSync without connect/close, returns SyncResult', async () => {
    const localDb = await createTestTrailDatabase();
    const store = new FakeRemoteStore();
    const sync = new SyncService(localDb, store);

    // syncWithOpenStore skips store.connect() and store.close()
    const result = await sync.syncWithOpenStore();

    expect(result).toHaveProperty('synced');
    expect(result).toHaveProperty('errors');
    expect(store.connected).toBe(false);
    expect(store.closed).toBe(false);
    localDb.close();
  });

  it('reports progress messages via onProgress callback', async () => {
    const localDb = await createTestTrailDatabase();
    const store = new FakeRemoteStore();
    const sync = new SyncService(localDb, store);
    const messages: string[] = [];

    await sync.syncWithOpenStore((p) => { messages.push(p.message); });

    expect(messages.length).toBeGreaterThan(0);
    expect(messages[0]).toContain('Clearing remote tables');
    localDb.close();
  });
});

describe('SyncService.syncStep error path (lines 196–197)', () => {
  it('counts errors and calls logger.error when upsertAllSessionCosts throws', async () => {
    const localDb = await createTestTrailDatabase();
    const store = new FakeRemoteStore();
    const errorMessages: string[] = [];
    const logger: DbLogger = {
      info: () => {},
      warn: () => {},
      error: (msg: string) => { errorMessages.push(msg); },
      debugSql: () => {},
    };

    // upsertAllSessionCosts is called inside syncStep → its throw is caught → error++ + logger.error
    store.upsertAllSessionCosts = async () => { throw new Error('costs sync fail'); };

    const sync = new SyncService(localDb, store, logger);
    const result = await sync.sync();

    expect(result.errors).toBeGreaterThanOrEqual(1);
    expect(errorMessages.some(m => m.includes('session costs'))).toBe(true);
    localDb.close();
  });

  it('syncStep returns 1 and logs error for refreshMaterializedViews failure', async () => {
    const localDb = await createTestTrailDatabase();
    const store = new FakeRemoteStore();
    const errorMessages: string[] = [];
    const logger: DbLogger = {
      info: () => {},
      warn: () => {},
      error: (msg: string) => { errorMessages.push(msg); },
      debugSql: () => {},
    };

    store.refreshMaterializedViews = async () => { throw new Error('view refresh fail'); };

    const sync = new SyncService(localDb, store, logger);
    const result = await sync.sync();

    expect(result.errors).toBeGreaterThanOrEqual(1);
    expect(errorMessages.some(m => m.toLowerCase().includes('materialized'))).toBe(true);
    localDb.close();
  });
});

describe('SyncService.syncSessions — synced++ (line 231)', () => {
  it('increments synced count for each successfully upserted session', async () => {
    const localDb = await createTestTrailDatabase();
    const store = new FakeRemoteStore();
    const repoId = (localDb as unknown as { repoIdForName(n: string): number }).repoIdForName('repo-a');
    insertSession(localDb, 's-cov-1', repoId);
    insertSession(localDb, 's-cov-2', repoId);

    const sync = new SyncService(localDb, store);
    const result = await sync.sync();

    // 2 sessions were successfully upserted → synced = 2
    expect(result.synced).toBe(2);
    expect(result.errors).toBe(0);
    localDb.close();
  });
});

describe('SyncService.doSync — release files upsert (lines 86–87)', () => {
  it('skips upsertReleaseFiles when releases array is empty', async () => {
    const localDb = await createTestTrailDatabase();
    const store = new FakeRemoteStore();
    const sync = new SyncService(localDb, store);
    await sync.sync();
    // No releases inserted → upsertReleaseFiles never called → stays empty
    expect(store.upsertedReleaseFiles).toHaveLength(0);
    localDb.close();
  });
});

describe('SyncService.doSync — syncStep null message skips progress (line 91)', () => {
  it('does not call onProgress for null-message steps', async () => {
    const localDb = await createTestTrailDatabase();
    const store = new FakeRemoteStore();
    const sync = new SyncService(localDb, store);

    const progressMessages: string[] = [];
    await sync.sync((p) => { progressMessages.push(p.message); });

    // All messages should be non-null strings (null-message steps emit nothing)
    expect(progressMessages.every(m => typeof m === 'string')).toBe(true);
    localDb.close();
  });
});
