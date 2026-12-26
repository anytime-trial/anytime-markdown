/**
 * noWorkspaceFallback — フォルダを開いていないウィンドウでの起動。
 *
 * DB・daemon はワークスペースの下に置くため、フォルダが無いと作れない。作ろうとして起動が
 * 途中で失敗すると、以降のコマンドが未登録になり「command not found」になる。
 * 未登録のコマンドを案内に置き換えることを固定する。
 */
import * as vscode from 'vscode';

import { contributedCommandIds, registerNoWorkspaceFallback } from '../noWorkspaceFallback';

const mockedCommands = vscode.commands as unknown as {
  registerCommand: jest.Mock;
  getCommands: jest.Mock;
};
const mockedWindow = vscode.window as unknown as { showWarningMessage: jest.Mock };

const packageJSON = {
  contributes: {
    commands: [
      { command: 'anytime-trail.reinstallSkills', title: 'a' },
      { command: 'anytime-trail.openTrailViewer', title: 'b' },
      { command: 'anytime-trail.analyzeAll', title: 'c' },
    ],
  },
};

describe('contributedCommandIds', () => {
  it('package.json が宣言するコマンド ID を返す', () => {
    expect(contributedCommandIds(packageJSON)).toEqual([
      'anytime-trail.reinstallSkills',
      'anytime-trail.openTrailViewer',
      'anytime-trail.analyzeAll',
    ]);
  });

  it.each([undefined, null, {}, { contributes: {} }, { contributes: { commands: 'x' } }])(
    '宣言を読めない %p は空を返す',
    (value) => {
      expect(contributedCommandIds(value)).toEqual([]);
    },
  );

  it('ID を持たない要素は飛ばす', () => {
    expect(contributedCommandIds({ contributes: { commands: [{ title: 'x' }, null, { command: 'a.b' }] } })).toEqual(['a.b']);
  });
});

describe('registerNoWorkspaceFallback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedCommands.registerCommand.mockImplementation(() => ({ dispose: () => undefined }));
  });

  it('未登録のコマンドだけを登録し、実行するとフォルダを開くよう案内する', async () => {
    mockedCommands.getCommands.mockResolvedValue(['anytime-trail.reinstallSkills', 'workbench.action.files.openFolder']);
    const context = { subscriptions: [], extension: { packageJSON } } as unknown as vscode.ExtensionContext;

    const stubbed = await registerNoWorkspaceFallback(context);

    expect(stubbed).toEqual(['anytime-trail.openTrailViewer', 'anytime-trail.analyzeAll']);
    expect(mockedCommands.registerCommand.mock.calls.map((c) => c[0] as string)).toEqual(stubbed);
    expect(context.subscriptions).toHaveLength(2);

    const handler = mockedCommands.registerCommand.mock.calls[0][1] as () => void;
    handler();
    expect(mockedWindow.showWarningMessage).toHaveBeenCalledWith(expect.stringMatching(/open a folder/i));
  });
});
