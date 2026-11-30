import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import {
  formatPlantUmlRenderError,
  PlantUmlLocalRenderer,
  PlantUmlRenderError,
  type PlantUmlSpawn,
  resolvePlantUmlRendererMode,
} from '../plantUmlLocalRenderer';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
const SETTINGS = { jarPath: '/opt/plantuml/plantuml.jar', javaPath: '/usr/bin/java' };

interface FakeChild extends EventEmitter {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  kill: jest.Mock;
  stdinText: () => string;
}

function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = jest.fn();
  const chunks: Buffer[] = [];
  child.stdin.on('data', (c: Buffer) => chunks.push(c));
  child.stdinText = () => Buffer.concat(chunks).toString('utf8');
  return child;
}

const SCOPE = { cwd: '/docs/guide', allowedDirs: ['/docs/guide', '/workspace'] };

function setup(opts: { exists?: boolean; timeoutMs?: number; maxConcurrency?: number; env?: NodeJS.ProcessEnv } = {}) {
  const children: FakeChild[] = [];
  const spawn = jest.fn(() => {
    const c = fakeChild();
    children.push(c);
    return c;
  }) as unknown as jest.Mock & PlantUmlSpawn;
  const renderer = new PlantUmlLocalRenderer({
    spawn,
    isFile: () => opts.exists ?? true,
    timeoutMs: opts.timeoutMs ?? 15_000,
    maxConcurrency: opts.maxConcurrency ?? 2,
    env: opts.env ?? { PATH: '/usr/bin' },
  });
  return { renderer, spawn, children };
}

const tick = () => new Promise((r) => setImmediate(r));

function finish(child: FakeChild, opts: { stdout?: string; stderr?: string; code?: number }): void {
  if (opts.stdout) child.stdout.write(opts.stdout);
  if (opts.stderr) child.stderr.write(opts.stderr);
  child.stdout.end();
  child.stderr.end();
  child.emit('close', opts.code ?? 0);
}

