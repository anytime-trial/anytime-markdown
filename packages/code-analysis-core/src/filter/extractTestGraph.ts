import type { Ignore } from 'ignore';
import type { TrailNode, TrailEdge } from '../model/types';
import { applyFilter, isTestPath } from './FilterConfig';

/** テストノードと、除外されていないテスト・本番ノードへ向かう辺を抽出する。 */
export function extractTestGraph(
  rawNodes: readonly TrailNode[],
  rawEdges: readonly TrailEdge[],
  exclude: Ignore,
): { nodes: TrailNode[]; edges: TrailEdge[] } {
  const nodes = rawNodes.filter(node =>
    isTestPath(node.filePath) && !node.filePath.startsWith('../') && !exclude.ignores(node.filePath),
  );
  const testIds = new Set(nodes.map(node => node.id));
  const production = applyFilter(rawNodes, [], { includeTests: false, exclude });
  const targetIds = new Set([...testIds, ...production.nodes.map(node => node.id)]);
  const edges = rawEdges.filter(edge => testIds.has(edge.source) && targetIds.has(edge.target));
  return { nodes, edges };
}
