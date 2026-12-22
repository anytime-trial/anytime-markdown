import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';

import { installWorkspaceSkills } from '../../skills/installWorkspaceSkills';
import { DOC_CHECK_COMMAND } from '../docCheckHookSetup';
import { registerDocCheckHook } from '../registerDocCheckHook';

type ChangeEvent = { affectsConfiguration: (key: string) => boolean };
type Scopes = { globalValue?: boolean; workspaceValue?: boolean; workspaceFolderValue?: boolean };

jest.mock('vscode', () => {
  const state = { own: {}, legacy: undefined, listeners: [] };
  return {
    ...jest.requireActual('../../__mocks__/vscode'),
    __state: state,
    workspace: {
      getConfiguration: () => ({
        inspect: () => ({ defaultValue: true, ...state.own }),
        get: (_key: string, fallback: boolean) => state.legacy ?? fallback,
      }),
      onDidChangeConfiguration: (cb: never) => {
        state.listeners.push(cb);
        return { dispose: () => undefined };
      },
    },
  };
});

const state = (vscode as unknown as {
  __state: { own: Scopes; legacy: boolean | undefined; listeners: Array<(e: ChangeEvent) => void> };
}).__state;
const extensionPath = path.join(__dirname, '..', '..', '..');

describe('registerDocCheckHook', () => {
  let workspaceRoot: string;

  beforeEach(() => {
    state.own = {};
    state.legacy = undefined;
    state.listeners.length = 0;
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-check-register-'));
    installWorkspaceSkills({ workspaceRoot, extensionPath, noteStorageDir: path.join(workspaceRoot, 'notes') });
  });
  afterEach(() => fs.rmSync(workspaceRoot, { recursive: true, force: true }));

  const register = (): void =>
    registerDocCheckHook({ subscriptions: [] } as unknown as vscode.ExtensionContext, workspaceRoot);
  const change = (key: string): void =>
    state.listeners.forEach((cb) => cb({ affectsConfiguration: (k) => k === key }));
  const commands = (): string[] => {
    const file = path.join(workspaceRoot, '.claude', 'settings.local.json');
    if (!fs.existsSync(file)) return [];
    const settings = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
      hooks?: { Stop?: Array<{ hooks: Array<{ command: string }> }> };
    };
    return (settings.hooks?.Stop ?? []).flatMap((e) => e.hooks.map((h) => h.command));
  };

  it('同梱スキルを配置した後に呼ぶと、既定で登録する', () => {
    register();
    expect(commands()).toEqual([DOC_CHECK_COMMAND]);
  });

  it('markdown 拡張が登録済みでも二重にしない', () => {
    register();
    register();
    expect(commands()).toEqual([DOC_CHECK_COMMAND]);
  });

  it('旧設定で無効にしていた利用者には登録しない', () => {
    state.legacy = false;
    register();
    expect(commands()).toEqual([]);
  });

  it.each<[string, Scopes, boolean, string[]]>([
    ['新しい設定の true は旧設定の false に勝つ', { globalValue: true }, false, [DOC_CHECK_COMMAND]],
    ['新しい設定の false は旧設定の true に勝つ', { globalValue: false }, true, []],
    ['ワークスペースの値はユーザーの値に勝つ', { globalValue: true, workspaceValue: false }, true, []],
  ])('%s', (_name, own, legacy, expected) => {
    state.own = own;
    state.legacy = legacy;
    register();
    expect(commands()).toEqual(expected);
  });

  it.each(['anytimeAgent.docCheckHook', 'anytimeMarkdown.claudeDocCheckHook'])(
    '%s を変えると、再読み込みなしに外す',
    (key) => {
      register();
      state.own = { workspaceValue: false };
      change('anytimeAgent.showUsage');
      expect(commands()).toEqual([DOC_CHECK_COMMAND]);
      change(key);
      expect(commands()).toEqual([]);
    },
  );
});
