// 生成したフックを実行し、記録の宛先を確かめる。
// 設定ポートに別ウィンドウの daemon がいる状況を、宛先ファイルを持たない HTTP サーバーで再現する。
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { claimStopHookSpool } from '@anytime-markdown/agent-core';
import { serverEndpointPath, writeServerEndpoint } from '@anytime-markdown/trail-activity/serverEndpoint';
import { loadLepConfig } from '@anytime-markdown/trail-server/config';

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
  /** この root を、url の daemon が DB を開いているワークスペースにする。 */
  const openWorkspace = (root: string, url: string, db = defaultDb(root)): void => {
    writeServerEndpoint(db, url);
    writeFileSync(db, '');
  };
  const writeLep = (root: string, storagePath: string, name = 'lep.json'): void => {
    mkdirSync(join(root, '.anytime', 'trail'), { recursive: true });
    writeFileSync(join(root, '.anytime', 'trail', name), JSON.stringify({ database: { storagePath } }));
  };
  const resolveUrl = (cwd: string): string => {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
    delete env['ANYTIME_TRAIL_PORT'];
    const lib = join(home, '.claude', 'scripts', 'lib', 'trail-server-url.cjs');
    return execFileSync('node', [lib, cwd], { env, encoding: 'utf8' });
  };
  const spooledKinds = (repo: string): string[] =>
    claimStopHookSpool(join(repo, '.git', 'anytime')).events.map((e) => e.kind);
  const gitInit = (dir: string): void => {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: dir });
  };

  it('token-budget は作業フォルダーの DB を開いている daemon へ送る（サブフォルダーからも）', async () => {
    openWorkspace(workspace, mine.url);
    const sub = join(workspace, 'packages', 'a');
    mkdirSync(sub, { recursive: true });
    await runHook('token-budget.sh', sub);
    expect(mine.received).toEqual([{ path: '/api/trail/token-budget', body: { sessionId: SESSION_ID } }]);
  });

  it('リポジトリの外にある worktree からは、本体のフォルダーの daemon へ送る', async () => {
    gitInit(workspace);
    openWorkspace(workspace, mine.url);
    const worktree = join(home, 'wt');
    execFileSync('git', ['worktree', 'add', '-q', worktree, '-b', 'wt'], { cwd: workspace });
    await runHook('token-budget.sh', worktree);
    expect(mine.received).toHaveLength(1);
  });

  it.each([
    ['相対パス', (root: string) => join(root, 'custom-db'), () => 'custom-db'],
    ['絶対パス', (root: string) => join(root, 'abs-db'), (root: string) => join(root, 'abs-db')],
  ])('lep.json で DB の保存先を変えていても見つける: %s', async (_name, dbDir, setting) => {
    writeLep(workspace, setting(workspace));
    openWorkspace(workspace, mine.url, join(dbDir(workspace), 'activity.db'));
    await runHook('token-budget.sh', workspace);
    expect(mine.received).toHaveLength(1);
  });

  it.each([
    ['書いたプロセスが終了している', { pid: 2 ** 22 + 1, startTime: null }],
    ['pid が別のプロセスに再利用されている', { pid: process.pid, startTime: '1' }],
  ])('daemon が稼働していなければ送らない: %s', async (_name, identity) => {
    openWorkspace(workspace, mine.url);
    writeFileSync(serverEndpointPath(defaultDb(workspace)), JSON.stringify({ url: mine.url, ...identity }));
    await runHook('token-budget.sh', workspace);
    expect(mine.received).toEqual([]);
  });

  it.each([
    ['http://127.0.0.1:19842', true],
    ['http://localhost:19842', true],
    ['http://127.0.0.1.example.com:19842', false],
    ['http://192.0.2.1:19842', false],
    ['https://127.0.0.1:19842', false],
  ])('宛先はローカルの http に限る: %s', (url, accepted) => {
    openWorkspace(workspace, url);
    expect(resolveUrl(workspace)).toBe(accepted ? url : '');
  });

  it('作業フォルダーのワークスペースの daemon が停止中でも、親のワークスペースへは送らない', () => {
    openWorkspace(workspace, mine.url);
    const inner = join(workspace, 'inner');
    writeLep(inner, '');
    openWorkspace(inner, 'http://127.0.0.1:19999');
    rmSync(serverEndpointPath(defaultDb(inner)));
    expect(resolveUrl(inner)).toBe('');
    expect(resolveUrl(workspace)).toBe(mine.url);
  });

  it('lep.json を共有する worktree では、DB を持つ本体を宛先にする', () => {
    openWorkspace(workspace, mine.url);
    writeLep(workspace, '');
    const worktree = join(workspace, '.worktrees', 'x');
    writeLep(worktree, '');
    expect(resolveUrl(worktree)).toBe(mine.url);
  });

  it('ホームの lep.json は全体設定なので、ホームの下の無関係なフォルダーから DB を選ばない', () => {
    const shared = join(home, 'shared-db');
    writeLep(home, shared);
    openWorkspace(home, mine.url, join(shared, 'activity.db'));
    const other = join(home, 'other');
    mkdirSync(other);
    expect(resolveUrl(other)).toBe('');
  });

  it('ホームの lep.json が指す DB を、サブフォルダーの宛先と取り違えない', () => {
    const shared = join(home, 'shared-db');
    writeLep(home, shared);
    writeServerEndpoint(join(shared, 'activity.db'), 'http://127.0.0.1:19999');
    writeLep(workspace, '.anytime/trail/db');
    openWorkspace(workspace, mine.url);
    const sub = join(workspace, 'pkg', 'a');
    mkdirSync(sub, { recursive: true });
    expect(resolveUrl(sub)).toBe(mine.url);
  });

  it.each<[string, string | null, string | null, string | null]>([
    ['ホームだけ', 'home-db', null, null],
    ['ワークスペースがホームに優先', 'home-db', 'ws-db', null],
    ['local が最優先', 'home-db', 'ws-db', 'local-db'],
    ['空文字は既定へ戻す', 'home-db', '', null],
  ])('DB の保存先は拡張の loadLepConfig と同じ規則で決まる: %s', (_name, homeTier, wsTier, localTier) => {
    openWorkspace(workspace, 'http://127.0.0.1:1');
    if (homeTier !== null) writeLep(home, homeTier);
    if (wsTier !== null) writeLep(workspace, wsTier);
    if (localTier !== null) writeLep(workspace, localTier, 'lep.local.json');
    const { config } = loadLepConfig({ workspaceRoot: workspace, homeDir: home });
    const dbDir = resolve(workspace, config.database.storagePath || '.anytime/trail/db');
    writeServerEndpoint(join(dbDir, 'activity.db'), mine.url);
    expect(resolveUrl(workspace)).toBe(mine.url);
  });

  it('入れ子のリポジトリで作業しても、拡張が回収するワークスペース側の spool へ書く', async () => {
    gitInit(workspace);
    openWorkspace(workspace, mine.url);
    const nested = join(workspace, 'nested');
    mkdirSync(nested);
    gitInit(nested);
    for (const name of ['safe-point.sh', 'flight-review.sh', 'user-feedback.sh']) await runHook(name, nested);
    expect(spooledKinds(workspace)).toEqual(['safe_point', 'flight_review', 'user_feedback']);
    expect(spooledKinds(nested)).toEqual([]);
  });

  it('git の外のワークスペースにあるリポジトリでは直接送り、送れなければ記録を残す', async () => {
    openWorkspace(workspace, mine.url);
    const nested = join(workspace, 'nested');
    mkdirSync(nested);
    gitInit(nested);
    await runHook('user-feedback.sh', nested);
    expect(mine.received.map((r) => r.path)).toEqual(['/api/trail/user-feedback']);
    expect(spooledKinds(nested)).toEqual([]);

    rmSync(serverEndpointPath(defaultDb(workspace)));
    await runHook('user-feedback.sh', nested);
    expect(mine.received).toHaveLength(1);
    expect(spooledKinds(nested)).toEqual(['user_feedback']);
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
    openWorkspace(workspace, mine.url);
    await runHook(name, workspace);
    expect(mine.received.map((r) => r.path)).toEqual([path]);
    expect(mine.received[0]?.body['sessionId']).toBe(SESSION_ID);
    expect(existsSync(join(workspace, '.git'))).toBe(false);
  });
});
