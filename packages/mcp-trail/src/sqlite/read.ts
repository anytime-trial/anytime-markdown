import type { Database } from 'better-sqlite3';
import type { C4Model } from '@anytime-markdown/trail-activity';
import { codeGraphToC4 } from '@anytime-markdown/trail-activity';
import { all, get } from './sqlJsUtil';

/**
 * read の repo フィルタは repo_id = ? で行う。read は副作用を避けるため repos へ upsert せず参照のみする。未登録の repo は -1 (どの行にも
 * マッチしない sentinel) を返し、空結果を返させる。
 */
function lookupRepoId(db: Database, repoName: string): number {
  const row = get<{ repo_id: number }>(db, 'SELECT repo_id FROM activity_repos WHERE repo_name = ?', [repoName]);
  return row ? Number(row.repo_id) : -1;
}

// activity_current_code_graphs.graph_json は trail-activity の StoredCodeGraph 形式。
// import 時の型衝突を避けるため runtime はそのまま JSON.parse、型は構造のみ参照。
interface StoredCodeGraphJson {
  generatedAt: string;
  repositories: Array<{ id: string; label: string; path: string }>;
  nodes: Array<{
    id: string;
    label: string;
    repo: string;
    package: string;
    fileType: 'code' | 'document';
    community: number;
    communityLabel: string;
    x: number;
    y: number;
    size: number;
  }>;
  edges: Array<{ source: string; target: string; confidence: 'EXTRACTED' | 'INFERRED' | 'AMBIGUOUS'; confidence_score: number; crossRepo: boolean }>;
  godNodes: ReadonlyArray<string>;
}

export interface ListedElement {
  id: string;
  type: string;
  name: string;
  external?: boolean;
}

export interface CommunityRow {
  communityId: number;
  label: string;
  name: string;
  summary: string;
  mappingsJson: string | null;
  /**
   * コミュニティ内ノード ID 集合のコンテンツハッシュ。
   * 古いスキーマ（stable_key 列未追加）の DB では空文字を返す。
   * 詳細は `@anytime-markdown/trail-activity/codeGraph` の computeStableKey 参照。
   */
  stableKey: string;
  /** 要約の書き手（K5）。不明・列の無い旧 DB は null。HTTP 経路の client.ts CommunityRow と同じ形 */
  summaryGeneratedBy: string | null;
}

interface GraphRow {
  graph_json: string;
}

interface CommunityRowRaw {
  community_id: number;
  label: string;
  name: string;
  summary: string;
  mappings_json?: string | null;
  stable_key?: string | null;
  summary_generated_by?: string | null;
}

export function getC4ModelDirect(db: Database, repoName: string): { model: C4Model } {
  // Phase H-3: repo_name 列は撤去済。repo フィルタは repo_id = ? で行う (read は upsert しない)。
  const repoId = lookupRepoId(db, repoName);

  const graphRow = get<GraphRow>(
    db,
    'SELECT graph_json FROM activity_current_code_graphs WHERE repo_id = ?',
    [repoId],
  );

  const base: C4Model = graphRow
    ? codeGraphToC4(JSON.parse(graphRow.graph_json) as StoredCodeGraphJson)
    : { level: 'container', elements: [], relationships: [] };

  return { model: base };
}

export function listElementsDirect(db: Database, repoName: string): ListedElement[] {
  const { model } = getC4ModelDirect(db, repoName);
  return model.elements.map((el) => {
    const item: ListedElement = { id: el.id, type: el.type, name: el.name };
    if (el.external === true) item.external = true;
    return item;
  });
}

export function listCommunitiesDirect(db: Database, repoName: string): { communities: CommunityRow[] } {
  // Phase H-3: repo_name 列は撤去済。repo フィルタは repo_id = ? で行う (read は upsert しない)。
  const repoId = lookupRepoId(db, repoName);
  // 後から ALTER で足した列（mappings_json / stable_key / summary_generated_by）は古い DB に無い。
  // 列ごとに有無を見て SELECT を組む。以前は SELECT の失敗を try で受けて段階的に落としていたが、
  // 列が増えるたびに段が増え、無関係な失敗（DB ロック等）まで「列が無い」として握りつぶしていた
  const present = new Set(
    all<{ name: string }>(db, 'PRAGMA table_info(activity_current_code_graph_communities)').map((c) => c.name),
  );
  const optionalColumns = ['mappings_json', 'stable_key', 'summary_generated_by'].filter((c) => present.has(c));
  const rows = all<CommunityRowRaw>(
    db,
    `SELECT ${['community_id', 'label', 'name', 'summary', ...optionalColumns].join(', ')}
       FROM activity_current_code_graph_communities WHERE repo_id = ? ORDER BY community_id`,
    [repoId],
  );

  const communities: CommunityRow[] = rows.map((row) => ({
    communityId: row.community_id,
    label: row.label,
    name: row.name,
    summary: row.summary,
    mappingsJson: row.mappings_json ?? null,
    stableKey: row.stable_key ?? '',
    summaryGeneratedBy: row.summary_generated_by ?? null,
  }));

  return { communities };
}

export interface ProjectedCommunityNode {
  id: string;
  label: string;
  package: string;
}

export interface CommunityNodes {
  communityId: number;
  nodes: ProjectedCommunityNode[];
}

export function listCommunityNodesDirect(
  db: Database,
  repoName: string,
): { communities: CommunityNodes[] } {
  // Phase H-3: repo_name 列は撤去済。repo フィルタは repo_id = ? で行う (read は upsert しない)。
  const repoId = lookupRepoId(db, repoName);
  const row = get<GraphRow>(
    db,
    'SELECT graph_json FROM activity_current_code_graphs WHERE repo_id = ?',
    [repoId],
  );
  if (!row) return { communities: [] };

  const graph = JSON.parse(row.graph_json) as StoredCodeGraphJson;
  const byCommunity = new Map<number, ProjectedCommunityNode[]>();
  for (const n of graph.nodes ?? []) {
    const arr = byCommunity.get(n.community) ?? [];
    arr.push({
      id: n.id,
      label: n.label,
      package: n.package ?? '',
    });
    byCommunity.set(n.community, arr);
  }

  const communities: CommunityNodes[] = [...byCommunity.entries()]
    .sort(([a], [b]) => a - b)
    .map(([communityId, nodes]) => ({
      communityId,
      nodes: nodes.toSorted((a, b) => a.id.localeCompare(b.id)),
    }));

  return { communities };
}
