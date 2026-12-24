/**
 * emergencyCommands — Phase 5 S5 の FR-S5-5 / FR-S5-6（セーフポイント・ロールバック）。
 *
 * S1 の実機受け入れ（要件書 §16）で「入力を Esc で閉じると無言キャンセルになり、
 * 実行したつもりが空振りする」事故が実際に起きた。キャンセルの明示フィードバックと、
 * 記録失敗の OutputChannel 記録を回帰として固定する。Kill Switch は Agent 拡張へ移した。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { execFileSync } from 'node:child_process';
import * as vscode from 'vscode';

import { registerEmergencyCommands } from '../emergencyCommands';
import { TrailLogger } from '../../utils/TrailLogger';

type CommandHandler = () => Promise<void>;

const mockedWindow = vscode.window as unknown as {
  showWarningMessage: jest.Mock;
  showInformationMessage: jest.Mock;
  showErrorMessage: jest.Mock;
  showInputBox: jest.Mock;
  showQuickPick: jest.Mock;
};
const mockedCommands = vscode.commands as unknown as { registerCommand: jest.Mock };

let serverUrl: string | undefined;

function collectCommands(workspacePath: string): Map<string, CommandHandler> {
  const registry = new Map<string, CommandHandler>();
  mockedCommands.registerCommand.mockImplementation((id: string, handler: CommandHandler) => {
    registry.set(id, handler);
    return { dispose: () => undefined };
  });
  const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;
  registerEmergencyCommands(context, {
    getWorkspacePath: () => workspacePath,
    getServerUrl: () => serverUrl,
  });
  return registry;
}

describe('emergencyCommands', () => {
  let repoRoot: string;
  let commands: Map<string, CommandHandler>;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    serverUrl = 'http://localhost:19842';
    repoRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'emergency-cmd-')));
    execFileSync('git', ['init'], { cwd: repoRoot, stdio: 'pipe' });
    commands = collectCommands(repoRoot);
    // 記録 POST は本テストの対象外。既定は成功させる。
    globalThis.fetch = (() => Promise.resolve({ ok: true } as Response)) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    fs.rmSync(repoRoot, { recursive: true, force: true });
  });

  it('Kill Switch のオン・オフは登録しない（Agent 拡張へ移した）', () => {
    expect(commands.has('anytime-trail.killSwitch')).toBe(false);
    expect(commands.has('anytime-trail.releaseKillSwitch')).toBe(false);
    expect([...commands.keys()].sort()).toEqual([
      'anytime-trail.recordSafePoint',
      'anytime-trail.rollbackToSafePoint',
    ]);
  });

  describe('FR-S5-5: キャンセルの明示フィードバック', () => {
    it('セーフポイントのラベル入力を Esc で閉じたら通知を出し、記録しない', async () => {
      const fetchSpy = jest.fn();
      globalThis.fetch = fetchSpy as unknown as typeof fetch;
      mockedWindow.showInputBox.mockResolvedValue(undefined); // Esc

      await commands.get('anytime-trail.recordSafePoint')?.();

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(mockedWindow.showInformationMessage).toHaveBeenCalledWith(
        expect.stringMatching(/cancel/i),
      );
    });
  });

  describe('FR-S5-6: 記録失敗を OutputChannel へ残す', () => {
    beforeEach(() => {
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], {
        cwd: repoRoot,
        stdio: 'pipe',
      });
      mockedWindow.showInputBox.mockResolvedValue('before risky change');
    });

    it('サーバーが非 200 を返したときもログへ残す（例外にならないので見落としやすい）', async () => {
      const warnSpy = jest.spyOn(TrailLogger, 'warn').mockImplementation(() => undefined);
      // fetch は成功し res.ok だけが false。例外経路と違い catch に落ちないため、
      // ここが「トーストのみで OutputChannel に残らない」実際の穴だった（要件書 §16 の所見）。
      globalThis.fetch = (() =>
        Promise.resolve({ ok: false, status: 500 } as Response)) as typeof fetch;

      await commands.get('anytime-trail.recordSafePoint')?.();

      expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/HTTP 500/));
      expect(mockedWindow.showErrorMessage).toHaveBeenCalled();
    });

    it('送信が例外で失敗したらトーストだけでなくログにも残す', async () => {
      const errorSpy = jest.spyOn(TrailLogger, 'error').mockImplementation(() => undefined);
      globalThis.fetch = (() => Promise.reject(new Error('ECONNREFUSED'))) as typeof fetch;

      await commands.get('anytime-trail.recordSafePoint')?.();

      expect(mockedWindow.showErrorMessage).toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  describe('daemon の接続先', () => {
    it('未接続なら設定ポートで代用せず、送信しないで記録失敗を知らせる', async () => {
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], {
        cwd: repoRoot,
        stdio: 'pipe',
      });
      serverUrl = undefined;
      commands = collectCommands(repoRoot);
      const fetchSpy = jest.fn();
      globalThis.fetch = fetchSpy as unknown as typeof fetch;
      mockedWindow.showInputBox.mockResolvedValue('label');

      await commands.get('anytime-trail.recordSafePoint')?.();

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(mockedWindow.showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/daemon/i));
    });
  });

  describe('ロールバックの確認文', () => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: repoRoot, encoding: 'utf8' }).trim();

    beforeEach(() => {
      fs.writeFileSync(path.join(repoRoot, 'f.txt'), 'old');
      git('add', 'f.txt');
      git('commit', '-q', '-m', 'old');
      const commitHash = git('rev-parse', 'HEAD');
      fs.writeFileSync(path.join(repoRoot, 'f.txt'), 'new');
      git('commit', '-q', '-a', '-m', 'new');
      const safePoints = [{ id: 1, createdAt: '2026-12-20T00:00:00.000Z', commitHash, branch: 'b', worktree: '', label: 'before risky change', source: 'manual', sessionId: null }];
      globalThis.fetch = (() =>
        Promise.resolve({ ok: true, json: () => Promise.resolve({ safePoints }) } as Response)) as typeof fetch;
      mockedWindow.showQuickPick.mockImplementation(async (items: unknown[]) => items[0]);
    });

    it('切り替わる対象フォルダを示し、変更されないとは書かない', async () => {
      mockedWindow.showWarningMessage.mockResolvedValue(undefined);

      await commands.get('anytime-trail.rollbackToSafePoint')?.();

      const [message, options] = mockedWindow.showWarningMessage.mock.calls[0] as [string, { detail: string }];
      expect(message).toMatch(/switch to it/);
      expect(message).not.toMatch(/NOT modified/);
      expect(options.detail).toContain(repoRoot);
      expect(fs.readFileSync(path.join(repoRoot, 'f.txt'), 'utf8')).toBe('new');
    });

    it('承認すると確認文のとおりファイルが切り替わり、未コミットの変更は残る', async () => {
      fs.writeFileSync(path.join(repoRoot, 'wip.txt'), 'wip');
      mockedWindow.showWarningMessage.mockResolvedValue('Create and Switch');

      await commands.get('anytime-trail.rollbackToSafePoint')?.();

      expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toMatch(/^recover-/);
      expect(fs.readFileSync(path.join(repoRoot, 'f.txt'), 'utf8')).toBe('old');
      expect(fs.readFileSync(path.join(repoRoot, 'wip.txt'), 'utf8')).toBe('wip');
    });

    it('同じセーフポイントへの 2 回目は、既にある復旧ブランチへ切り替える', async () => {
      // 提示されたボタンをそのまま押す（2 回目は「作る」ではなく「切り替える」になる）
      mockedWindow.showWarningMessage.mockImplementation(async (_m: string, _o: unknown, label: string) => label);
      await commands.get('anytime-trail.rollbackToSafePoint')?.();
      const recoverBranch = git('rev-parse', '--abbrev-ref', 'HEAD');
      git('switch', '-q', '-');
      mockedWindow.showErrorMessage.mockClear();

      await commands.get('anytime-trail.rollbackToSafePoint')?.();

      expect(mockedWindow.showErrorMessage).not.toHaveBeenCalled();
      expect(mockedWindow.showWarningMessage.mock.calls[1][0]).toMatch(/already exists/);
      expect(mockedWindow.showWarningMessage.mock.calls[1][2]).toBe('Switch');
      expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe(recoverBranch);
      expect(fs.readFileSync(path.join(repoRoot, 'f.txt'), 'utf8')).toBe('old');
    });

    it('復旧ブランチが先へ進んでいれば、別名のブランチをセーフポイントから作る', async () => {
      mockedWindow.showWarningMessage.mockResolvedValue('Create and Switch');
      await commands.get('anytime-trail.rollbackToSafePoint')?.();
      const firstBranch = git('rev-parse', '--abbrev-ref', 'HEAD');
      const safeCommit = git('rev-parse', 'HEAD');
      fs.writeFileSync(path.join(repoRoot, 'f.txt'), 'moved');
      git('commit', '-q', '-a', '-m', 'work on recovery branch');
      git('switch', '-q', '-');
      mockedWindow.showWarningMessage.mockClear();

      await commands.get('anytime-trail.rollbackToSafePoint')?.();

      const secondBranch = git('rev-parse', '--abbrev-ref', 'HEAD');
      expect(secondBranch).toBe(`${firstBranch}-2`);
      expect(git('rev-parse', 'HEAD')).toBe(safeCommit);
      // 確認文は、実際に切り替わるブランチ名を示す
      expect(mockedWindow.showWarningMessage.mock.calls[0][0]).toContain(secondBranch);
      // 先へ進んだブランチは動かさない
      expect(git('rev-parse', firstBranch)).not.toBe(safeCommit);
    });

    it('復旧ブランチが別の worktree で使われていれば、別名のブランチを作る', async () => {
      mockedWindow.showWarningMessage.mockImplementation(async (_m: string, _o: unknown, label: string) => label);
      await commands.get('anytime-trail.rollbackToSafePoint')?.();
      const firstBranch = git('rev-parse', '--abbrev-ref', 'HEAD');
      const safeCommit = git('rev-parse', 'HEAD');
      const otherWorktree = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'emergency-wt-')));
      try {
        git('worktree', 'add', '-q', '--detach', path.join(otherWorktree, 'wt'), 'HEAD~0');
        const wt = path.join(otherWorktree, 'wt');
        const wtGit = (...args: string[]) => execFileSync('git', args, { cwd: wt, encoding: 'utf8' }).trim();
        mockedWindow.showErrorMessage.mockClear();

        await collectCommands(wt).get('anytime-trail.rollbackToSafePoint')?.();

        expect(mockedWindow.showErrorMessage).not.toHaveBeenCalled();
        expect(wtGit('rev-parse', '--abbrev-ref', 'HEAD')).toBe(`${firstBranch}-2`);
        expect(wtGit('rev-parse', 'HEAD')).toBe(safeCommit);
      } finally {
        fs.rmSync(otherWorktree, { recursive: true, force: true });
      }
    });

    it('確認中に復旧ブランチが動いたら、切り替えずに知らせる', async () => {
      mockedWindow.showWarningMessage.mockImplementation(async (_m: string, _o: unknown, label: string) => label);
      await commands.get('anytime-trail.rollbackToSafePoint')?.();
      const recoverBranch = git('rev-parse', '--abbrev-ref', 'HEAD');
      git('switch', '-q', '-');
      const movedTo = git('rev-parse', 'HEAD');
      const before = git('rev-parse', '--abbrev-ref', 'HEAD');
      // 確認ダイアログを出している間に、別のセッションがブランチを進めた状況
      mockedWindow.showWarningMessage.mockImplementation(async (_m: string, _o: unknown, label: string) => {
        git('branch', '-f', recoverBranch, movedTo);
        return label;
      });
      const fetchCalls: string[] = [];
      const listFetch = globalThis.fetch;
      globalThis.fetch = ((url: string, init?: RequestInit) => {
        if (init?.method === 'POST') fetchCalls.push(url);
        return listFetch(url, init);
      }) as typeof fetch;

      await commands.get('anytime-trail.rollbackToSafePoint')?.();

      expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe(before);
      expect(mockedWindow.showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/moved/i));
      expect(fetchCalls).toHaveLength(0);
    });

    // 理由の正本はタスクの log.md の `緊急操作`（spec 31.trail/24 FR-JL-11）。コマンドは理由を聞かず、
    // セーフポイントのラベルを理由へ流用もしない（流用すると log.md の理由が「記入済み」に隠れる）
    it('理由を尋ねず、理由を空にしてイベントだけを記録する', async () => {
      const posted: Array<Record<string, unknown>> = [];
      const listFetch = globalThis.fetch;
      globalThis.fetch = ((url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          posted.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return Promise.resolve({ ok: true } as Response);
        }
        return listFetch(url, init);
      }) as typeof fetch;
      mockedWindow.showWarningMessage.mockResolvedValue('Create and Switch');

      await commands.get('anytime-trail.rollbackToSafePoint')?.();

      expect(mockedWindow.showInputBox).not.toHaveBeenCalled();
      expect(posted).toHaveLength(1);
      expect(posted[0]).toMatchObject({ event: 'rollback_executed', reason: '', actor: 'human' });
    });
  });
});