describe('PlantUmlLocalRenderer', () => {
  it('シェルを介さず java -jar -tsvg -pipe で起動し、ソースを stdin で渡して SVG を返す', async () => {
    const { renderer, spawn, children } = setup();
    const promise = renderer.render('@startuml\nA -> B : 日本語\n@enduml', SETTINGS, SCOPE);
    await tick();

    const [command, args, options] = spawn.mock.calls[0];
    expect(command).toBe('/usr/bin/java');
    expect(args.slice(-6)).toEqual(['-jar', '/opt/plantuml/plantuml.jar', '-tsvg', '-pipe', '-charset', 'UTF-8']);
    expect(options).toEqual(expect.objectContaining({ shell: false, cwd: '/docs/guide' }));
    expect(children[0].stdinText()).toBe('@startuml\nA -> B : 日本語\n@enduml');

    finish(children[0], { stdout: SVG });
    await expect(promise).resolves.toBe(SVG);
  });

  it('jarPath が未設定・相対パス・ファイル不在なら起動せず jar-not-found', async () => {
    for (const [jarPath, exists] of [['', true], ['plantuml.jar', true], ['/missing/plantuml.jar', false]] as const) {
      const { renderer, spawn } = setup({ exists });
      await expect(renderer.render('A -> B', { ...SETTINGS, jarPath }, SCOPE)).rejects.toMatchObject({ kind: 'jar-not-found' });
      expect(spawn).not.toHaveBeenCalled();
    }
  });

  it('Java を起動できない（ENOENT）なら java-not-found', async () => {
    const { renderer, children } = setup();
    const promise = renderer.render('A -> B', SETTINGS, SCOPE);
    await tick();
    children[0].emit('error', Object.assign(new Error('spawn java ENOENT'), { code: 'ENOENT' }));
    await expect(promise).rejects.toMatchObject({ kind: 'java-not-found' });
  });

  it('構文エラーでも PlantUML がエラー図の SVG を出力したらそれを返す', async () => {
    const { renderer, children } = setup();
    const promise = renderer.render('A -> ', SETTINGS, SCOPE);
    await tick();
    finish(children[0], { stdout: SVG, stderr: 'ERROR\n2\nSyntax Error?', code: 200 });
    await expect(promise).resolves.toBe(SVG);
  });

  it('SVG を出力せず失敗したら stderr の先頭行を添えて render-failed', async () => {
    const { renderer, children } = setup();
    const promise = renderer.render('A -> B', SETTINGS, SCOPE);
    await tick();
    finish(children[0], { stderr: '\nError: Unable to access jarfile\nmore', code: 1 });
    const err = await promise.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlantUmlRenderError);
    expect(err).toMatchObject({ kind: 'render-failed', detail: 'Error: Unable to access jarfile' });
  });

  it('タイムアウトでプロセスを kill し timeout', async () => {
    jest.useFakeTimers();
    try {
      const { renderer, children } = setup({ timeoutMs: 1000 });
      const promise = renderer.render('A -> B', SETTINGS, SCOPE);
      const assertion = expect(promise).rejects.toMatchObject({ kind: 'timeout' });
      await Promise.resolve();
      jest.advanceTimersByTime(1000);
      await assertion;
      expect(children[0].kill).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('同時起動は maxConcurrency 本までで、残りは前の完了を待つ', async () => {
    const { renderer, spawn, children } = setup({ maxConcurrency: 2 });
    const p1 = renderer.render('1', SETTINGS, SCOPE);
    const p2 = renderer.render('2', SETTINGS, SCOPE);
    const p3 = renderer.render('3', SETTINGS, SCOPE);
    await tick();
    expect(spawn).toHaveBeenCalledTimes(2);

    finish(children[0], { stdout: SVG });
    await p1;
    await tick();
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(children[2].stdinText()).toBe('3');

    finish(children[1], { stdout: SVG });
    finish(children[2], { stdout: SVG });
    await Promise.all([p2, p3]);
  });

  it('失敗しても枠を返し、待ち行列の次が起動する', async () => {
    const { renderer, spawn, children } = setup({ maxConcurrency: 1 });
    const p1 = renderer.render('1', SETTINGS, SCOPE);
    const p2 = renderer.render('2', SETTINGS, SCOPE);
    await tick();
    children[0].emit('error', Object.assign(new Error('boom'), { code: 'EACCES' }));
    await expect(p1).rejects.toMatchObject({ kind: 'java-not-found' });
    await tick();
    expect(spawn).toHaveBeenCalledTimes(2);
    finish(children[1], { stdout: SVG });
    await expect(p2).resolves.toBe(SVG);
  });
});

describe('PlantUmlLocalRenderer のアクセス制限', () => {
  it('ALLOWLIST プロファイルで起動し、許可フォルダだけを読み込み対象にして URL は許可しない', async () => {
    const { renderer, spawn, children } = setup();
    const promise = renderer.render('A -> B', SETTINGS, SCOPE);
    await tick();
    const [, args, options] = spawn.mock.calls[0];
    const delimiter = require('node:path').delimiter as string;
    expect(args).toContain('-DPLANTUML_SECURITY_PROFILE=ALLOWLIST');
    expect(args).toContain(`-Dplantuml.allowlist.path=/docs/guide${delimiter}/workspace`);
    expect(args).toContain(`-Dplantuml.include.path=/docs/guide${delimiter}/workspace`);
    expect(args.some((a: string) => a.startsWith('-Dplantuml.allowlist.url'))).toBe(false);
    expect(options.env.PLANTUML_SECURITY_PROFILE).toBe('ALLOWLIST');
    finish(children[0], { stdout: SVG });
    await promise;
  });

  it('継承した環境変数で緩めたプロファイルや URL 許可を上書き・除去する', async () => {
    const { renderer, spawn, children } = setup({
      env: { PATH: '/usr/bin', PLANTUML_SECURITY_PROFILE: 'UNSECURE', 'plantuml.allowlist.url': 'https://evil.example/' },
    });
    const promise = renderer.render('A -> B', SETTINGS, SCOPE);
    await tick();
    const env = spawn.mock.calls[0][2].env;
    expect(env.PLANTUML_SECURITY_PROFILE).toBe('ALLOWLIST');
    expect(env['plantuml.allowlist.url']).toBeUndefined();
    expect(env.PATH).toBe('/usr/bin');
    finish(children[0], { stdout: SVG });
    await promise;
  });

  it('許可フォルダが無ければ allowlist.path を渡さない（ローカルファイルを読ませない）', async () => {
    const { renderer, spawn, children } = setup();
    const promise = renderer.render('A -> B', SETTINGS, { allowedDirs: [] });
    await tick();
    const [, args, options] = spawn.mock.calls[0];
    expect(args.some((a: string) => a.startsWith('-Dplantuml.allowlist.path'))).toBe(false);
    expect(args.some((a: string) => a.startsWith('-Dplantuml.include.path'))).toBe(false);
    expect(options.cwd).toBeUndefined();
    finish(children[0], { stdout: SVG });
    await promise;
  });
});

describe('resolvePlantUmlRendererMode', () => {
  it('local は信頼済みワークスペースでだけ有効', () => {
    expect(resolvePlantUmlRendererMode('local', true)).toBe('local');
    expect(resolvePlantUmlRendererMode('local', false)).toBe('server');
  });

  it('server・未知の値・未設定は server', () => {
    expect(resolvePlantUmlRendererMode('server', true)).toBe('server');
    expect(resolvePlantUmlRendererMode('jar', true)).toBe('server');
    expect(resolvePlantUmlRendererMode(undefined, true)).toBe('server');
  });
});

describe('formatPlantUmlRenderError', () => {
  it('種別ごとに日英のメッセージを返し、設定キーを案内する', () => {
    const jar = new PlantUmlRenderError('jar-not-found', '/x.jar');
    expect(formatPlantUmlRenderError(jar, 'ja')).toContain('plantuml.jar が見つかりません');
    expect(formatPlantUmlRenderError(jar, 'ja')).toContain('anytimeMarkdown.plantuml.jarPath');
    expect(formatPlantUmlRenderError(jar, 'en')).toContain('plantuml.jar not found');

    const java = new PlantUmlRenderError('java-not-found', 'java');
    expect(formatPlantUmlRenderError(java, 'ja')).toContain('anytimeMarkdown.plantuml.javaPath');
    expect(formatPlantUmlRenderError(new PlantUmlRenderError('timeout', ''), 'en')).toContain('timed out');
    expect(formatPlantUmlRenderError(new PlantUmlRenderError('render-failed', 'bad line'), 'ja')).toContain('bad line');
  });

  it('想定外のエラーはメッセージをそのまま使う', () => {
    expect(formatPlantUmlRenderError(new Error('unexpected'), 'ja')).toContain('unexpected');
  });
});
