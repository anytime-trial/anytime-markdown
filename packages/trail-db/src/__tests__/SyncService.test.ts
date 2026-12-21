
import { SyncService } from '../SyncService';
import type { IRemoteTrailStore } from '../IRemoteTrailStore';
import { createTestTrailDatabase } from './support/createTestDb';

const createDb = createTestTrailDatabase;

class FakeRemoteStore implements IRemoteTrailStore {
  commitRows: unknown[] = [];
  messageFailure: Error | null = null;

  async connect(): Promise<void> {}
  async close(): Promise<void> {}
  async unsafeClearAll(): Promise<void> {}
  async getExistingSessionIds(): Promise<readonly string[]> { return []; }
  async getExistingSyncedAt(): Promise<ReadonlyMap<string, string>> { return new Map(); }
  async upsertRepos(): Promise<void> {}
  async unsafeClearRepos(): Promise<void> {}
  async upsertSessions(): Promise<void> {}
  async upsertMessages(rows: readonly { uuid: string }[]): Promise<readonly string[]> {
    if (this.messageFailure) throw this.messageFailure;
    return rows.map((r) => r.uuid);
  }
  async upsertCommits(rows: readonly unknown[]): Promise<void> {
    this.commitRows.push(...rows);
  }
  async upsertCommitFiles(): Promise<void> {}
  async upsertReleases(): Promise<void> {}
  async upsertReleaseFiles(): Promise<void> {}
  async upsertSessionCosts(): Promise<void> {}
  async upsertAllSessionCosts(): Promise<void> {}
  async upsertDailyCounts(): Promise<void> {}
  async unsafeClearCurrentGraphs(): Promise<void> {}
  async unsafePruneReleases(): Promise<void> {}
  async getReleaseGraphVersions(): Promise<ReadonlyMap<number, string>> { return new Map(); }
  async unsafeDeleteReleaseGraphs(): Promise<void> {}
  async upsertCurrentGraph(): Promise<void> {}
  async upsertReleaseGraph(): Promise<void> {}
  async unsafeClearMessageToolCalls(): Promise<void> {}
  async upsertMessageToolCalls(): Promise<void> {}

  coverageRows: Array<{ repo_id?: number; package: string; file_path: string; lines_total: number; lines_covered: number; lines_pct: number; statements_total: number; statements_covered: number; statements_pct: number; functions_total: number; functions_covered: number; functions_pct: number; branches_total: number; branches_covered: number; branches_pct: number; updated_at: string }> = [];
  releaseCoverageRows: Array<{ release_id?: number; package: string; file_path: string; lines_total: number; lines_covered: number; lines_pct: number; statements_total: number; statements_covered: number; statements_pct: number; functions_total: number; functions_covered: number; functions_pct: number; branches_total: number; branches_covered: number; branches_pct: number }> = [];
  codeGraphRows: Array<{ repo_id: number; graph_json: string; generated_at: string; updated_at: string }> = [];
  codeGraphCommunityRows: Array<{ repo_id: number; community_id: number; label: string; name: string; summary: string; mappings_json: string | null; stable_key: string; generated_at: string; updated_at: string }> = [];
  releaseCodeGraphRows: Array<{ release_id: number; graph_json: string; generated_at: string; updated_at: string }> = [];
  releaseCodeGraphCommunityRows: Array<{ release_id: number; community_id: number; label: string; name: string; summary: string; stable_key: string; generated_at: string; updated_at: string }> = [];

