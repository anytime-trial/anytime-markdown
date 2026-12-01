import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import {
  DEFAULT_RECURRING_BUGS_LIMIT,
  listRecurringBugs,
  openCaravanBookDb,
  truncationReasons,
} from '@anytime-markdown/trail-caravan-book/query';
import type { RecurringBugGroup } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';
import type { LimitedResponse } from './limitedResponse';

export const ListRecurringBugsInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  package: z.string().min(1).optional().describe('Filter by package name. One of package, file_path or caused_by_entity_id is required'),
  file_path: z.string().min(1).optional().describe('Filter by file path'),
  caused_by_entity_id: z.string().min(1).optional().describe('Filter by root cause entity ID'),
  windowDays: z.number().optional().describe('Time window in days (default 90)'),
  minCount: z.number().optional().describe('Minimum occurrence count (default 2)'),
  limit: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(`Max bug fixes listed per group (default ${DEFAULT_RECURRING_BUGS_LIMIT}); bug_count keeps the full count`),
});

export type ListRecurringBugsInput = z.infer<typeof ListRecurringBugsInputSchema>;

/**
 * グループ内の bugs を limit で切ったら truncated_by_limit で申告する（FR-21・FR-23）。
 * 条件なしの呼び出しは例外（以前は黙って空を返し「再発なし」と区別できなかった）
 */
export async function handleListRecurringBugs(input: ListRecurringBugsInput): Promise<LimitedResponse<RecurringBugGroup>> {
  if (input.package == null && input.file_path == null && input.caused_by_entity_id == null) {
    throw new Error('list_recurring_bugs requires one of package, file_path or caused_by_entity_id');
  }
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  try {
    const groups = listRecurringBugs({ db: memHandle.db, ...input });
    const returned = groups.reduce((n, g) => n + g.bugs.length, 0);
    const total = groups.reduce((n, g) => n + g.bug_count, 0);
    const incomplete = truncationReasons('bug_fixes', returned, total);
    return incomplete.length > 0 ? { items: groups, incomplete } : { items: groups };
  } finally {
    memHandle.close();
  }
}
