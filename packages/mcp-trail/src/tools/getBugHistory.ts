import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import { getBugHistoryPage, openCaravanBookDb, noopLogger } from '@anytime-markdown/trail-caravan-book/query';
import type { BugHistoryEntry } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';
import { toLimitedResponse, type LimitedResponse } from './limitedResponse';

export const GetBugHistoryInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  package: z.string().optional().describe('Filter by package name'),
  file_path: z.string().optional().describe('Filter by file path'),
  category: z.string().optional().describe('Filter by bug category'),
  limit: z.number().int().positive().optional().describe('Max results (default 20)'),
});

export type GetBugHistoryInput = z.infer<typeof GetBugHistoryInputSchema>;

export async function handleGetBugHistory(input: GetBugHistoryInput): Promise<LimitedResponse<BugHistoryEntry>> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  const logger = { info: noopLogger.info, error: console.error };
  try {
    return toLimitedResponse(getBugHistoryPage({ db: memHandle.db, ...input, logger }), 'bug_fixes');
  } finally {
    memHandle.close();
  }
}
