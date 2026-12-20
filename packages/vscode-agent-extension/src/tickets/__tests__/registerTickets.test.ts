import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';

/**
 * git の実行基点（cwd）が**チケットリポジトリ**であることを固定する。
 *
 * ボードはワークスペース自身の origin から repo/branch を推定していたため、
 * 別リポジトリに置かれたチケットを見つけられなかった（実運用でワークスペースは
 * anytime-markdown、チケットは anytime-ticket）。純粋関数 `resolveTicketsRepoRoot`
 * のテストだけでは、その戻り値が実際に `git()` へ渡っているかを保証できない。
 * ここでは配線そのもの（`execFile` に渡る cwd）を検証する。
 */
const execFileMock = jest.fn();
jest.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => execFileMock(...args),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires -- モック定義後に読み込む必要がある
const { registerTicketsFeature } = require('../registerTickets') as typeof import('../registerTickets');

const TICKETS_DIR = '/Shared/anytime-ticket';
const WORKSPACE_ROOT = '/ws';

async function waitUntil(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('timeout');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

interface GitCall {
  file: string;
  args: string[];
  cwd: string;
}

/** `execFile` へ渡った (args, cwd) を取り出す。promisify 経由なので末尾はコールバック。 */
function gitCalls(): GitCall[] {
  return execFileMock.mock.calls.map((call) => ({
    file: call[0] as string,
    args: call[1] as string[],
    cwd: (call[2] as { cwd: string }).cwd,
  }));
}

/**
 * `readTicketConfig` は「明示的に設定されているか」を `inspect()` で見る。
 * `get()` だけのモックでは全て未設定扱いになり、既定（local-git）へ落ちるため、
 * テストが意図したプロバイダを選べるよう `inspect()` も返す。
 */
function configurationMock(configured: string, provider: string) {
  return (section: string) => ({
    get: (key: string) =>
      section === 'anytimeAgent.tickets' && key === 'directory' ? configured : '',
    inspect: (key: string) =>
      section === 'anytimeAgent.tickets' && key === 'provider'
        ? { globalValue: provider }
        : undefined,
    update: jest.fn(),
  });
}

function setup(configured: string, provider = 'github-contents'): { runSignIn: () => Promise<void> } {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();

  (vscode.commands.registerCommand as jest.Mock).mockImplementation(
    (id: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(id, handler);
      return { dispose: jest.fn() };
    },
  );
  (vscode.workspace.getConfiguration as jest.Mock).mockImplementation(
    configurationMock(configured, provider),
  );
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    value: [{ uri: { fsPath: WORKSPACE_ROOT } }],
    configurable: true,
  });
  (vscode.authentication.getSession as jest.Mock).mockResolvedValue(undefined);

  // promisify(execFile) の既定ラップはコールバックの第 2 引数を解決値にする。
  execFileMock.mockImplementation((...args: unknown[]) => {
    const cb = args[args.length - 1] as (e: unknown, v: unknown) => void;
    const gitArgs = args[1] as string[];
    const stdout = gitArgs.includes('remote')
      ? 'git@github.com:anytime-trial/anytime-ticket.git\n'
      : 'main\n';
    cb(null, { stdout, stderr: '' });
  });

  const context = { subscriptions: [], extensionUri: { fsPath: '/ext' } };
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  registerTicketsFeature(context as never, logger);

  const signIn = handlers.get('anytime-agent.tickets.signIn');
  if (!signIn) {
    throw new Error('signIn コマンドが登録されていない（配線が変わった可能性）');
  }
  return { runSignIn: async () => void (await signIn()) };
}

/** open コマンドを実行し、webview の 'ready' 到達までを再現する。 */
async function openPanel(
  configured: string,
  provider = 'github-contents',
): Promise<{
  fireReady: () => Promise<void>;
  send: (message: unknown) => Promise<void>;
  warnCalls: () => unknown[][];
}> {
  const handlers = new Map<string, (...a: unknown[]) => unknown>();
  let onMessage: ((m: unknown) => unknown) | undefined;

  (vscode.commands.registerCommand as jest.Mock).mockImplementation(
    (id: string, h: (...a: unknown[]) => unknown) => {
      handlers.set(id, h);
      return { dispose: jest.fn() };
    },
  );
  (vscode.workspace.getConfiguration as jest.Mock).mockImplementation(
    configurationMock(configured, provider),
  );
  Object.defineProperty(vscode.workspace, 'workspaceFolders', {
    value: [{ uri: { fsPath: WORKSPACE_ROOT } }],
    configurable: true,
  });
  // 未サインイン（トークンが取れない）状態を作る
  (vscode.authentication.getSession as jest.Mock).mockResolvedValue(undefined);
  (vscode.window.showWarningMessage as jest.Mock).mockResolvedValue(undefined);
  (vscode.window.createWebviewPanel as jest.Mock).mockImplementation(() => ({
    webview: {
      html: '',
      cspSource: 'vscode-webview:',
      asWebviewUri: (u: unknown) => u,
      onDidReceiveMessage: (l: (m: unknown) => unknown) => {
        onMessage = l;
        return { dispose: jest.fn() };
      },
      postMessage: jest.fn(),
    },
    onDidDispose: jest.fn(),
    reveal: jest.fn(),
    dispose: jest.fn(),
  }));
  execFileMock.mockImplementation((...args: unknown[]) => {
    const cb = args[args.length - 1] as (e: unknown, v: unknown) => void;
    const gitArgs = args[1] as string[];
    cb(null, {
      stdout: gitArgs.includes('remote')
        ? 'git@github.com:anytime-trial/anytime-ticket.git\n'
        : 'main\n',
      stderr: '',
    });
  });

  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  registerTicketsFeature(
    { subscriptions: [], extensionUri: { fsPath: '/ext' } } as never,
    logger,
  );
  await handlers.get('anytime-agent.tickets.open')!();

  return {
    fireReady: async () => {
      await onMessage?.({ type: 'ready' });
      await new Promise((r) => setImmediate(r));
    },
    send: async (message) => {
      await onMessage?.(message);
    },
    warnCalls: () => (logger.warn as jest.Mock).mock.calls,
  };
}

