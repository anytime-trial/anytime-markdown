import type { Database } from 'better-sqlite3';
import { all, get, run } from './sqlJsUtil';

/**
 * repo_name から repo_id を引く。未登録の名前はエラーにし、activity_repos へ行を作らない（FR-10）。
 * 以前は未登録なら upsert していたため、推測や誤記の名前が新しい repo として永続化され、
 * 本来の repo の要約は更新されないまま残っていた。repo の登録はコード解析（TrailDataServer）の責務。
 */
function requireRepoId(db: Database, repoName: string): number {
  const row = get<{ repo_id: number }>(db, 'SELECT repo_id FROM activity_repos WHERE repo_name = ?', [repoName]);
  if (row === undefined) {
    throw new Error(`Unknown repo: ${repoName} (not in activity_repos; pass an existing repoName or run code analysis first)`);
  }
  return Number(row.repo_id);
}

export function upsertCommunitySummariesDirect(
  db: Database,
  repoName: string,
  rows: ReadonlyArray<{ communityId: number; name: string; summary: string; generatedBy?: string }>,
): { updated: number } {
  // K5: 要約の書き手の列。TrailDatabase と同じく、無ければ書き込みの前に足す（NULL 許容の純追加）
  const cols = all<{ name: string }>(db, 'PRAGMA table_info(activity_current_code_graph_communities)');
  if (!cols.some((c) => c.name === 'summary_generated_by')) {
    run(db, 'ALTER TABLE activity_current_code_graph_communities ADD COLUMN summary_generated_by TEXT');
  }
  // Phase H-3: activity_current_code_graph_communities から repo_name 列を撤去した。INSERT 列から repo_name を
  // 除き、UPDATE / INSERT の repo フィルタ・PK は requireRepoId で解決した repo_id = ? で行う。
  const repoId = requireRepoId(db, repoName);
  let updated = 0;
  for (const row of rows) {
    const result = run(
      db,
      // 書き手を示さない上書きは NULL にする（前の書き手を新しい要約に付けたままにしない）
      `UPDATE activity_current_code_graph_communities SET name = ?, summary = ?, summary_generated_by = ?, updated_at = datetime('now') WHERE repo_id = ? AND community_id = ?`,
      [row.name, row.summary, row.generatedBy ?? null, repoId, row.communityId],
    );
    if (result.changes === 0) {
      run(
        db,
        `INSERT INTO activity_current_code_graph_communities (repo_id, community_id, label, name, summary, summary_generated_by, generated_at, updated_at) VALUES (?, ?, '', ?, ?, ?, datetime('now'), datetime('now'))`,
        [repoId, row.communityId, row.name, row.summary, row.generatedBy ?? null],
      );
    } else {
      updated++;
    }
  }
  return { updated };
}

export function upsertCommunityMappingsDirect(
  db: Database,
  repoName: string,
  rows: ReadonlyArray<{
    communityId: number;
    mappings: ReadonlyArray<{ elementId: string; elementType: string; role: 'primary' | 'secondary' | 'dependency' }>;
  }>,
): { updated: number; inserted: number } {
  // Ensure mappings_json column exists
  const cols = all<{ name: string }>(db, 'PRAGMA table_info(activity_current_code_graph_communities)');
  const hasMappingsJson = cols.some((c) => c.name === 'mappings_json');
  if (!hasMappingsJson) {
    run(db, 'ALTER TABLE activity_current_code_graph_communities ADD COLUMN mappings_json TEXT');
  }

  // Phase H-3: activity_current_code_graph_communities から repo_name 列を撤去した。INSERT 列から repo_name を
  // 除き、UPDATE / INSERT の repo フィルタ・PK は requireRepoId で解決した repo_id = ? で行う。
  const repoId = requireRepoId(db, repoName);
  let updated = 0;
  let inserted = 0;
  for (const row of rows) {
    const mappingsJson = JSON.stringify(row.mappings);
    const result = run(
      db,
      `UPDATE activity_current_code_graph_communities SET mappings_json = ?, updated_at = datetime('now') WHERE repo_id = ? AND community_id = ?`,
      [mappingsJson, repoId, row.communityId],
    );
    if (result.changes === 0) {
      run(
        db,
        `INSERT INTO activity_current_code_graph_communities (repo_id, community_id, label, name, summary, mappings_json, generated_at, updated_at) VALUES (?, ?, '', '', '', ?, datetime('now'), datetime('now'))`,
        [repoId, row.communityId, mappingsJson],
      );
      inserted++;
    } else {
      updated++;
    }
  }
  return { updated, inserted };
}
