// Stop フック記録（flight-review / safe-point）spool の定期 drain。
//
// Stop フック（bash）が `<git-common-dir>/anytime/stop-hook-spool.jsonl` へ書いた記録を、
// kind に応じて既存の daemon HTTP API（`/api/trail/flight-reviews` / `/api/trail/safe-points`）へ
// 送る。送信と再送の規則は spoolDrain が持つ。
// 送信前に縮約する（flight_review は sessionId ごとに最新 1 件・safe_point は同一タプル 1 件。
// Stop はターン毎に発火するため、滞留分の逐次 POST は無駄打ちになる）。
import { claimStopHookSpool, consolidateStopHookSpoolEvents } from '@anytime-markdown/agent-core';
import type { StopHookSpoolEvent } from '@anytime-markdown/agent-core';

import { drainSpoolOnce, startSpoolDrain } from './spoolDrain';
import type { SpoolDrainDeps, SpoolDrainHandle, SpoolDrainSource } from './spoolDrain';

const STOP_HOOK_SPOOL: SpoolDrainSource<StopHookSpoolEvent> = {
  label: 'stop-hook spool',
  claim: claimStopHookSpool,
  consolidate: consolidateStopHookSpoolEvents,
  toRequest: (event) => ({
    path: event.kind === 'flight_review' ? '/api/trail/flight-reviews' : '/api/trail/safe-points',
    body: event.payload,
  }),
};

export function drainStopHookSpoolOnce(deps: SpoolDrainDeps): Promise<number> {
  return drainSpoolOnce(STOP_HOOK_SPOOL, deps);
}

export function startStopHookSpoolDrain(deps: SpoolDrainDeps): SpoolDrainHandle {
  return startSpoolDrain(STOP_HOOK_SPOOL, deps);
}
