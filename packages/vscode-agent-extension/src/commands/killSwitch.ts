// commands/killSwitch.ts — Kill Switch の手動オン・オフ。
//
// 台帳 `<git-common-dir>/anytime/emergency.json`（agent-core が正本）を書き換えるだけで、
// 遮断そのものは本拡張が配る PreToolUse フック（agent-status-report.mjs gate）が行う。
// オン・オフと遮断を同じ拡張に置くのは、「停止したと表示されるのに遮断されない」状態を
// 構成上起こさないため（以前は Trail 拡張にあり、Trail 拡張だけの環境で起きた）。
import * as vscode from 'vscode';
import {
  clearEmergencyState,
  listSessionEmergencies,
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
 * 入力を Esc で閉じて何も残らない空振りが実機で起きたため、どの段のキャンセルも通知する。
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

  try {
    writeEmergencyState(dir, { active: true, reason: '', triggeredBy: 'human', triggeredAt: nowIso(deps) });
  } catch (err) {
    AgentLogger.error('[emergency] failed to write kill switch ledger', err);
    void vscode.window.showErrorMessage(
      `Failed to activate Kill Switch: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }
  AgentLogger.info('[emergency] kill switch ON');
  void vscode.window.showInformationMessage('Kill Switch activated. Claude tool execution is now blocked.');
}

export async function releaseKillSwitch(deps: KillSwitchDeps): Promise<void> {
  const dir = requireAirspaceDir(deps);
  if (dir === null) return;

  // 全セッションの停止（手動）と、セッションに限った停止（ループ検知）の両方を解除する。
  const global = readEmergencyState(dir);
  const sessions = listSessionEmergencies(dir);
  const state = global?.active ? global : sessions[0];
  if (state === undefined) {
    void vscode.window.showInformationMessage('Kill Switch is not active.');
    return;
  }
  const scope = global?.active ? '' : `${sessions.length} session(s) stopped by loop detection, `;
  const confirm = await vscode.window.showWarningMessage(
    `Release Kill Switch? (${scope}activated: ${state.triggeredAt}${state.reason ? `, reason: ${state.reason}` : ''})`,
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
  void vscode.window.showInformationMessage('Kill Switch released.');
}

export function registerKillSwitchCommands(context: vscode.ExtensionContext, deps: KillSwitchDeps): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(KILL_SWITCH_COMMAND, () => activateKillSwitch(deps)),
    vscode.commands.registerCommand(RELEASE_KILL_SWITCH_COMMAND, () => releaseKillSwitch(deps)),
  );
}
