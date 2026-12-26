// commands/killSwitch.test.ts — Kill Switch の手動オン・オフ。
// 台帳は実 FS の一時 git リポジトリで確かめる（agent-core の実装をそのまま通す）。
import * as vscode from 'vscode';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readActiveEmergency,
  readEmergencyState,
  writeLoopKill,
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

  it('activates without asking for a reason: writes the ledger with an empty reason', async () => {
    showWarningMessage.mockResolvedValueOnce('Activate');

    await activateKillSwitch(deps());

    expect(readEmergencyState(airspaceDir)).toEqual({
      active: true,
      reason: '',
      triggeredBy: 'human',
      triggeredAt: NOW,
    });
    expect(showInputBox).not.toHaveBeenCalled();
  });

  it('activation confirmation dismissed: changes nothing and says so', async () => {
    showWarningMessage.mockResolvedValueOnce(undefined);

    await activateKillSwitch(deps());

    expect(readEmergencyState(airspaceDir)).toBeNull();
    expect(showInformationMessage).toHaveBeenCalledWith('Kill Switch activation cancelled. Nothing was changed.');
  });

  it('releases: clears the ledger', async () => {
    writeEmergencyState(airspaceDir, {
      active: true,
      reason: 'runaway loop',
      triggeredBy: 'agent',
      triggeredAt: '2026-12-21T02:00:00.000Z',
    });
    showWarningMessage.mockResolvedValueOnce('Release');

    await releaseKillSwitch(deps());

    expect(readEmergencyState(airspaceDir)).toBeNull();
  });

  it('release: also clears a session-scoped stop written by loop detection', async () => {
    writeLoopKill(airspaceDir, { sessionId: 's1', reason: 'loop', triggeredAt: NOW });
    showWarningMessage.mockResolvedValueOnce('Release');

    await releaseKillSwitch(deps());

    expect(showWarningMessage.mock.calls[0][0]).toContain('1 session(s) stopped by loop detection');
    expect(readActiveEmergency(airspaceDir, 's1')).toBeNull();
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
