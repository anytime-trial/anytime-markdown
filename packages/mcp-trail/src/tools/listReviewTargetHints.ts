import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import { listReviewTargetHintsPage, openCaravanBookDb, noopLogger } from '@anytime-markdown/trail-caravan-book/query';
import type { ReviewTargetHint } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';
import { toLimitedResponse, type LimitedResponse } from './limitedResponse';

export const ListReviewTargetHintsInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  limit: z.number().int().positive().optional().describe('Max results (default 20)'),
});

export type ListReviewTargetHintsInput = z.infer<typeof ListReviewTargetHintsInputSchema>;

export async function handleListReviewTargetHints(input: ListReviewTargetHintsInput): Promise<LimitedResponse<ReviewTargetHint>> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  const logger = { info: noopLogger.info, error: console.error };
  try {
    return toLimitedResponse(listReviewTargetHintsPage({ db: memHandle.db, ...input, logger }), 'review_targets');
  } finally {
    memHandle.close();
  }
}
