import { matchEmergencyReason } from '@anytime-markdown/trail-caravan-book';
import type { JudgmentLogEmergencyReason } from '@anytime-markdown/trail-caravan-book';
import type { EmergencyEvent } from '@anytime-markdown/trail-activity';

/**
 * 理由の出所。'judgment_log' はタスクの log.md の `緊急操作`、'event' は記録時に入った理由
 * （ループ検知など機械が付けたもの）、null は理由が無い（viewer は「理由未記入」と出す）。
 */
export type EmergencyReasonSource = 'judgment_log' | 'event' | null;

export interface EmergencyEventWithReason extends EmergencyEvent {
  readonly reasonSource: EmergencyReasonSource;
  /** reasonSource が 'judgment_log' のときの log.md のパス */
  readonly reasonSourcePath: string | null;
}

/**
 * 緊急イベントへ log.md の理由を突き合わせる（spec 31.trail/24 FR-JL-11）。
 *
 * log.md を優先する。理由の正本は log.md で、activity_emergency_log.reason は手動操作では空
 * （Rollback / Kill Switch は理由を聞かない）。空白だけの理由は未記入として扱う。
 * activity.db の行は書き換えない: activity.db の書き手は TrailDatabase で、別経路の UPDATE は
 * その保存で上書きされ得るため、読むたびに突き合わせる。
 */
export function withJudgmentLogReasons(
  events: readonly EmergencyEvent[],
  reasons: readonly JudgmentLogEmergencyReason[],
): EmergencyEventWithReason[] {
  return events.map((e) => {
    const matched = matchEmergencyReason(reasons, e.event, e.occurredAt);
    if (matched !== null) {
      return { ...e, reason: matched.reason, reasonSource: 'judgment_log', reasonSourcePath: matched.sourcePath };
    }
    const recorded = e.reason.trim();
    return {
      ...e,
      reason: recorded,
      reasonSource: recorded === '' ? null : 'event',
      reasonSourcePath: null,
    };
  });
}