  async unsafeClearCurrentCoverage(): Promise<void> { this.coverageRows = []; }
  async upsertCurrentCoverage(rows: readonly { repo_id?: number; package: string; file_path: string; lines_total: number; lines_covered: number; lines_pct: number; statements_total: number; statements_covered: number; statements_pct: number; functions_total: number; functions_covered: number; functions_pct: number; branches_total: number; branches_covered: number; branches_pct: number; updated_at: string }[]): Promise<void> {
    this.coverageRows.push(...(rows as typeof this.coverageRows));
  }
  async unsafeClearReleaseCoverage(): Promise<void> { this.releaseCoverageRows = []; }
  async upsertReleaseCoverage(rows: readonly { release_id?: number; package: string; file_path: string; lines_total: number; lines_covered: number; lines_pct: number; statements_total: number; statements_covered: number; statements_pct: number; functions_total: number; functions_covered: number; functions_pct: number; branches_total: number; branches_covered: number; branches_pct: number }[]): Promise<void> {
    this.releaseCoverageRows.push(...(rows as typeof this.releaseCoverageRows));
  }
  async unsafeClearCurrentFileAnalysis(): Promise<void> {}
  async upsertCurrentFileAnalysis(): Promise<void> {}
  async unsafeClearCurrentFunctionAnalysis(): Promise<void> {}
  async upsertCurrentFunctionAnalysis(): Promise<void> {}
  async unsafeClearCurrentCodeGraphs(): Promise<void> { this.codeGraphRows = []; this.codeGraphCommunityRows = []; }
  async upsertCurrentCodeGraphs(rows: readonly { repo_id: number; graph_json: string; generated_at: string; updated_at: string }[]): Promise<void> {
    this.codeGraphRows.push(...(rows as typeof this.codeGraphRows));
  }
  async upsertCurrentCodeGraphCommunities(rows: readonly { repo_id: number; community_id: number; label: string; name: string; summary: string; mappings_json: string | null; stable_key: string; generated_at: string; updated_at: string }[]): Promise<void> {
    this.codeGraphCommunityRows.push(...(rows as typeof this.codeGraphCommunityRows));
  }
  async unsafeClearReleaseCodeGraphs(): Promise<void> { this.releaseCodeGraphRows = []; this.releaseCodeGraphCommunityRows = []; }
  async upsertReleaseCodeGraphs(rows: readonly { release_id: number; graph_json: string; generated_at: string; updated_at: string }[]): Promise<void> {
    this.releaseCodeGraphRows.push(...(rows as typeof this.releaseCodeGraphRows));
  }
  async upsertReleaseCodeGraphCommunities(rows: readonly { release_id: number; community_id: number; label: string; name: string; summary: string; stable_key: string; generated_at: string; updated_at: string }[]): Promise<void> {
    this.releaseCodeGraphCommunityRows.push(...(rows as typeof this.releaseCodeGraphCommunityRows));
  }

  async refreshMaterializedViews(): Promise<void> {
    // no-op (test fake)
  }
}

describe('SyncService.sync commits', () => {
  it('syncs session commits even when message sync fails for that session', async () => {
    const localDb = await createDb();
    const inner = (localDb as unknown as { ensureDb(): { run(sql: string, params?: unknown[]): void } }).ensureDb();
    // Phase H-4: sessions / activity_session_commits から repo_name 列を撤去したため、repo 帰属は repo_id で表現する。
    // repos を seed して repo_id を解決し fixture に埋める。SyncService の getSessionCommits は repos を
    // JOIN して repo_name を復元するため、Supabase ミラーへ運ぶ commit 行の repo_name は維持される。
    const repoId = (localDb as unknown as { repoIdForName(n: string): number }).repoIdForName('repo-a');
    // messageCutoff = Date.now() - 7 日 のためメッセージは「直近 7 日以内」である必要がある。
    // テスト実行時刻に依存しないよう Date.now() からの相対時刻を採用。
    const now = new Date();
    const recentIso = new Date(now.getTime() - 1 * 60 * 60 * 1000).toISOString(); // 1 時間前
    const sessionStartIso = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(); // 2 時間前
    inner.run(
      `INSERT OR IGNORE INTO activity_sessions (
        id, slug, repo_id, version, entrypoint, model, start_time, end_time,
        message_count, file_path, file_size, imported_at
      ) VALUES (?, ?, ?, '0', '', '', ?, ?, 0, '', 0, ?)`,
      ['s1', 's1', repoId, sessionStartIso, recentIso, recentIso],
    );
    inner.run(
      `INSERT OR IGNORE INTO activity_session_commits (
        session_id, repo_id, commit_hash, commit_message, author, committed_at,
        is_ai_assisted, files_changed, lines_added, lines_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, 12, 3)`,
      ['s1', repoId, 'abc123', 'fix: keep commits synced', 'Tester', recentIso],
    );
    inner.run(
      `INSERT OR IGNORE INTO activity_messages (
        uuid, session_id, type, timestamp, text_content
      ) VALUES (?, ?, 'assistant', ?, ?)`,
      ['m1', 's1', recentIso, 'large message'],
    );
    const remoteStore = new FakeRemoteStore();
    remoteStore.messageFailure = new Error('message row too large');

    const result = await new SyncService(localDb, remoteStore).sync();

    expect(result.errors).toBeGreaterThan(0);
    expect(remoteStore.commitRows).toHaveLength(1);
    // Phase H-4: getSessionCommits の JOIN activity_repos が repo_name を復元し、Supabase ミラーへ運ぶ契約を維持する。
    expect((remoteStore.commitRows[0] as { repo_name: string }).repo_name).toBe('repo-a');
    localDb.close();
  });
});

