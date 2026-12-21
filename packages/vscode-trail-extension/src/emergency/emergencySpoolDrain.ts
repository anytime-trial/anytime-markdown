// Phase 5 S2 (Emergency Protocol): emergency spool の定期 drain。
//
// フック（agent-status-report.mjs の loop-check モード）が `<git-common-dir>/anytime/
// emergency-spool.jsonl` へ書いた検知イベントを、S1 と同じ daemon HTTP API
// （`/api/trail/emergency-log`）へ送る。送信と再送の規則は spoolDrain が持つ（要件書 §12.4）。
import { claimEmergencySpool } from '@anytime-markdown/agent-core';
import type { EmergencySpoolEvent } from '@anytime-markdown/agent-core';

import { drainSpoolOnce, startSpoolDrain } from './spoolDrain';
import type { SpoolDrainDeps, SpoolDrainHandle, SpoolDrainSource } from './spoolDrain';

const EMERGENCY_SPOOL: SpoolDrainSource<EmergencySpoolEvent> = {
  label: 'emergency spool',
  claim: claimEmergencySpool,
  toRequest: (event) => ({ path: '/api/trail/emergency-log', body: event }),
};

export function drainOnce(deps: SpoolDrainDeps): Promise<number> {
  return drainSpoolOnce(EMERGENCY_SPOOL, deps);
}

export function startEmergencySpoolDrain(deps: SpoolDrainDeps): SpoolDrainHandle {
  return startSpoolDrain(EMERGENCY_SPOOL, deps);
}
