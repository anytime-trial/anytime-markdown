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

function setup(opts: { exists?: boolean; timeoutMs?: number; maxConcurrency?: number } = {}) {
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
    const promise = renderer.render('@startuml\nA -> B : 日本語\n@enduml', SETTINGS);
    await tick();

    expect(spawn).toHaveBeenCalledWith(
      '/usr/bin/java',
      ['-Djava.awt.headless=true', '-jar', '/opt/plantuml/plantuml.jar', '-tsvg', '-pipe', '-charset', 'UTF-8'],
      expect.objectContaining({ shell: false }),
    );
    expect(children[0].stdinText()).toBe('@startuml\nA -> B : 日本語\n@enduml');

    finish(children[0], { stdout: SVG });
    await expect(promise).resolves.toBe(SVG);
  });

  it('jarPath が未設定・相対パス・ファイル不在なら起動せず jar-not-found', async () => {
    for (const [jarPath, exists] of [['', true], ['plantuml.jar', true], ['/missing/plantuml.jar', false]] as const) {
      const { renderer, spawn } = setup({ exists });
      await expect(renderer.render('A -> B', { ...SETTINGS, jarPath })).rejects.toMatchObject({ kind: 'jar-not-found' });
      expect(spawn).not.toHaveBeenCalled();
    }
  });

  it('Java を起動できない（ENOENT）なら java-not-found', async () => {
    const { renderer, children } = setup();
    const promise = renderer.render('A -> B', SETTINGS);
    await tick();
    children[0].emit('error', Object.assign(new Error('spawn java ENOENT'), { code: 'ENOENT' }));
    await expect(promise).rejects.toMatchObject({ kind: 'java-not-found' });
  });

  it('構文エラーでも PlantUML がエラー図の SVG を出力したらそれを返す', async () => {
    const { renderer, children } = setup();
    const promise = renderer.render('A -> ', SETTINGS);
    await tick();
    finish(children[0], { stdout: SVG, stderr: 'ERROR\n2\nSyntax Error?', code: 200 });
    await expect(promise).resolves.toBe(SVG);
  });

  it('SVG を出力せず失敗したら stderr の先頭行を添えて render-failed', async () => {
    const { renderer, children } = setup();
    const promise = renderer.render('A -> B', SETTINGS);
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
      const promise = renderer.render('A -> B', SETTINGS);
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
    const p1 = renderer.render('1', SETTINGS);
    const p2 = renderer.render('2', SETTINGS);
    const p3 = renderer.render('3', SETTINGS);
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
    const p1 = renderer.render('1', SETTINGS);
    const p2 = renderer.render('2', SETTINGS);
    await tick();
    children[0].emit('error', Object.assign(new Error('boom'), { code: 'EACCES' }));
    await expect(p1).rejects.toMatchObject({ kind: 'java-not-found' });
    await tick();
    expect(spawn).toHaveBeenCalledTimes(2);
    finish(children[1], { stdout: SVG });
    await expect(p2).resolves.toBe(SVG);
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
