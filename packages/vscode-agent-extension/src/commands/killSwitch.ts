// commands/killSwitch.ts — Kill Switch の手動オン・オフ。
//
// 台帳 `<git-common-dir>/anytime/emergency.json`（agent-core が正本）を書き換えるだけで、
// 遮断そのものは本拡張が配る PreToolUse フック（agent-status-report.mjs gate）が行う。
// オン・オフと遮断を同じ拡張に置くのは、「停止したと表示されるのに遮断されない」状態を
// 構成上起こさないため（以前は Trail 拡張にあり、Trail 拡張だけの環境で起きた）。
//
// 記録（activity_emergency_log）は daemon へ直接送らず emergency spool へ追記する。
// ループ検知の自動停止と同じ経路で、Trail 拡張が回収する。Trail 拡張が無い・止まっている
// 環境でも主効果（台帳）は成立し、記録は spool に残る。
import * as vscode from 'vscode';
import {
  appendEmergencySpool,
  clearEmergencyState,
  readEmergencyState,
  resolveAirspaceDir,
  writeEmergencyState,
} from '@anytime-markdown/agent-core';

import { AgentLogger } from '../utils/AgentLogger';

export const KILL_SWITCH_COMMAND = 'anytime-agent.killSwitch';
export const RELEASE_KILL_SWITCH_COMMAND = 'anytime-agent.releaseKillSwitch';

const ACTIVATE_LABEL = 'Activate';
const RELEASE_LABEL = 'Release';

export interface KillSwitchDeps {
  readonly getWorkspacePath: () => string | undefined;
  /** UTC ISO 8601。テスト用の seam。 */
  readonly now?: () => string;
}

function nowIso(deps: KillSwitchDeps): string {
  return deps.now ? deps.now() : new Date().toISOString();
}

/**
 * キャンセルを明示する。緊急停止は「効いていないのに効いたと思う」のが最悪の失敗で、
 * 理由入力を Esc で閉じて何も残らない空振りが実機で起きたため、どの段のキャンセルも通知する。
 */
function notifyCancelled(operation: string): void {
  AgentLogger.info(`[emergency] ${operation} cancelled by user`);
  void vscode.window.showInformationMessage(`${operation} cancelled. Nothing was changed.`);
}

function requireAirspaceDir(deps: KillSwitchDeps): string | null {
  const wsRoot = deps.getWorkspacePath();
  if (!wsRoot) {
    void vscode.window.showErrorMessage('No workspace folder is open.');
    return null;
  }
  const dir = resolveAirspaceDir(wsRoot);
  if (dir === null) {
    void vscode.window.showErrorMessage(`Not a git repository: ${wsRoot}`);
    return null;
  }
  return dir;
}

/**
 * 記録は副次効果。主効果（台帳）は成立済みなので失敗で操作を巻き戻さないが、
 * 人が行った発動・解除が実行記録から欠けることは画面でも知らせる（ログだけでは気づけない）。
 */
function recordEvent(
  dir: string,
  event: 'kill_switch_on' | 'kill_switch_off',
  reason: string,
  occurredAt: string,
): void {
  let failed = false;
  appendEmergencySpool(
    dir,
    { occurredAt, event, reason, actor: 'human', sessionId: null, detailJson: JSON.stringify({ via: 'vscode-agent' }) },
    (message) => {
      failed = true;
      AgentLogger.warn(`[emergency] ${message}`);
    },
  );
  if (failed) {
    void vscode.window.showWarningMessage(
      'The Kill Switch change could not be recorded to the emergency log. The change itself has taken effect. See the Anytime Agent output for details.',
    );
  }
}

export async function activateKillSwitch(deps: KillSwitchDeps): Promise<void> {
  const dir = requireAirspaceDir(deps);
  if (dir === null) return;

  const confirm = await vscode.window.showWarningMessage(
    'Activate Kill Switch? Claude Code tool execution (Edit/Write/Bash) will be blocked for ALL sessions in this workspace.',
    { modal: true },
    ACTIVATE_LABEL,
  );
  if (confirm !== ACTIVATE_LABEL) {
    notifyCancelled('Kill Switch activation');
    return;
  }

  const reason = await vscode.window.showInputBox({
    prompt: 'Reason for activating the Kill Switch',
    placeHolder: 'e.g. runaway loop, destructive operation in progress',
  });
  if (reason === undefined) {
    notifyCancelled('Kill Switch activation');
    return;
  }

  const triggeredAt = nowIso(deps);
  try {
    writeEmergencyState(dir, { active: true, reason, triggeredBy: 'human', triggeredAt });
  } catch (err) {
    AgentLogger.error('[emergency] failed to write kill switch ledger', err);
    void vscode.window.showErrorMessage(
      `Failed to activate Kill Switch: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }
  AgentLogger.info(`[emergency] kill switch ON: ${reason}`);
  recordEvent(dir, 'kill_switch_on', reason, triggeredAt);
  void vscode.window.showInformationMessage('Kill Switch activated. Claude tool execution is now blocked.');
}

export async function releaseKillSwitch(deps: KillSwitchDeps): Promise<void> {
  const dir = requireAirspaceDir(deps);
  if (dir === null) return;

  const state = readEmergencyState(dir);
  if (state === null || !state.active) {
    void vscode.window.showInformationMessage('Kill Switch is not active.');
    return;
  }
  const confirm = await vscode.window.showWarningMessage(
    `Release Kill Switch? (activated: ${state.triggeredAt}, reason: ${state.reason})`,
    { modal: true },
    RELEASE_LABEL,
  );
  if (confirm !== RELEASE_LABEL) {
    notifyCancelled('Kill Switch release');
    return;
  }

  try {
    clearEmergencyState(dir);
  } catch (err) {
    AgentLogger.error('[emergency] failed to clear kill switch ledger', err);
    void vscode.window.showErrorMessage(
      `Failed to release Kill Switch: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }
  AgentLogger.info('[emergency] kill switch OFF');
  // 解除の理由は尋ねない。解除の行にも発動時の理由を残し、どの停止を解いたかを記録から追えるようにする。
  recordEvent(dir, 'kill_switch_off', state.reason, nowIso(deps));
  void vscode.window.showInformationMessage('Kill Switch released.');
}

export function registerKillSwitchCommands(context: vscode.ExtensionContext, deps: KillSwitchDeps): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(KILL_SWITCH_COMMAND, () => activateKillSwitch(deps)),
    vscode.commands.registerCommand(RELEASE_KILL_SWITCH_COMMAND, () => releaseKillSwitch(deps)),
  );
}
