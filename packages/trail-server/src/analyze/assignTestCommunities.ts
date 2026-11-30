import type { ClusterResult } from './GraphClusterer';

/** テストの出辺が指す本番 community の多数決。同票は小さい番号、対象なしは専用 community。 */
export function assignTestCommunities(
  testIds: readonly string[],
  edges: readonly { readonly source: string; readonly target: string }[],
  productionCommunities: Readonly<Record<string, number>>,
): ClusterResult {
  const votes = new Map(testIds.map(id => [id, new Map<number, number>()]));
  for (const { source, target } of edges) {
    const bucket = votes.get(source);
    if (!bucket || !Object.hasOwn(productionCommunities, target)) continue;
    const cid = productionCommunities[target];
    bucket.set(cid, (bucket.get(cid) ?? 0) + 1);
  }
  const fallback = Object.values(productionCommunities).reduce((max, cid) => Math.max(max, cid), -1) + 1;
  const communities: Record<string, number> = {};
  const labels: Record<number, string> = {};
  for (const [id, bucket] of votes) {
    let selected = fallback;
    let count = 0;
    for (const [cid, n] of bucket) {
      if (n > count || (n === count && cid < selected)) {
        selected = cid;
        count = n;
      }
    }
    communities[id] = selected;
    if (count === 0) labels[fallback] = 'tests';
  }
  return { communities, labels };
}
