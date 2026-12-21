import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as vscode from 'vscode';

import {
  reconcileMcpServerRegistration,
  registerMcpServerToJson,
} from '../mcpJsonRegistration';
import type { McpJsonRegistrationOptions, McpRegistrationLogger } from '../mcpJsonRegistration';

const mockVscode = vscode as unknown as {
  workspace: { isTrusted: boolean; workspaceFolders: Array<{ uri: { fsPath: string } }> | undefined };
  window: {
    showInformationMessage: jest.Mock;
    showWarningMessage: jest.Mock;
    showErrorMessage: jest.Mock;
  };
  __resetVscodeMock: () => void;
};

function makeLogger(): McpRegistrationLogger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    info: (m) => lines.push(`INFO ${m}`),
    warn: (m) => lines.push(`WARN ${m}`),
    error: (m) => lines.push(`ERROR ${m}`),
  };
}

describe('mcpJsonRegistration', () => {
  let dir: string;
  let logger: ReturnType<typeof makeLogger>;
  let options: McpJsonRegistrationOptions;

  const mcpJson = () => path.join(dir, '.mcp.json');
  const readMcpJson = () => fs.readFileSync(mcpJson(), 'utf-8');

  beforeEach(() => {
    mockVscode.__resetVscodeMock();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-registration-'));
    mockVscode.workspace.workspaceFolders = [{ uri: { fsPath: dir } }];
    logger = makeLogger();
    options = {
      serverName: 'mcp-test',
      displayName: 'Anytime Test',
      buildEntry: (workspaceRoot) => ({
        command: '/usr/bin/node',
        args: ['/ext/dist/server.js'],
        env: { ANYTIME_TEST_ROOT: workspaceRoot },
      }),
      logger,
    };
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('未信頼のワークスペース', () => {
    beforeEach(() => {
      mockVscode.workspace.isTrusted = false;
    });

    test('自動登録は .mcp.json を作らない', () => {
      reconcileMcpServerRegistration(options);
      expect(fs.existsSync(mcpJson())).toBe(false);
    });

    test('手動登録も .mcp.json を作らず、理由を知らせる', async () => {
      await registerMcpServerToJson(options);
      expect(fs.existsSync(mcpJson())).toBe(false);
      expect(mockVscode.window.showErrorMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('reconcileMcpServerRegistration', () => {
    test('ファイル不在: エントリを作成する', () => {
      reconcileMcpServerRegistration(options);
      const parsed = JSON.parse(readMcpJson());
      expect(parsed.mcpServers['mcp-test']).toEqual({
        command: '/usr/bin/node',
        args: ['/ext/dist/server.js'],
        env: { ANYTIME_TEST_ROOT: dir, ELECTRON_RUN_AS_NODE: '1' },
      });
    });

    test('他サーバーの設定は保持する', () => {
      fs.writeFileSync(mcpJson(), JSON.stringify({ mcpServers: { other: { command: 'x', args: [] } } }));
      reconcileMcpServerRegistration(options);
      const parsed = JSON.parse(readMcpJson());
      expect(parsed.mcpServers.other).toEqual({ command: 'x', args: [] });
      expect(parsed.mcpServers['mcp-test']).toBeDefined();
    });

    test('既存エントリ: 内容が異なっても上書きしない（ユーザーのカスタム構成を保護）', () => {
      const custom = JSON.stringify(
        { mcpServers: { 'mcp-test': { command: 'npx', args: ['tsx', 'src/stdio.ts'], env: { ELECTRON_RUN_AS_NODE: '1' } } } },
        null,
        2,
      );
      fs.writeFileSync(mcpJson(), custom);
      reconcileMcpServerRegistration(options);
      // バイト単位で不変であることまで見る（整形し直しも「触った」に含める）
      expect(readMcpJson()).toBe(custom);
      expect(logger.lines.some((l) => l.includes('WARN') && l.includes('skip (customized)'))).toBe(true);
    });

    test('パース不能 JSON: 書き換えない・退避もしない', () => {
      fs.writeFileSync(mcpJson(), '{ this is not json');
      reconcileMcpServerRegistration(options);
      expect(readMcpJson()).toBe('{ this is not json');
      expect(fs.readdirSync(dir)).toEqual(['.mcp.json']);
      expect(logger.lines.some((l) => l.includes('skip (unparseable)'))).toBe(true);
    });

    test('ワークスペース未オープン: 何も書かない', () => {
      mockVscode.workspace.workspaceFolders = undefined;
      reconcileMcpServerRegistration(options);
      expect(fs.existsSync(mcpJson())).toBe(false);
    });

    test('UI 通知を出さない（自動経路のポリシー）', () => {
      reconcileMcpServerRegistration(options);
      expect(mockVscode.window.showInformationMessage).not.toHaveBeenCalled();
      expect(mockVscode.window.showWarningMessage).not.toHaveBeenCalled();
      expect(mockVscode.window.showErrorMessage).not.toHaveBeenCalled();
    });

    test('陳腐化したエントリを更新し、理由と Claude Code 再起動を通知する', () => {
      fs.writeFileSync(
        mcpJson(),
        JSON.stringify({
          mcpServers: {
            'mcp-test': {
              command: '/usr/bin/node',
              args: ['/ext/old/server.js'],
              env: { ANYTIME_TEST_ROOT: dir },
            },
          },
        }),
      );
      reconcileMcpServerRegistration(options);
      expect(JSON.parse(readMcpJson()).mcpServers['mcp-test'].args).toEqual([
        '/ext/dist/server.js',
      ]);
      expect(mockVscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
      const message = mockVscode.window.showInformationMessage.mock.calls[0][0] as string;
      expect(message).toContain('args-missing:/ext/old/server.js');
      expect(message).toContain('Claude Code');
      expect(message).toContain('再起動');
    });

    test('customized では書き込まない', () => {
      const custom = JSON.stringify({
        mcpServers: { 'mcp-test': { command: 'npx', args: ['tsx', 'src/server.ts'], env: { ELECTRON_RUN_AS_NODE: '1' } } },
      });
      fs.writeFileSync(mcpJson(), custom);
      reconcileMcpServerRegistration(options);
      expect(readMcpJson()).toBe(custom);
      expect(mockVscode.window.showInformationMessage).not.toHaveBeenCalled();
    });

    test('書き込み直前の再読込を基に書き、同時追加された他サーバーを保持する', () => {
      fs.writeFileSync(mcpJson(), JSON.stringify({ mcpServers: {} }));
      let built = false;
      reconcileMcpServerRegistration({
        ...options,
        buildEntry: (workspaceRoot) => {
          if (!built) {
            built = true;
            fs.writeFileSync(
              mcpJson(),
              JSON.stringify({
                mcpServers: { concurrent: { command: 'npx', args: ['other-server'] } },
              }),
            );
          }
          return {
            command: '/usr/bin/node',
            args: ['/ext/dist/server.js'],
            env: { ANYTIME_TEST_ROOT: workspaceRoot },
          };
        },
      });
      const parsed = JSON.parse(readMcpJson());
      expect(parsed.mcpServers.concurrent).toEqual({ command: 'npx', args: ['other-server'] });
      expect(parsed.mcpServers['mcp-test']).toBeDefined();
    });

    test('更新時も利用者の未知フィールド・管理外 env を保ち、noticeDetail を通知へ付ける', () => {
      fs.writeFileSync(
        mcpJson(),
        JSON.stringify({
          mcpServers: {
            'mcp-test': {
              command: '/usr/bin/node',
              args: ['/ext/old/server.js'],
              cwd: dir,
              env: { ANYTIME_TEST_ROOT: dir, ANYTIME_TEST_DOC_DB: '/ws/catalog.db' },
            },
          },
        }),
      );
      reconcileMcpServerRegistration({ ...options, noticeDetail: () => ' (port 19841)' });
      expect(JSON.parse(readMcpJson()).mcpServers['mcp-test']).toEqual({
        command: '/usr/bin/node',
        args: ['/ext/dist/server.js'],
        cwd: dir,
        env: { ANYTIME_TEST_ROOT: dir, ANYTIME_TEST_DOC_DB: '/ws/catalog.db', ELECTRON_RUN_AS_NODE: '1' },
      });
      const message = mockVscode.window.showInformationMessage.mock.calls[0][0] as string;
      expect(message).toContain('(port 19841)');
    });

    test('既存エントリに起動用 env が無ければそのキーだけを追加する', () => {
      fs.writeFileSync(mcpJson(), JSON.stringify({ mcpServers: { 'mcp-test': {
        command: '/usr/bin/node', args: ['/ext/dist/server.js'], cwd: dir,
        env: { ANYTIME_TEST_ROOT: dir, USER_KEY: 'keep' },
      } } }));
      reconcileMcpServerRegistration(options);
      expect(JSON.parse(readMcpJson()).mcpServers['mcp-test']).toEqual({
        command: '/usr/bin/node', args: ['/ext/dist/server.js'], cwd: dir,
        env: { ANYTIME_TEST_ROOT: dir, USER_KEY: 'keep', ELECTRON_RUN_AS_NODE: '1' },
      });
      expect(mockVscode.window.showInformationMessage.mock.calls[0][0]).toContain('env-drift:ELECTRON_RUN_AS_NODE');
    });

    test('拡張固有の managedEnvKeys と起動用 env を共に更新する', () => {
      const trailOptions = { ...options, managedEnvKeys: ['TRAIL_WORKSPACE_PATH'],
        buildEntry: (workspaceRoot: string) => ({
          command: '/usr/bin/node', args: ['/ext/dist/server.js'],
          env: { TRAIL_WORKSPACE_PATH: workspaceRoot },
        }),
      };
      fs.writeFileSync(mcpJson(), JSON.stringify({ mcpServers: { 'mcp-test': {
        command: '/usr/bin/node', args: ['/ext/dist/server.js'], cwd: dir,
        env: { TRAIL_WORKSPACE_PATH: '/old', USER_KEY: 'keep' },
      } } }));
      reconcileMcpServerRegistration(trailOptions);
      expect(JSON.parse(readMcpJson()).mcpServers['mcp-test']).toEqual({
        command: '/usr/bin/node', args: ['/ext/dist/server.js'], cwd: dir,
        env: { TRAIL_WORKSPACE_PATH: dir, USER_KEY: 'keep', ELECTRON_RUN_AS_NODE: '1' },
      });
    });

    test('廃止 env の除去だけが理由なら command / args は書き換えない', () => {
      fs.writeFileSync(
        mcpJson(),
        JSON.stringify({
          mcpServers: {
            'mcp-test': {
              command: 'npx',
              args: ['tsx', 'src/server.ts'],
              env: { ANYTIME_TEST_ROOT: dir, OBSOLETE_KEY: 'x' },
            },
          },
        }),
      );
      reconcileMcpServerRegistration({ ...options, obsoleteEnvKeys: ['OBSOLETE_KEY'] });
      expect(JSON.parse(readMcpJson()).mcpServers['mcp-test']).toEqual({
        command: 'npx',
        args: ['tsx', 'src/server.ts'],
        env: { ANYTIME_TEST_ROOT: dir, ELECTRON_RUN_AS_NODE: '1' },
      });
    });
  });

  describe('registerMcpServerToJson', () => {
    test('既存エントリを上書きする（手動経路）', async () => {
      fs.writeFileSync(
        mcpJson(),
        JSON.stringify({ mcpServers: { 'mcp-test': { command: 'stale', args: [] } } }),
      );
      await registerMcpServerToJson(options);
      const parsed = JSON.parse(readMcpJson());
      expect(parsed.mcpServers['mcp-test'].command).toBe('/usr/bin/node');
      expect(mockVscode.window.showInformationMessage).toHaveBeenCalledWith(
        'Anytime Test: mcp-test を .mcp.json に更新しました',
        'ファイルを開く',
      );
    });

    test('新規作成時の通知は「追加」', async () => {
      await registerMcpServerToJson(options);
      expect(JSON.parse(readMcpJson()).mcpServers['mcp-test'].env.ELECTRON_RUN_AS_NODE).toBe('1');
      expect(mockVscode.window.showInformationMessage).toHaveBeenCalledWith(
        'Anytime Test: mcp-test を .mcp.json に追加しました',
        'ファイルを開く',
      );
    });

    test('noticeDetail / logDetail が通知とログへ付く（trail のポート表示互換）', async () => {
      await registerMcpServerToJson({
        ...options,
        noticeDetail: () => ' (port 19841)',
        logDetail: () => ' (port=19841)',
      });
      expect(mockVscode.window.showInformationMessage).toHaveBeenCalledWith(
        'Anytime Test: mcp-test を .mcp.json に追加しました (port 19841)',
        'ファイルを開く',
      );
      expect(logger.lines.some((l) => l.includes('(port=19841)'))).toBe(true);
    });

    test('パース不能 JSON: .bak へ退避してから新規作成する', async () => {
      fs.writeFileSync(mcpJson(), '{ broken');
      await registerMcpServerToJson(options);
      const backups = fs.readdirSync(dir).filter((f) => f.includes('.bak.'));
      expect(backups).toHaveLength(1);
      expect(fs.readFileSync(path.join(dir, backups[0]), 'utf-8')).toBe('{ broken');
      expect(JSON.parse(readMcpJson()).mcpServers['mcp-test']).toBeDefined();
      expect(mockVscode.window.showWarningMessage).toHaveBeenCalled();
    });

    // JSON として妥当でも形が違う入力。配列は `arr['name'] = entry` が stringify で
    // 落ちるため、素通しすると「追加しました」と通知しながらエントリが消える。
    test.each([
      ['mcpServers が配列', '{"mcpServers":[]}'],
      ['mcpServers が文字列', '{"mcpServers":"nope"}'],
      ['root が配列', '[]'],
    ])('形が不正な .mcp.json (%s): 退避してから作り直し、エントリが実際に書かれる', async (_label, raw) => {
      fs.writeFileSync(mcpJson(), raw);
      await registerMcpServerToJson(options);

      const backups = fs.readdirSync(dir).filter((f) => f.includes('.bak.'));
      expect(backups).toHaveLength(1);
      expect(fs.readFileSync(path.join(dir, backups[0]), 'utf-8')).toBe(raw);
      // 通知だけ成功して中身が空、という状態にならないことまで見る
      expect(JSON.parse(readMcpJson()).mcpServers['mcp-test']).toEqual({
        command: '/usr/bin/node',
        args: ['/ext/dist/server.js'],
        env: { ANYTIME_TEST_ROOT: dir, ELECTRON_RUN_AS_NODE: '1' },
      });
    });

    test('ワークスペース未オープン: エラー通知を出して何も書かない', async () => {
      mockVscode.workspace.workspaceFolders = undefined;
      await registerMcpServerToJson(options);
      expect(mockVscode.window.showErrorMessage).toHaveBeenCalledWith(
        'Anytime Test: ワークスペースが開かれていません。',
      );
      expect(fs.existsSync(mcpJson())).toBe(false);
    });

    test('tmp 残骸を残さない', async () => {
      await registerMcpServerToJson(options);
      expect(fs.readdirSync(dir)).toEqual(['.mcp.json']);
    });
  });
});
