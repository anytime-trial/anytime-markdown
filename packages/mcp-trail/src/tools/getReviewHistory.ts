import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import { getReviewHistoryPage, openCaravanBookDb, noopLogger } from '@anytime-markdown/trail-caravan-book/query';
import type { ReviewHistoryEntry } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';
import { toLimitedResponse, type LimitedResponse } from './limitedResponse';

export const GetReviewHistoryInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  target_file_path: z.string().optional().describe('Filter by file path'),
  package: z
    .string()
    .min(1)
    .optional()
    .describe('Filter by package directory name: findings whose target_file_path starts with packages/<package>/ (e.g. "mcp-trail", not a scoped npm name). Findings without a path are excluded'),
  category: z.string().optional().describe('Filter by finding category'),
  include_precedes_bugs: z.boolean().optional().describe('Include bug entity IDs linked via precedes edges'),
  limit: z.number().int().positive().optional().describe('Max finding rows to read (default 20); reviews are grouped from those rows, so fewer reviews may come back'),
});

export type GetReviewHistoryInput = z.infer<typeof GetReviewHistoryInputSchema>;

export async function handleGetReviewHistory(input: GetReviewHistoryInput): Promise<LimitedResponse<ReviewHistoryEntry>> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  const logger = { info: noopLogger.info, error: console.error };
  try {
    const page = getReviewHistoryPage({ db: memHandle.db, ...input, logger });
    // 上限は指摘の行に掛かるため、打ち切りも指摘の行数で申告する
    return toLimitedResponse(page, 'review_findings', page.returned);
  } finally {
    memHandle.close();
  }
}
