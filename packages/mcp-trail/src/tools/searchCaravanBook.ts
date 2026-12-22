import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import {
  hybridSearchCaravanBook,
  openCaravanBookDb,
  shapeSearchResponse,
  fetchEntityAliases,
} from '@anytime-markdown/trail-caravan-book/query';
import type { ShapedSearchResult } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';

export const SearchCaravanBookInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  query: z.string().describe('Search query'),
  entity_types: z.array(z.string()).optional().describe('Filter by entity types'),
  since: z.string().optional().describe('ISO 8601 date filter'),
  limit: z.number().optional().describe('Max results (default 20)'),
  hops: z.number().optional().describe('Graph traversal hops (0 or 1)'),
  detail: z
    .enum(['compact', 'normal', 'full'])
    .optional()
    .describe(
      'Response tiering (default compact): compact = one-line entities + aggregated edges + trimmed episodes; normal = untrimmed; full = normal + aliases and more episodes. Drill down by id afterwards',
    ),
});

export type SearchCaravanBookInput = z.infer<typeof SearchCaravanBookInputSchema>;

export async function handleSearchCaravanBook(input: SearchCaravanBookInput): Promise<ShapedSearchResult> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));

  try {
    const limit = input.limit ?? 20;
    // 既定 compact（spec §7.5）。消費者は AI エージェントのみで固定パーサは無い
    // ため、応答形状の互換より予算内の有効情報密度を優先する。
    const detail = input.detail ?? 'compact';
    const result = hybridSearchCaravanBook({
      db: memHandle.db,
      input: {
        ...input,
        final_limit: limit,
        bm25_limit: Math.max(30, limit),
        episodes_per_entity: detail === 'full' ? 5 : 3,
      },
    });
    const aliases =
      detail === 'full' ? fetchEntityAliases(memHandle.db, result.entities.map((e) => e.id)) : undefined;
    return shapeSearchResponse(result, detail, aliases);
  } finally {
    memHandle.close();
  }
}
