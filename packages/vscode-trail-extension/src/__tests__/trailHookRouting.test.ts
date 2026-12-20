// 生成したフックを実行し、記録の宛先を確かめる。
// 設定ポートに別ウィンドウの daemon がいる状況を、宛先ファイルを持たない HTTP サーバーで再現する。
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { claimStopHookSpool } from '@anytime-markdown/agent-core';
import { serverEndpointPath, writeServerEndpoint } from '@anytime-markdown/trail-activity/serverEndpoint';

interface Received {
  readonly path: string;
  readonly body: Record<string, unknown>;
}

interface FakeDaemon {
  readonly server: Server;
  readonly url: string;
  readonly received: Received[];
}

async function startDaemon(): Promise<FakeDaemon> {
  const received: Received[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => { raw += c.toString(); });
    req.on('end', () => {
      received.push({ path: req.url ?? '', body: JSON.parse(raw) as Record<string, unknown> });
      res.end('{"ok":true}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, received };
}

const SESSION_ID = 'sess-route';
const CORRECTION = 'やり直して "quoted" $HOME';

describe('Trail hooks routing', () => {
  let home: string;
  let workspace: string;
  let mine: FakeDaemon;

  beforeEach(async () => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'trail-route-home-')));
    workspace = realpathSync(mkdtempSync(join(tmpdir(), 'trail-route-ws-')));
    mkdirSync(join(home, '.claude'));
    jest.resetModules();
    jest.doMock('node:os', () => ({ ...jest.requireActual<typeof import('node:os')>('node:os'), homedir: () => home }));
    const { setupTrailHooks } = require('@anytime-markdown/vscode-common') as typeof import('@anytime-markdown/vscode-common');
    expect(setupTrailHooks()).toBe(true);
    mine = await startDaemon();
  });

  afterEach(async () => {
    jest.dontMock('node:os');
    await new Promise((resolve) => mine.server.close(resolve));
    rmSync(home, { recursive: true, force: true });
    rmSync(workspace, { recursive: true, force: true });
  });

  /** フックを実行する。HTTP サーバーが同じプロセスにいるため、同期実行にはできない。 */
  async function runHook(name: string, cwd: string, env: Record<string, string> = {}): Promise<void> {
    const inherited = { ...process.env };
    delete inherited['ANYTIME_TRAIL_PORT'];
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        'bash',
        [join(home, '.claude', 'scripts', name)],
        { cwd, env: { ...inherited, HOME: home, ...env } },
        (err) => (err ? reject(err) : resolve()),
      );
      child.stdin?.end(JSON.stringify({ session_id: SESSION_ID, cwd, prompt: CORRECTION, transcript_path: '' }));
    });
  }

  const defaultDb = (root: string): string => join(root, '.anytime', 'trail', 'db', 'activity.db');
  const gitInit = (dir: string): void => {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: dir });
  };

  it('token-budget は作業フォルダーの DB を開いている daemon へ送る（サブフォルダーからも）', async () => {
    writeServerEndpoint(defaultDb(workspace), mine.url);
    const sub = join(workspace, 'packages', 'a');
    mkdirSync(sub, { recursive: true });
    await runHook('token-budget.sh', sub);
    expect(mine.received).toEqual([{ path: '/api/trail/token-budget', body: { sessionId: SESSION_ID } }]);
  });

  it('リポジトリの外にある worktree からは、本体のフォルダーの daemon へ送る', async () => {
    gitInit(workspace);
    writeServerEndpoint(defaultDb(workspace), mine.url);
    const worktree = join(home, 'wt');
    execFileSync('git', ['worktree', 'add', '-q', worktree, '-b', 'wt'], { cwd: workspace });
    await runHook('token-budget.sh', worktree);
    expect(mine.received).toHaveLength(1);
  });

  it.each([
    ['相対パス', (root: string) => join(root, 'custom-db'), () => 'custom-db'],
    ['絶対パス', (root: string) => join(root, 'abs-db'), (root: string) => join(root, 'abs-db')],
  ])('lep.json で DB の保存先を変えていても見つける: %s', async (_name, dbDir, setting) => {
    mkdirSync(join(workspace, '.anytime', 'trail'), { recursive: true });
    writeFileSync(
      join(workspace, '.anytime', 'trail', 'lep.json'),
      JSON.stringify({ database: { storagePath: setting(workspace) } }),
    );
    writeServerEndpoint(join(dbDir(workspace), 'activity.db'), mine.url);
    await runHook('token-budget.sh', workspace);
    expect(mine.received).toHaveLength(1);
  });

  it.each([
    ['書いたプロセスが終了している', { pid: 2 ** 22 + 1, startTime: null }],
    ['pid が別のプロセスに再利用されている', { pid: process.pid, startTime: '1' }],
  ])('daemon が稼働していなければ送らない: %s', async (_name, identity) => {
    const file = serverEndpointPath(defaultDb(workspace));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, JSON.stringify({ url: mine.url, ...identity }));
    await runHook('token-budget.sh', workspace);
    expect(mine.received).toEqual([]);
  });

  it('ローカル以外の URL へは送らない', async () => {
    writeServerEndpoint(defaultDb(workspace), mine.url.replace('127.0.0.1', '127.0.0.1.nip.invalid'));
    await runHook('token-budget.sh', workspace);
    expect(mine.received).toEqual([]);
  });

  it('ANYTIME_TRAIL_PORT を明示した場合はそのポートへ送る', async () => {
    await runHook('token-budget.sh', workspace, { ANYTIME_TRAIL_PORT: new URL(mine.url).port });
    expect(mine.received).toHaveLength(1);
  });

  it('user-feedback は送信せず spool に残す（宛先は drain する拡張が決める）', async () => {
    gitInit(workspace);
    await runHook('user-feedback.sh', workspace, { ANYTIME_TRAIL_PORT: new URL(mine.url).port });
    expect(mine.received).toEqual([]);
    const { events } = claimStopHookSpool(join(workspace, '.git', 'anytime'));
    expect(events).toEqual([
      { kind: 'user_feedback', payload: { sessionId: SESSION_ID, occurredAt: expect.any(String), prompt: CORRECTION } },
    ]);
  });

  it.each([
    ['user-feedback.sh', '/api/trail/user-feedback'],
    ['flight-review.sh', '/api/trail/flight-reviews'],
  ])('git の外では、作業フォルダーの daemon へ直接送る: %s', async (name, path) => {
    writeServerEndpoint(defaultDb(workspace), mine.url);
    await runHook(name, workspace);
    expect(mine.received.map((r) => r.path)).toEqual([path]);
    expect(mine.received[0]?.body['sessionId']).toBe(SESSION_ID);
    expect(existsSync(join(workspace, '.git'))).toBe(false);
  });
});
