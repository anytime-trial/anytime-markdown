import type { JudgmentLogEmergencyReason } from '@anytime-markdown/trail-caravan-book';
import type { EmergencyEvent } from '@anytime-markdown/trail-activity';

import { withJudgmentLogReasons } from '../emergencyReasons';

const base: EmergencyEvent = {
  id: 1,
  occurredAt: '2026-12-21T03:00:10.000Z',
  event: 'rollback_executed',
  reason: '',
  actor: 'human',
  sessionId: null,
  detailJson: '{}',
};

const logReason = (over: Partial<JudgmentLogEmergencyReason> = {}): JudgmentLogEmergencyReason => ({
  event: 'rollback_executed',
  occurredAt: '2026-12-21T03:00:00.000Z',
  reason: '暴走したので戻す',
  sessionId: 'sess-1',
  sourcePath: '/docs/records/tasks/TASK-20261221-x/log.md',
  lineNo: 12,
  ...over,
});

describe('withJudgmentLogReasons (spec 31.trail/24 FR-JL-11)', () => {
  it('fills the reason from log.md and marks the source', () => {
    const [e] = withJudgmentLogReasons([base], [logReason()]);
    expect(e).toMatchObject({ reason: '暴走したので戻す', reasonSource: 'judgment_log', reasonSourcePath: logReason().sourcePath });
  });

  it('leaves the reason empty with source null when log.md has no matching entry', () => {
    const [e] = withJudgmentLogReasons([base], [logReason({ event: 'kill_switch_on' })]);
    expect(e).toMatchObject({ reason: '', reasonSource: null, reasonSourcePath: null });
  });

  it('keeps a machine-recorded reason when log.md has none', () => {
    const [e] = withJudgmentLogReasons([{ ...base, event: 'anomaly_detected', reason: 'loop detected' }], []);
    expect(e).toMatchObject({ reason: 'loop detected', reasonSource: 'event' });
  });

  it('prefers log.md over the recorded reason (log.md is the source of truth for reasons)', () => {
    const [e] = withJudgmentLogReasons([{ ...base, reason: 'old typed reason' }], [logReason()]);
    expect(e).toMatchObject({ reason: '暴走したので戻す', reasonSource: 'judgment_log' });
  });

  it('treats a whitespace-only recorded reason as missing', () => {
    const [e] = withJudgmentLogReasons([{ ...base, reason: '  ' }], []);
    expect(e).toMatchObject({ reason: '', reasonSource: null });
  });
});
