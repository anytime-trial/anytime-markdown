import * as vscode from 'vscode';

import { reconcileMcpServerRegistration } from '../../commands/mcpRegistrationCommand';
import { installSkills } from '../skillInstaller';
import { registerWorkspaceIntegration } from '../workspaceIntegration';

jest.mock('vscode', () => {
  const state = {
    commands: new Map<string, () => void>(),
    grant: [] as Array<() => void>,
  };
  return {
    __state: state,
    TreeItem: class {},
    workspace: {
      isTrusted: false,
      workspaceFolders: [{ uri: { fsPath: '/ws' } }],
      getConfiguration: jest.fn(() => ({ get: jest.fn() })),
      onDidGrantWorkspaceTrust: (cb: () => void) => { state.grant.push(cb); return { dispose: () => {} }; },
    },
    env: { language: 'ja' },
    window: { showInformationMessage: jest.fn(), showWarningMessage: jest.fn() },
    commands: {
      registerCommand: (id: string, cb: () => void) => { state.commands.set(id, cb); return { dispose: () => {} }; },
    },
  };
}, { virtual: true });
jest.mock('../../commands/mcpRegistrationCommand', () => ({ reconcileMcpServerRegistration: jest.fn() }));
jest.mock('../skillInstaller', () => ({ installSkills: jest.fn(() => ({ installed: [], removedOld: [] })) }));
jest.mock('../../utils/MarkdownLogger', () => ({ MarkdownLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const mock = vscode as unknown as {
  __state: {
    commands: Map<string, () => void>;
    grant: Array<() => void>;
  };
  workspace: {
    isTrusted: boolean;
    workspaceFolders: Array<{ uri: { fsPath: string } }> | undefined;
    getConfiguration: jest.Mock;
  };
  window: { showInformationMessage: jest.Mock; showWarningMessage: jest.Mock };
};
const writers = [reconcileMcpServerRegistration, installSkills] as jest.Mock[];
const expectNoWrites = (): void => writers.forEach((writer) => expect(writer).not.toHaveBeenCalled());

function activateWith(isTrusted: boolean): void {
  mock.workspace.isTrusted = isTrusted;
  registerWorkspaceIntegration(
    { subscriptions: [], extensionUri: { fsPath: '/ext' } } as unknown as vscode.ExtensionContext,
    '/ext/dist',
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mock.__state.commands.clear();
  mock.__state.grant.length = 0;
  mock.workspace.workspaceFolders = [{ uri: { fsPath: '/ws' } }];
  mock.workspace.getConfiguration.mockReturnValue({ get: () => undefined });
});

describe('registerWorkspaceIntegration', () => {
  it('未信頼のワークスペースでは起動時に何も書き込まない', () => {
    activateWith(false);
    expectNoWrites();
  });

  it('未信頼の間は再配置コマンドも書き込まず、理由を知らせる', () => {
    activateWith(false);
    mock.__state.commands.get('anytime-markdown.reinstallSkills')?.();
    expectNoWrites();
    expect(mock.window.showWarningMessage).toHaveBeenCalledTimes(1);
    expect(mock.window.showInformationMessage).not.toHaveBeenCalled();
  });

  it('信頼された時点で、再読み込みなしに配置と登録を行う', () => {
    activateWith(false);
    mock.workspace.isTrusted = true;
    mock.__state.grant.forEach((cb) => cb());
    writers.forEach((writer) => expect(writer).toHaveBeenCalledTimes(1));
  });

  it('信頼済みなら起動時に配置と登録を行う', () => {
    activateWith(true);
    expect(reconcileMcpServerRegistration).toHaveBeenCalledWith('/ext/dist');
    expect(installSkills).toHaveBeenCalledWith(
      expect.objectContaining({ extensionFsPath: '/ext', workspaceFsPath: '/ws', force: false }),
    );
  });

  it('信頼済みなら再配置コマンドは強制で配置する', () => {
    activateWith(true);
    jest.mocked(installSkills).mockReturnValueOnce({
      installed: [{ name: 'skill', reason: 'new', from: null, to: 1 }],
      removedOld: [],
      skillsDestDir: '/ws/.claude/skills',
    });
    mock.__state.commands.get('anytime-markdown.reinstallSkills')?.();
    expect(installSkills).toHaveBeenLastCalledWith(expect.objectContaining({ force: true }));
    expect(mock.window.showInformationMessage).toHaveBeenCalledTimes(1);
    expect(mock.window.showWarningMessage).not.toHaveBeenCalled();
  });

  it('ワークスペース未オープンで再配置すると警告する', () => {
    mock.workspace.workspaceFolders = undefined;
    activateWith(true);
    mock.__state.commands.get('anytime-markdown.reinstallSkills')?.();
    expect(installSkills).not.toHaveBeenCalled();
    expect(mock.window.showWarningMessage).toHaveBeenCalledTimes(1);
    expect(mock.window.showInformationMessage).not.toHaveBeenCalled();
  });

  it('一部のスキルを配置できてもエラーがあれば警告する', () => {
    activateWith(true);
    jest.mocked(installSkills).mockImplementationOnce(({ log }) => {
      log('error', '配置失敗');
      return {
        installed: [{ name: 'skill', reason: 'new', from: null, to: 1 }],
        removedOld: [],
        skillsDestDir: '/ws/.claude/skills',
      };
    });
    mock.__state.commands.get('anytime-markdown.reinstallSkills')?.();
    expect(mock.window.showWarningMessage).toHaveBeenCalledTimes(1);
    expect(mock.window.showInformationMessage).not.toHaveBeenCalled();
  });

  it.each([true, false])('自動配置がオフなら自動実行だけを省く（起動時の信頼: %s）', (isTrusted) => {
    mock.workspace.getConfiguration.mockReturnValue({
      get: (key: string) => key === 'claudeIntegration.autoSetup' ? false : undefined,
    });
    activateWith(isTrusted);
    if (!isTrusted) {
      mock.workspace.isTrusted = true;
      mock.__state.grant.forEach((cb) => cb());
    }
    expectNoWrites();
    mock.__state.commands.get('anytime-markdown.reinstallSkills')?.();
    expect(installSkills).toHaveBeenCalledWith(expect.objectContaining({ force: true }));
  });
});
