import type { UsageLimitRow } from './parseClaudeUsage';

export interface ClaudeUsageSnapshot {
  readonly version: 1;
  readonly rows: readonly UsageLimitRow[];
  /** UTC ISO 8601 */
  readonly fetchedAt: string;
  /** UTC ISO 8601 */
  readonly backoffUntil: string | null;
  readonly failureCount: number;
}
