import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { DRIFT_RESOLUTION_KINDS, resolveDrift, openCaravanBookDb, noopLogger } from '@anytime-markdown/trail-caravan-book/query';
import type { ResolveDriftResult } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';

export const ResolveDriftInputSchema = z.object({
  workspacePath: workspacePathParam,
  event_id: z.string().describe('Drift event ID to resolve'),
  resolution_note: z.string().describe('Note explaining the resolution'),
  kind: z
    .enum(DRIFT_RESOLUTION_KINDS)
    .describe('fixed = the code/spec was corrected; accepted_deviation = the drift is kept on purpose as an intentional deviation from the spec or doctrine'),
  resolved_at: z.string().optional().describe('ISO 8601 timestamp (defaults to now)'),
});

export type ResolveDriftInput = z.infer<typeof ResolveDriftInputSchema>;

export async function handleResolveDrift(input: ResolveDriftInput): Promise<ResolveDriftResult> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  const logger = { info: noopLogger.info, error: console.error };
  try {
    return resolveDrift({ db: memHandle.db, ...input, logger });
  } finally {
    memHandle.close();
  }
}
