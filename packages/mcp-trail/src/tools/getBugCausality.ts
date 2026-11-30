import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import { getBugCausalityPage, openCaravanBookDb, truncationReasons } from '@anytime-markdown/trail-caravan-book/query';
import type { GetBugCausalityResult, IncompleteReason } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';

export const GetBugCausalityInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  query: z.string().optional().describe('Symptom keywords matched against fix subjects and Bug names (AND of tokens)'),
  commit_sha: z.string().optional().describe('Fix commit SHA (prefix match)'),
  file_path: z.string().optional().describe('File path matched against the affected files of each fix'),
  limit: z.number().int().positive().optional().describe('Max causality cards (default 3)'),
});

export type GetBugCausalityToolInput = z.infer<typeof GetBugCausalityInputSchema>;

export async function handleGetBugCausality(input: GetBugCausalityToolInput): Promise<GetBugCausalityResult & { incomplete?: IncompleteReason[] }> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  try {
    const { total, ...result } = getBugCausalityPage(memHandle.db, {
      query: input.query,
      commit_sha: input.commit_sha,
      file_path: input.file_path,
      limit: input.limit,
      exclude_trust: input.exclude_trust,
    });
    // 打ち切ったときだけ incomplete を付ける（server 層が meta.incomplete へ移す。FR-21）
    const incomplete = truncationReasons('bug_fixes', result.cards.length, total);
    return incomplete.length > 0 ? { ...result, incomplete } : result;
  } finally {
    memHandle.close();
  }
}