describe('registerTicketsFeature の git 実行基点', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('tickets.directory が設定されていればそこを cwd にする（ワークスペースではない）', async () => {
    const { runSignIn } = setup(TICKETS_DIR);
    await runSignIn();

    const calls = gitCalls();
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.cwd).toBe(TICKETS_DIR);
    }
    expect(calls.map((c) => c.cwd)).not.toContain(WORKSPACE_ROOT);
  });

  it('remote と現在ブランチをチケットリポジトリから引く', async () => {
    const { runSignIn } = setup(TICKETS_DIR);
    await runSignIn();

    const args = gitCalls().map((c) => c.args.join(' '));
    expect(args).toContain('remote get-url origin');
    expect(args).toContain('rev-parse --abbrev-ref HEAD');
  });

  it('tickets.directory が .tickets 自体でも親をリポジトリルートとして使う', async () => {
    const { runSignIn } = setup(`${TICKETS_DIR}/.tickets`);
    await runSignIn();

    for (const call of gitCalls()) {
      expect(call.cwd).toBe(TICKETS_DIR);
      // コマンド名だけで起動すると、Windows でリポジトリ直下の git.exe が実行され得る
      expect(path.isAbsolute(call.file)).toBe(true);
    }
  });

  it('解決できなければ git を実行しない', async () => {
    const { runSignIn } = setup('');
    await runSignIn();

    expect(execFileMock).not.toHaveBeenCalled();
  });
});

describe('サインイン導線と resolveContext の呼び出し回数', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('open だけでは resolveContext を呼ばない（ready 到達時に 1 度だけ解決する）', async () => {
    const panel = await openPanel(TICKETS_DIR);

    // open 時点で git を叩いていたら、ready 後の解決と合わせて二重になる
    expect(execFileMock).not.toHaveBeenCalled();

    await panel.fireReady();
    const remoteCalls = gitCalls().filter((c) => c.args.includes('remote'));
    expect(remoteCalls).toHaveLength(1);
  });

  it('未サインインなら init 送信時にサインインを促す', async () => {
    const panel = await openPanel(TICKETS_DIR);
    await panel.fireReady();

    expect(vscode.window.showWarningMessage as jest.Mock).toHaveBeenCalledTimes(1);
    const message = (vscode.window.showWarningMessage as jest.Mock).mock.calls[0][0] as string;
    expect(message).toContain('サインイン');
  });

  it('促すのは 1 度だけ（init が複数回来ても通知を積まない）', async () => {
    const panel = await openPanel(TICKETS_DIR);
    await panel.fireReady();
    await panel.fireReady();

    expect(vscode.window.showWarningMessage as jest.Mock).toHaveBeenCalledTimes(1);
  });

  it('リポジトリが解決できないときは促さない（空状態の案内で足りる）', async () => {
    const panel = await openPanel('');
    await panel.fireReady();

    expect(vscode.window.showWarningMessage as jest.Mock).not.toHaveBeenCalled();
  });
});

