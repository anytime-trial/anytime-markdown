import { createHash } from 'node:crypto';
import type { CaravanDbConnection } from '../../db/connection/types';
import { canonicalize } from '../../canonical/canonicalize';
import { entityId } from '../../canonical/entityId';
import type { CaravanLogger } from '../../logger';

// ── Subset of trail-activity CodeGraph types needed here ────────────────────────
// (trail-activity is not a dependency of trail-caravan-book; types are inlined to avoid
// coupling. Keep in sync with packages/trail-activity/src/codeGraph.ts.)
interface CodeGraphNode {
  readonly id: string;
  readonly label: string;
  readonly repo: string;
  readonly package: string;
  readonly fileType: 'code' | 'document';
  readonly isTest?: true;
  readonly community: number;
  readonly communityLabel: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

interface CodeGraph {
  readonly generatedAt: string;
  readonly nodes: readonly CodeGraphNode[];
}

export interface FromTrailGraphStats {
  packages_upserted: number;
  files_upserted: number;
  edges_inserted: number;
  repo_name: string;
}

/**
 * Generates a deterministic edge ID from subject, predicate, and object entity IDs.
 * Stable: same inputs always produce the same ID.
 */
function codeEdgeId(subjectId: string, predicate: string, objectId: string): string {
  return createHash('sha1')
    .update(`${subjectId}:${predicate}:${objectId}:code`)
    .digest('hex')
    .slice(0, 16);
}

/** trail.activity_current_code_graphs から graph_json を読み出してパースする。読めなければ null。 */
function loadCodeGraph(args: {
  db: CaravanDbConnection;
  repoName: string;
  logger: CaravanLogger;
}): CodeGraph | null {
  const { db, repoName, logger } = args;

  // Use prepare/bind/step instead of parameterized exec() because the
  // installTrailReadonlyGuard wraps db.exec() but drops the params argument.
  let graphJson: string | null = null;
  // Phase H-3: trail.activity_current_code_graphs から repo_name 列を撤去した。attach 済 trail スキーマの
  // repos を JOIN して repo_name → repo_id を解決し、repo_id で絞る (クロス DB JOIN)。
  const stmt = db.prepare(
    `SELECT g.graph_json FROM trail.activity_current_code_graphs g
       JOIN trail.activity_repos r ON r.repo_id = g.repo_id
      WHERE r.repo_name = ?`
  );
  try {
    const row = stmt.get(repoName);
    if (row) graphJson = row['graph_json'] as string;
  } finally {
    stmt.free?.();
  }

  if (graphJson === null) {
    logger.info(
      `[anytime-memory] fromTrailGraph: no graph found for repo_name="${repoName}"`
    );
    return null;
  }

  try {
    return JSON.parse(graphJson) as CodeGraph;
  } catch (err) {
    logger.error(
      `[anytime-memory] fromTrailGraph: failed to parse graph_json for repo_name="${repoName}"`,
      err
    );
    return null;
  }
}

/** valid_from は graph.generatedAt が妥当な日時ならそれを、そうでなければ recordedAt を使う。 */
function resolveValidFrom(graph: CodeGraph, recordedAt: string): string {
  if (typeof graph.generatedAt === 'string' && graph.generatedAt.length > 0) {
    const parsed = new Date(graph.generatedAt);
    if (!Number.isNaN(parsed.getTime())) {
      return graph.generatedAt;
    }
  }
  return recordedAt;
}

/** code ノードに現れる一意な package を Package entity として upsert し、name → entity id を返す。 */
function upsertPackageEntities(args: {
  db: CaravanDbConnection;
  codeNodes: readonly CodeGraphNode[];
  repoName: string;
  recordedAt: string;
  logger: CaravanLogger;
  stats: FromTrailGraphStats;
}): Map<string, string> {
  const { db, codeNodes, repoName, recordedAt, logger, stats } = args;

  // ── 3. Collect unique packages ───────────────────────────────────────────
  const packageNames = new Set<string>();
  for (const node of codeNodes) {
    if (node.package) {
      packageNames.add(node.package);
    }
  }

  // ── 4. Upsert Package entities ───────────────────────────────────────────
  const packageIdMap = new Map<string, string>(); // package name → entity id

  for (const pkgName of packageNames) {
    const canonName = canonicalize(pkgName);
    const eId = entityId('Package', canonName);
    packageIdMap.set(pkgName, eId);

    // Collect repo from first code node in this package for attributes_json
    const firstNodeInPkg = codeNodes.find((n) => n.package === pkgName);
    const pkgAttributes = JSON.stringify({ repo: firstNodeInPkg?.repo ?? repoName });

    try {
      db.run(
        `INSERT INTO caravan_entities
           (id, type, canonical_name, display_name,
            aliases_json, tags_json, attributes_json,
            first_seen_at, last_updated_at, recorded_at)
         VALUES (?, 'Package', ?, ?, '[]', '[]', ?, ?, ?, ?)
         ON CONFLICT(type, canonical_name) DO UPDATE SET
           last_updated_at = excluded.last_updated_at`,
        [eId, canonName, pkgName, pkgAttributes, recordedAt, recordedAt, recordedAt]
      );
      stats.packages_upserted += 1;
    } catch (err) {
      logger.error(
        `[anytime-memory] fromTrailGraph: failed to upsert Package entity name="${pkgName}"`,
        err
      );
    }
  }

  return packageIdMap;
}

/** File entity を upsert し、Package→relates_to→File edge を張る。 */
function upsertFileEntitiesAndEdges(args: {
  db: CaravanDbConnection;
  codeNodes: readonly CodeGraphNode[];
  packageIdMap: ReadonlyMap<string, string>;
  repoName: string;
  validFrom: string;
  recordedAt: string;
  logger: CaravanLogger;
  stats: FromTrailGraphStats;
}): void {
  const { db, codeNodes, packageIdMap, repoName, validFrom, recordedAt, logger, stats } = args;
  const sourceRef = `activity_current_code_graphs#${repoName}`;

  for (const node of codeNodes) {
    const fileCanonName = canonicalize(node.id);
    const fileEId = entityId('File', fileCanonName);
    const fileAttributes = JSON.stringify({ repo: node.repo, package: node.package, label: node.label });

    try {
      db.run(
        `INSERT INTO caravan_entities
           (id, type, canonical_name, display_name,
            aliases_json, tags_json, attributes_json,
            first_seen_at, last_updated_at, recorded_at)
         VALUES (?, 'File', ?, ?, '[]', '[]', ?, ?, ?, ?)
         ON CONFLICT(type, canonical_name) DO UPDATE SET
           last_updated_at = excluded.last_updated_at`,
        [fileEId, fileCanonName, node.id, fileAttributes, recordedAt, recordedAt, recordedAt]
      );
      stats.files_upserted += 1;
    } catch (err) {
      logger.error(`[anytime-memory] fromTrailGraph: failed to upsert File entity id="${node.id}"`, err);
      continue;
    }

    if (!node.package) continue;

    const pkgEId = packageIdMap.get(node.package);
    if (pkgEId === undefined) {
      logger.error(
        `[anytime-memory] fromTrailGraph: package entity not found for package="${node.package}" file="${node.id}"`
      );
      continue;
    }

    try {
      db.run(
        `INSERT INTO caravan_edges
           (id, subject_entity_id, predicate, object_entity_id,
            valid_from, recorded_at, source_type, source_ref,
            confidence, confidence_label, modality)
         VALUES (?, ?, 'relates_to', ?, ?, ?, 'code', ?, 1.0, 'EXTRACTED', 'asserted')
         ON CONFLICT(id) DO NOTHING`,
        [codeEdgeId(pkgEId, 'relates_to', fileEId), pkgEId, fileEId, validFrom, recordedAt, sourceRef]
      );
      stats.edges_inserted += 1;
    } catch (err) {
      logger.error(
        `[anytime-memory] fromTrailGraph: failed to insert edge pkg="${node.package}" → file="${node.id}"`,
        err
      );
    }
  }
}

/**
 * Reads `trail.activity_current_code_graphs` for a given repo and upserts
 * Package / File entities plus Package→relates_to→File edges into
 * the caravan-book DB.
 *
 * Idempotent: re-running with the same graph_json does not change row counts.
 */
export function fromTrailGraph(opts: {
  db: CaravanDbConnection;
  repoName: string;
  recordedAt: string;
  logger: CaravanLogger;
}): FromTrailGraphStats {
  const { db, repoName, recordedAt, logger } = opts;

  const stats: FromTrailGraphStats = {
    packages_upserted: 0,
    files_upserted: 0,
    edges_inserted: 0,
    repo_name: repoName,
  };

  // ── 1. Read graph_json from trail.activity_current_code_graphs ────────────────────
  const graph = loadCodeGraph({ db, repoName, logger });
  if (graph === null) {
    return stats;
  }

  const codeNodes = graph.nodes.filter(
    (n: CodeGraphNode) => n.fileType === 'code' && !n.isTest
  );

  if (codeNodes.length === 0) {
    logger.info(
      `[anytime-memory] fromTrailGraph: no code nodes found for repo_name="${repoName}"`
    );
    return stats;
  }

  // ── 2. Determine valid_from: graph.generatedAt if valid, else recordedAt ──
  const validFrom = resolveValidFrom(graph, recordedAt);

  // ── 3-4. Collect unique packages / upsert Package entities ───────────────
  const packageIdMap = upsertPackageEntities({
    db, codeNodes, repoName, recordedAt, logger, stats,
  });

  // ── 5. Upsert File entities and insert Package→relates_to→File edges ─────
  upsertFileEntitiesAndEdges({
    db, codeNodes, packageIdMap, repoName, validFrom, recordedAt, logger, stats,
  });

  logger.info(
    `[anytime-memory] fromTrailGraph: repo="${repoName}" packages=${stats.packages_upserted} ` +
      `files=${stats.files_upserted} edges=${stats.edges_inserted}`
  );

  return stats;
}
