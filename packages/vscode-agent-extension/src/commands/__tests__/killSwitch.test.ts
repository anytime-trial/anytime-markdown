// commands/killSwitch.test.ts — Kill Switch の手動オン・オフ。
// 台帳と spool は実 FS の一時 git リポジトリで確かめる（agent-core の実装をそのまま通す）。
import * as vscode from 'vscode';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  claimEmergencySpool,
  emergencySpoolPath,
  readEmergencyState,
  resolveAirspaceDir,
  writeEmergencyState,
} from '@anytime-markdown/agent-core';

import {
  KILL_SWITCH_COMMAND,
  RELEASE_KILL_SWITCH_COMMAND,
  activateKillSwitch,
  registerKillSwitchCommands,
  releaseKillSwitch,
} from '../killSwitch';

const showWarningMessage = vscode.window.showWarningMessage as jest.Mock;
const showInputBox = vscode.window.showInputBox as jest.Mock;
const showInformationMessage = vscode.window.showInformationMessage as jest.Mock;
const showErrorMessage = vscode.window.showErrorMessage as jest.Mock;

const NOW = '2026-12-21T03:00:00.000Z';

function drainSpool(dir: string) {
  const claim = claimEmergencySpool(dir);
  claim.settle([]);
  return claim.events;
}

describe('Kill Switch commands (Agent extension)', () => {
  let repo: string;
  let airspaceDir: string;

  beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks は未消費の mockResolvedValueOnce を残すため、入力系は reset する
    showWarningMessage.mockReset();
    showInputBox.mockReset();
    repo = mkdtempSync(join(tmpdir(), 'agent-kill-switch-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const dir = resolveAirspaceDir(repo);
    if (dir === null) throw new Error('airspace dir not resolved');
    airspaceDir = dir;
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  const deps = () => ({ getWorkspacePath: () => repo, now: () => NOW });

  it('registers both commands under the anytime-agent namespace', () => {
    const context = { subscriptions: [] as unknown[] } as unknown as vscode.ExtensionContext;
    registerKillSwitchCommands(context, deps());
    const ids = (vscode.commands.registerCommand as jest.Mock).mock.calls.map((c) => c[0]);
    expect(ids).toEqual([KILL_SWITCH_COMMAND, RELEASE_KILL_SWITCH_COMMAND]);
    expect(ids).toEqual(['anytime-agent.killSwitch', 'anytime-agent.releaseKillSwitch']);
  });

  it('activates: writes the ledger and spools a human kill_switch_on event', async () => {
    showWarningMessage.mockResolvedValueOnce('Activate');
    showInputBox.mockResolvedValueOnce('runaway loop');

    await activateKillSwitch(deps());

    expect(readEmergencyState(airspaceDir)).toEqual({
      active: true,
      reason: 'runaway loop',
      triggeredBy: 'human',
      triggeredAt: NOW,
    });
    const events = drainSpool(airspaceDir);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event: 'kill_switch_on',
      reason: 'runaway loop',
      actor: 'human',
      sessionId: null,
      occurredAt: NOW,
    });
  });

  it('activates even when the record cannot be spooled, and says the record is missing', async () => {
    // spool のパスをディレクトリにして追記を失敗させる
    mkdirSync(emergencySpoolPath(airspaceDir), { recursive: true });
    showWarningMessage.mockResolvedValueOnce('Activate');
    showInputBox.mockResolvedValueOnce('runaway loop');

    await activateKillSwitch(deps());

    expect(readEmergencyState(airspaceDir)?.active).toBe(true);
    expect(showWarningMessage).toHaveBeenLastCalledWith(expect.stringMatching(/could not be recorded/i));
    expect(showInformationMessage).toHaveBeenCalledWith('Kill Switch activated. Claude tool execution is now blocked.');
  });

  it('does not warn about the record when spooling succeeds', async () => {
    showWarningMessage.mockResolvedValueOnce('Activate');
    showInputBox.mockResolvedValueOnce('runaway loop');

    await activateKillSwitch(deps());

    expect(showWarningMessage).toHaveBeenCalledTimes(1); // 確認ダイアログだけ
  });

  it.each([
    ['confirmation dismissed', undefined, 'unused'],
    ['reason input escaped', 'Activate', undefined],
  ])('activation %s: changes nothing and says so', async (_case, confirm, reason) => {
    showWarningMessage.mockResolvedValueOnce(confirm);
    showInputBox.mockResolvedValueOnce(reason);

    await activateKillSwitch(deps());

    expect(readEmergencyState(airspaceDir)).toBeNull();
    expect(drainSpool(airspaceDir)).toEqual([]);
    expect(showInformationMessage).toHaveBeenCalledWith('Kill Switch activation cancelled. Nothing was changed.');
  });

  it('releases: clears the ledger and spools kill_switch_off with the activation reason', async () => {
    writeEmergencyState(airspaceDir, {
      active: true,
      reason: 'runaway loop',
      triggeredBy: 'agent',
      triggeredAt: '2026-12-21T02:00:00.000Z',
    });
    showWarningMessage.mockResolvedValueOnce('Release');

    await releaseKillSwitch(deps());

    expect(readEmergencyState(airspaceDir)).toBeNull();
    const events = drainSpool(airspaceDir);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: 'kill_switch_off', reason: 'runaway loop', actor: 'human' });
  });

  it('release when not active: tells the user and does not prompt', async () => {
    await releaseKillSwitch(deps());

    expect(showWarningMessage).not.toHaveBeenCalled();
    expect(showInformationMessage).toHaveBeenCalledWith('Kill Switch is not active.');
  });

  it('release dismissed: keeps the ledger', async () => {
    writeEmergencyState(airspaceDir, { active: true, reason: 'r', triggeredBy: 'human', triggeredAt: NOW });
    showWarningMessage.mockResolvedValueOnce(undefined);

    await releaseKillSwitch(deps());

    expect(readEmergencyState(airspaceDir)?.active).toBe(true);
    expect(showInformationMessage).toHaveBeenCalledWith('Kill Switch release cancelled. Nothing was changed.');
  });

  it('outside a git repository: shows an error and touches nothing', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'agent-kill-switch-plain-'));
    try {
      await activateKillSwitch({ getWorkspacePath: () => plain });
      expect(showErrorMessage).toHaveBeenCalledWith(`Not a git repository: ${plain}`);
      expect(showWarningMessage).not.toHaveBeenCalled();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('no workspace folder: shows an error', async () => {
    await activateKillSwitch({ getWorkspacePath: () => undefined });
    expect(showErrorMessage).toHaveBeenCalledWith('No workspace folder is open.');
  });
});