describe('SyncService.doSync coverage and code graph', () => {
  it('syncs activity_current_coverage to remote (wash-away)', async () => {
    const localDb = await createDb();
    const remoteStore = new FakeRemoteStore();
    const sync = new SyncService(localDb, remoteStore);
    await sync.sync();
    expect(remoteStore.coverageRows).toHaveLength(0);
    localDb.close();
  });

  it('sync calls unsafeClearCurrentCoverage before upsert', async () => {
    const localDb = await createDb();
    const remoteStore = new FakeRemoteStore();
    let clearCalled = false;
    const origClear = remoteStore.unsafeClearCurrentCoverage.bind(remoteStore);
    remoteStore.unsafeClearCurrentCoverage = async () => { clearCalled = true; return origClear(); };
    const sync = new SyncService(localDb, remoteStore);
    await sync.sync();
    expect(clearCalled).toBe(true);
    localDb.close();
  });

  it('syncs activity_release_coverage to remote (wash-away)', async () => {
    const localDb = await createDb();
    const remoteStore = new FakeRemoteStore();
    const sync = new SyncService(localDb, remoteStore);
    await sync.sync();
    expect(remoteStore.releaseCoverageRows).toHaveLength(0);
    localDb.close();
  });

  it('sync calls unsafeClearReleaseCoverage before upsert', async () => {
    const localDb = await createDb();
    const remoteStore = new FakeRemoteStore();
    let clearCalled = false;
    const origClear = remoteStore.unsafeClearReleaseCoverage.bind(remoteStore);
    remoteStore.unsafeClearReleaseCoverage = async () => { clearCalled = true; return origClear(); };
    const sync = new SyncService(localDb, remoteStore);
    await sync.sync();
    expect(clearCalled).toBe(true);
    localDb.close();
  });

  it('syncs activity_current_code_graphs to remote (wash-away)', async () => {
    const localDb = await createDb();
    const remoteStore = new FakeRemoteStore();
    const sync = new SyncService(localDb, remoteStore);
    await sync.sync();
    expect(remoteStore.codeGraphRows).toHaveLength(0);
    localDb.close();
  });

  it('sync calls unsafeClearCurrentCodeGraphs before upsert', async () => {
    const localDb = await createDb();
    const remoteStore = new FakeRemoteStore();
    let clearCalled = false;
    const origClear = remoteStore.unsafeClearCurrentCodeGraphs.bind(remoteStore);
    remoteStore.unsafeClearCurrentCodeGraphs = async () => { clearCalled = true; return origClear(); };
    const sync = new SyncService(localDb, remoteStore);
    await sync.sync();
    expect(clearCalled).toBe(true);
    localDb.close();
  });

  it('syncs activity_release_code_graphs to remote (wash-away)', async () => {
    const localDb = await createDb();
    const remoteStore = new FakeRemoteStore();
    const sync = new SyncService(localDb, remoteStore);
    await sync.sync();
    expect(remoteStore.releaseCodeGraphRows).toHaveLength(0);
    expect(remoteStore.releaseCodeGraphCommunityRows).toHaveLength(0);
    localDb.close();
  });

  it('sync calls unsafeClearReleaseCodeGraphs before upsert', async () => {
    const localDb = await createDb();
    const remoteStore = new FakeRemoteStore();
    let clearCalled = false;
    const origClear = remoteStore.unsafeClearReleaseCodeGraphs.bind(remoteStore);
    remoteStore.unsafeClearReleaseCodeGraphs = async () => { clearCalled = true; return origClear(); };
    const sync = new SyncService(localDb, remoteStore);
    await sync.sync();
    expect(clearCalled).toBe(true);
    localDb.close();
  });
});
