import type { Database } from 'better-sqlite3';
import { all, get, run } from './sqlJsUtil';

function genId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * repo_name から repo_id を引く。未登録の名前はエラーにし、activity_repos へ行を作らない（FR-10）。
 * 以前は未登録なら upsert していたため、推測や誤記の名前が新しい repo として永続化され、
 * 本来の repo の要約は更新されないまま残っていた。repo の登録はコード解析（TrailDataServer）の責務。
 * Phase H-2: c4_manual_* から repo_name 列を撤去した。UPDATE / DELETE の repo フィルタは repo_id = ? で行う。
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

export function addElementDirect(
  db: Database,
  repoName: string,
  body: {
    type: string;
    name: string;
    external: boolean;
    parentId: string | null;
    description?: string;
    serviceType?: string;
  },
): { id: string } {
  const elementId = genId('man');
  const repoId = requireRepoId(db, repoName);
  run(
    db,
    `INSERT INTO activity_c4_manual_elements (repo_id, element_id, type, name, description, external, parent_id, service_type, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    [
      repoId,
      elementId,
      body.type,
      body.name,
      body.description ?? null,
      body.external ? 1 : 0,
      body.parentId,
      body.serviceType ?? null,
    ],
  );
  return { id: elementId };
}

export function updateElementDirect(
  db: Database,
  repoName: string,
  id: string,
  changes: { name?: string; description?: string; external?: boolean; serviceType?: string },
): void {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (changes.name !== undefined) {
    sets.push('name = ?');
    params.push(changes.name);
  }
  if (changes.description !== undefined) {
    sets.push('description = ?');
    params.push(changes.description);
  }
  if (changes.external !== undefined) {
    sets.push('external = ?');
    params.push(changes.external ? 1 : 0);
  }
  if (changes.serviceType !== undefined) {
    sets.push('service_type = ?');
    params.push(changes.serviceType);
  }
  if (sets.length === 0) return;
  sets.push("updated_at = datetime('now')");
  // Phase H-2: repo_name 列は撤去済。repo フィルタは repo_id = ? で行う。
  const repoId = requireRepoId(db, repoName);
  run(
    db,
    `UPDATE activity_c4_manual_elements SET ${sets.join(', ')} WHERE repo_id = ? AND element_id = ?`,
    [...params, repoId, id],
  );
}

export function removeElementDirect(db: Database, repoName: string, id: string): void {
  // Phase H-2: repo_name 列は撤去済。repo フィルタは repo_id = ? で行う。
  const repoId = requireRepoId(db, repoName);
  run(
    db,
    `DELETE FROM activity_c4_manual_relationships WHERE repo_id = ? AND (from_id = ? OR to_id = ?)`,
    [repoId, id, id],
  );
  run(db, `DELETE FROM activity_c4_manual_elements WHERE repo_id = ? AND element_id = ?`, [repoId, id]);
}

export function addGroupDirect(
  db: Database,
  repoName: string,
  body: { memberIds: ReadonlyArray<string>; label?: string },
): { id: string } {
  const groupId = genId('grp');
  const repoId = requireRepoId(db, repoName);
  run(
    db,
    `INSERT INTO activity_c4_manual_groups (repo_id, group_id, member_ids, label, updated_at) VALUES (?, ?, ?, ?, datetime('now'))`,
    [repoId, groupId, JSON.stringify(body.memberIds), body.label ?? ''],
  );
  return { id: groupId };
}

export function updateGroupDirect(
  db: Database,
  repoName: string,
  id: string,
  body: { memberIds?: ReadonlyArray<string>; label?: string | null },
): void {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (body.memberIds !== undefined) {
    sets.push('member_ids = ?');
    params.push(JSON.stringify(body.memberIds));
  }
  if ('label' in body) {
    sets.push('label = ?');
    params.push(body.label);
  }
  if (sets.length === 0) return;
  sets.push("updated_at = datetime('now')");
  // Phase H-2: repo_name 列は撤去済。repo フィルタは repo_id = ? で行う。
  const repoId = requireRepoId(db, repoName);
  run(
    db,
    `UPDATE activity_c4_manual_groups SET ${sets.join(', ')} WHERE repo_id = ? AND group_id = ?`,
    [...params, repoId, id],
  );
}

export function removeGroupDirect(db: Database, repoName: string, id: string): void {
  // Phase H-2: repo_name 列は撤去済。repo フィルタは repo_id = ? で行う。
  const repoId = requireRepoId(db, repoName);
  run(db, `DELETE FROM activity_c4_manual_groups WHERE repo_id = ? AND group_id = ?`, [repoId, id]);
}

export function addRelationshipDirect(
  db: Database,
  repoName: string,
  body: { fromId: string; toId: string; label?: string; technology?: string },
): { id: string } {
  const relId = genId('rel');
  const repoId = requireRepoId(db, repoName);
  run(
    db,
    `INSERT INTO activity_c4_manual_relationships (repo_id, rel_id, from_id, to_id, label, technology, updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
    [repoId, relId, body.fromId, body.toId, body.label ?? null, body.technology ?? null],
  );
  return { id: relId };
}

export function removeRelationshipDirect(db: Database, repoName: string, id: string): void {
  // Phase H-2: repo_name 列は撤去済。repo フィルタは repo_id = ? で行う。
  const repoId = requireRepoId(db, repoName);
  run(db, `DELETE FROM activity_c4_manual_relationships WHERE repo_id = ? AND rel_id = ?`, [repoId, id]);
}