describe('local-git プロバイダの配線', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('GitHub 認証を一切要求しない（トークンが無くてもボードが機能する）', async () => {
    const panel = await openPanel(TICKETS_DIR, 'local-git');
    await panel.fireReady();

    // 実機で「GitHub 認証セッションがありません」が解消されなかった原因は、
    // 認証必須の経路しか無かったこと。local-git では getSession に触れないことを固定する。
    expect(vscode.authentication.getSession as jest.Mock).not.toHaveBeenCalled();
    expect(vscode.window.showWarningMessage as jest.Mock).not.toHaveBeenCalled();
  });

  it('LocalGitProvider が実際に生成され、init の保存先がチケットリポジトリを指す', async () => {
    // 否定形（認証を呼ばない・remote を引かない）だけでは、プロバイダが正しい
    // repoRoot で生成されたかを検出できない。init に載る保存先ラベルで正の疎通を固定する。
    const panel = await openPanel(TICKETS_DIR, 'local-git');
    await panel.fireReady();

    const posted = (vscode.window.createWebviewPanel as jest.Mock).mock.results[0].value.webview
      .postMessage as jest.Mock;
    const init = posted.mock.calls.map((c) => c[0]).find((m) => m?.type === 'init');
    expect(init.source).toEqual({ label: TICKETS_DIR });
  });

  it('remote / ブランチを引かない（remote 未設定のクローンでも開ける）', async () => {
    const panel = await openPanel(TICKETS_DIR, 'local-git');
    await panel.fireReady();

    const args = gitCalls().map((c) => c.args.join(' '));
    expect(args).not.toContain('remote get-url origin');
    expect(args).not.toContain('rev-parse --abbrev-ref HEAD');
  });

  it('コメント著者名はチケットリポジトリの git config から引く', async () => {
    const panel = await openPanel(TICKETS_DIR, 'local-git');
    await panel.fireReady();

    const configCalls = gitCalls().filter((c) => c.args.join(' ') === 'config user.name');
    expect(configCalls).toHaveLength(1);
    expect(configCalls[0].cwd).toBe(TICKETS_DIR);
  });

  it('push 先が無ければ、保存がこの PC に留まっていることを画面で 1 度だけ知らせる', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'register-tickets-'));
    try {
      const panel = await openPanel(root, 'local-git');
      await panel.fireReady();
      execFileMock.mockImplementation((...args: unknown[]) => {
        const cb = args[args.length - 1] as (e: unknown, v?: unknown) => void;
        if (!(args[1] as string[]).includes('push')) return cb(null, { stdout: '', stderr: '' });
        cb(Object.assign(new Error('failed'), { stderr: 'fatal: No configured push destination.' }));
      });
      const posted = (vscode.window.createWebviewPanel as jest.Mock).mock.results[0].value.webview
        .postMessage as jest.Mock;
      for (const id of ['1', '2']) {
        await panel.send({
          type: 'rpc',
          id,
          method: 'create',
          params: { title: id, status: 'backlog', priority: 'medium' },
        });
        await waitUntil(() => posted.mock.calls.some(([m]) => m.type === 'rpcResult' && m.id === id));
      }

      const warnings = (vscode.window.showWarningMessage as jest.Mock).mock.calls.map(([m]) => m as string);
      expect(warnings).toEqual([expect.stringContaining('push 先')]);
      expect(panel.warnCalls().filter(([m]) => String(m).includes('push 先'))).toHaveLength(2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('サインインコマンドは「不要」と伝える（成功したと誤解させない）', async () => {
    const { runSignIn } = setup(TICKETS_DIR, 'local-git');
    await runSignIn();

    expect(vscode.window.showErrorMessage as jest.Mock).not.toHaveBeenCalled();
    const message = (vscode.window.showInformationMessage as jest.Mock).mock.calls[0][0] as string;
    expect(message).toContain('不要');
  });

  it('旧キー(...github.provider)だけが設定されていればそちらを尊重する', async () => {
    (vscode.commands.registerCommand as jest.Mock).mockImplementation(() => ({ dispose: jest.fn() }));
    (vscode.workspace.getConfiguration as jest.Mock).mockImplementation((section: string) => ({
      get: (key: string) =>
        section === 'anytimeAgent.tickets' && key === 'directory' ? TICKETS_DIR : '',
      inspect: (key: string) =>
        section === 'anytimeAgent.tickets.github' && key === 'provider'
          ? { globalValue: 'github-contents' }
          : undefined,
      update: jest.fn(),
    }));
    Object.defineProperty(vscode.workspace, 'workspaceFolders', {
      value: [{ uri: { fsPath: WORKSPACE_ROOT } }],
      configurable: true,
    });
    (vscode.authentication.getSession as jest.Mock).mockResolvedValue(undefined);
    execFileMock.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (e: unknown, v: unknown) => void;
      cb(null, { stdout: 'git@github.com:o/r.git\n', stderr: '' });
    });

    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const handlers = new Map<string, (...a: unknown[]) => unknown>();
    (vscode.commands.registerCommand as jest.Mock).mockImplementation(
      (id: string, h: (...a: unknown[]) => unknown) => {
        handlers.set(id, h);
        return { dispose: jest.fn() };
      },
    );
    registerTicketsFeature({ subscriptions: [], extensionUri: { fsPath: '/ext' } } as never, logger);
    await handlers.get('anytime-agent.tickets.signIn')!();

    // 旧キーの github-contents が効いていれば remote を引きに行く（local-git は引かない）
    expect(gitCalls().map((c) => c.args.join(' '))).toContain('remote get-url origin');
    expect((logger.warn as jest.Mock).mock.calls.flat().join(' ')).toContain('非推奨');
  });
});
