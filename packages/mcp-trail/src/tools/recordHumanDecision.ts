import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { resolveCaravanDbPathForWrite, resolveWorkspacePath } from '../dbPath';
import { openCaravanDb } from '../sqlite/openDb';
import {
  ensureAndMigrateDoctrineJudgments,
  recordHumanDecisionDirect,
  type HumanDecisionResult,
} from '../sqlite/doctrineJudgments';

export const RecordHumanDecisionInputSchema = z.object({
  id: z
    .number()
    .int()
    .optional()
    .describe('Judgment record ID returned by record_doctrine_judgment (preferred lookup key)'),
  session_id: z.string().min(1).optional().describe('Session ID used when the judgment was recorded (required with subject when id is omitted)'),
  subject: z.string().min(1).optional().describe('Subject key used when the judgment was recorded (required with session_id when id is omitted)'),
  decision: z
    .enum(['approve', 'reject', 'modified'])
    .describe("Human's actual decision (modified = approved with changes / conditions)"),
  reason: z
    .string()
    .min(1)
    .optional()
    .describe("Why the human decided this way, in their words (optional; stored so the decision can be reproduced, FR-40)"),
  premises: z
    .array(z.string().min(1))
    .optional()
    .describe('Premises the human relied on (optional). Omitting reason/premises stores NULL, not the previous values'),
  decided_at: z.string().optional().describe('ISO 8601 timestamp (defaults to now)'),
  workspacePath: workspacePathParam,
});

export type RecordHumanDecisionInput = z.infer<typeof RecordHumanDecisionInputSchema>;

export async function handleRecordHumanDecision(
  input: RecordHumanDecisionInput,
): Promise<HumanDecisionResult> {
  if (input.id === undefined && (input.session_id === undefined || input.subject === undefined)) {
    throw new Error('record_human_decision requires id or (session_id + subject)');
  }
  // 既存 MCP ルート (buildRouteOpts) と同じ入口: 引数 > TRAIL_WORKSPACE_PATH > cwd
  const workspacePath = resolveWorkspacePath(input.workspacePath).path;
  // 保存先は caravan-book.db（2026-08-07 に activity.db から移設。旧テーブルは遅延移行で回収）
  const dbPath = resolveCaravanDbPathForWrite({ workspacePath });
  const opened = await openCaravanDb(dbPath, 'readwrite');
  try {
    ensureAndMigrateDoctrineJudgments(opened.db, dbPath);
    const result = recordHumanDecisionDirect(opened.db, {
      ...(input.id === undefined ? {} : { id: input.id }),
      ...(input.session_id === undefined ? {} : { sessionId: input.session_id }),
      ...(input.subject === undefined ? {} : { subject: input.subject }),
      decision: input.decision,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(input.premises === undefined ? {} : { premises: input.premises }),
      ...(input.decided_at === undefined ? {} : { decidedAt: input.decided_at }),
    });
    opened.save();
    return result;
  } finally {
    opened.close();
  }
}
