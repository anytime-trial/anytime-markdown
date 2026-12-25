export {
  KILL_CONSECUTIVE,
  WARN_CONSECUTIVE,
  clearEmergencyState,
  evaluateBashGate,
  evaluateLoop,
  readLoopState,
  toolSignature,
  writeLoopState,
  evaluateEditGate,
  evaluateWriteConflict,
  parseBashWriteTargets,
  evaluateEmergencyGate,
  evaluateSectionLockGate,
  evaluateSessionStartGate,
  findClaudePid,
  listLiveClaims,
  readActiveEmergency,
  readEmergencyState,
  sessionEmergencyLedgerPath,
  readProcessStartTime,
  writeClaim,
  writeEmergencyState,
  writeLoopKill,
} from '@anytime-markdown/agent-core';

/**
 * 記録は廃止済みで、何もしない。旧版の agent-status-report.mjs は、この関数が無いとループ検知ごと
 * 止まる。スクリプトは ~/.claude に 1 つ、このバンドルはリポジトリごとにあり、版がずれ得るため残す。
 */
export function appendEmergencySpool(): void {
  // 意図的に何もしない
}
