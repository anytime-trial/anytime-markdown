import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import { listUnaddressedReviewFindingsPage, openCaravanBookDb, noopLogger } from '@anytime-markdown/trail-caravan-book/query';
import type { UnaddressedReviewFinding } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';
import { toLimitedResponse, type LimitedResponse } from './limitedResponse';

export const ListUnaddressedReviewFindingsInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  severity: z.string().optional().describe('Filter by severity (info, warn, error)'),
  daysSinceMin: z.number().optional().describe('Only findings recorded at least N days ago'),
  target_file_path: z.string().optional().describe('Filter by file path'),
  category: z.string().optional().describe('Filter by category'),
  checklist_ref: z.string().optional().describe("Filter by checklist ref ('§14' etc., or 'none' = チェックリスト該当章なし)"),
  limit: z.number().int().positive().optional().describe('Max results (default 50)'),
});

export type ListUnaddressedReviewFindingsInput = z.infer<typeof ListUnaddressedReviewFindingsInputSchema>;

export async function handleListUnaddressedReviewFindings(
  input: ListUnaddressedReviewFindingsInput,
): Promise<LimitedResponse<UnaddressedReviewFinding>> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  const logger = { info: noopLogger.info, error: console.error };
  try {
    return toLimitedResponse(listUnaddressedReviewFindingsPage({ db: memHandle.db, ...input, logger }), 'review_findings');
  } finally {
    memHandle.close();
  }
}
