/**
 * CodeGraphService.generate() および save() のユニットテスト。
 *
 * analyze() と loadAnalyzeExclude() をモック化して、
 * FS や TypeScript コンパイラを起動せずに generate() フローを通す。
 */

// analyze と loadAnalyzeExclude をモック化（ファイルシステム/TSコンパイラ不要）
jest.mock('@anytime-markdown/code-analysis-typescript/analyze', () => ({
  analyze: jest.fn(() => ({ nodes: [], edges: [], metadata: { projectRoot: '/tmp/repo', analyzedAt: '2026-01-01', fileCount: 0 } })),
}));
jest.mock('@anytime-markdown/trail-activity/analyzeExclude', () => ({
  loadAnalyzeExclude: jest.fn(() => {
    // ignore パッケージ互換の空インスタンスを返す
    const ignore = require('ignore');
    return ignore();
  }),
}));

import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { CodeGraphService } from '../CodeGraphService';
import type { CodeGraph, CodeGraphRepository } from '../CodeGraph.types';
import type { TrailGraph } from '@anytime-markdown/trail-activity';

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

function makeRepo(overrides: Partial<CodeGraphRepository> = {}): CodeGraphRepository {
  return { id: 'test-repo', label: 'test-repo', path: '/tmp/test-repo', ...overrides };
}

function makeSavedGraph(label: string): CodeGraph {
  return {
    generatedAt: '2026-05-01T00:00:00.000Z',
    repositories: [{ id: label, label, path: `/tmp/${label}` }],
    nodes: [],
    edges: [],
    communities: {},
    godNodes: [],
  };
}

function makeTrailDbStub(saved: CodeGraph | null = null): {
  getCurrentCodeGraph: jest.Mock;
  saveCurrentCodeGraph: jest.Mock;
} {
  return {
    getCurrentCodeGraph: jest.fn().mockReturnValue(saved),
    saveCurrentCodeGraph: jest.fn(),
  };
}

// ---------------------------------------------------------------------------
// generate() — 基本フロー
// ---------------------------------------------------------------------------

describe('CodeGraphService.generate()', () => {
  let tmpDir: string;

  beforeEach(() => {
    // tsconfig.json が存在しない temp dir を使うことで runAnalyze() のスキップ分岐もテスト
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgs-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('keeps production communities unchanged and excludes tests from godNodes', async () => {
    const paths = ['a.ts', 'b.ts', 'c.ts', 'd.ts'];
    const file = (name: string) => ({ id: 'file::' + name, filePath: name, label: name, type: 'file' as const, line: 1 });
    const edge = (a: string, b: string) => ({ source: 'file::' + a, target: 'file::' + b, type: 'import' as const });
    const base: TrailGraph = {
      nodes: paths.map(file), edges: [edge('a.ts', 'b.ts'), edge('c.ts', 'd.ts')],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-11-29', fileCount: 4 },
    };
    const tests = ['bridge.test.ts', 'isolated.test.ts'];
    const combined: TrailGraph = {
      ...base, nodes: [...base.nodes, ...tests.map(file)],
      edges: [...base.edges, ...paths.map(p => edge(tests[0], p))],
    };
    const generate = async (trail: TrailGraph) => (await new CodeGraphService({
      repositories: [makeRepo({ path: tmpDir })], trailGraphProvider: () => ({ 'test-repo': trail }),
    }).generate())[0];
    const baseline = await generate(base);
    const result = await generate(combined);
    expect(result.nodes.filter(n => !n.isTest).map(n => [n.id, n.community, n.communityLabel]))
      .toEqual(baseline.nodes.map(n => [n.id, n.community, n.communityLabel]));
    const testNodes = result.nodes.filter(n => n.isTest);
    expect(testNodes).toHaveLength(2);
    expect(result.godNodes.some(id => testNodes.some(n => n.id === id))).toBe(false);
    expect(testNodes.find(n => n.label === 'isolated.test')).toMatchObject({
      community: Math.max(...baseline.nodes.map(n => n.community)) + 1, communityLabel: 'tests',
    });
    expect(result.edges).toHaveLength(combined.edges.length);
  });

  it('単一リポジトリで per-repo の CodeGraph 配列（1 件）を返す', async () => {
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ path: tmpDir })],
      trailDb: db as never,
    });
    // generate() は per-repo の CodeGraph 配列を返す。リポ 1 件 → 配列長 1。
    const graphs = await svc.generate();
    expect(graphs).toHaveLength(1);
    const graph = graphs[0];

    expect(graph).toMatchObject({
      repositories: expect.any(Array),
      nodes: expect.any(Array),
      edges: expect.any(Array),
      communities: expect.any(Object),
      godNodes: expect.any(Array),
    });
    // per-repo グラフなので repositories は当該リポジトリ 1 件のみ。
    expect(graph.repositories).toHaveLength(1);
    // generatedAt が ISO 形式であること
    expect(graph.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('空 repositories のときは空配列を返し save しない', async () => {
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [],
      trailDb: db as never,
    });
    const graphs = await svc.generate();
    expect(graphs).toEqual([]);
    expect(db.saveCurrentCodeGraph).not.toHaveBeenCalled();
  });

  it('onProgress コールバックが phase=100 で完了通知される', async () => {
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ path: tmpDir })],
      trailDb: db as never,
    });

    const calls: Array<[string, number]> = [];
    await svc.generate((phase, pct) => calls.push([phase, pct]));

    const lastCall = calls[calls.length - 1];
    expect(lastCall[1]).toBe(100);
  });

  it('generate() 後に getGraph() でキャッシュが取得できる', async () => {
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'test-repo', label: 'test-repo', path: tmpDir })],
      trailDb: db as never,
    });
    const generated = await svc.generate();
    const cached = svc.getGraph('test-repo');
    // generate() は配列を返すようになったため、cache は配列要素と同一参照になる。
    expect(cached).toBe(generated[0]);
  });

  it('trailDb が設定されているとき saveCurrentCodeGraph が呼ばれる', async () => {
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ path: tmpDir })],
      trailDb: db as never,
    });
    await svc.generate();
    expect(db.saveCurrentCodeGraph).toHaveBeenCalledTimes(1);
    const [repoName, savedGraph] = db.saveCurrentCodeGraph.mock.calls[0];
    expect(repoName).toBe('test-repo');
    expect(savedGraph).toMatchObject({ repositories: expect.any(Array) });
  });

  it('trailDb が未設定のときは warn ログが出て保存されない', async () => {
    const warnMessages: string[] = [];
    const svc = new CodeGraphService({
      repositories: [makeRepo({ path: tmpDir })],
      logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn((msg: string) => warnMessages.push(msg)),
        error: jest.fn(),
        child: jest.fn(),
      },
    });
    await svc.generate();
    expect(warnMessages.some((m) => m.includes('trailDb not configured'))).toBe(true);
  });

  it('onProgress なしで呼んでもクラッシュしない', async () => {
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ path: tmpDir })],
      trailDb: db as never,
    });
    await expect(svc.generate()).resolves.toBeDefined();
  });

  it('複数リポジトリをリポジトリ単位で分離して個別保存する', async () => {
    // trailGraphProvider で 2 つのリポジトリのグラフを供給する
    const trailGraphA: TrailGraph = {
      nodes: [
        { id: 'file::packages/a/src/foo.ts', label: 'foo', type: 'file', filePath: 'packages/a/src/foo.ts', line: 1 },
      ],
      edges: [],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 1 },
    };
    const trailGraphB: TrailGraph = {
      nodes: [
        { id: 'file::packages/b/src/bar.ts', label: 'bar', type: 'file', filePath: 'packages/b/src/bar.ts', line: 1 },
      ],
      edges: [],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 1 },
    };

    const tmpDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'cgs-test-b-'));
    try {
      const db = makeTrailDbStub();
      const svc = new CodeGraphService({
        repositories: [
          { id: 'repo-a', label: 'repo-a', path: tmpDir },
          { id: 'repo-b', label: 'repo-b', path: tmpDirB },
        ],
        trailGraphProvider: () => ({ 'repo-a': trailGraphA, 'repo-b': trailGraphB }),
        trailDb: db as never,
      });
      // per-repo 生成: リポ 2 件 → 配列長 2、各要素は単一リポのグラフ。
      const graphs = await svc.generate();
      expect(graphs).toHaveLength(2);

      // 各グラフは「自リポのノードのみ」を含み、他リポのノードは含まない（分離保存）。
      const idsA = graphs[0].nodes.map((n) => n.id);
      const idsB = graphs[1].nodes.map((n) => n.id);
      expect(idsA).toContain('repo-a:packages/a/src/foo');
      expect(idsA).not.toContain('repo-b:packages/b/src/bar');
      expect(idsB).toContain('repo-b:packages/b/src/bar');
      expect(idsB).not.toContain('repo-a:packages/a/src/foo');

      // 各グラフの repositories は自リポ 1 件のみ。
      expect(graphs[0].repositories.map((r) => r.id)).toEqual(['repo-a']);
      expect(graphs[1].repositories.map((r) => r.id)).toEqual(['repo-b']);

      // save はリポごとに 1 回ずつ（計 2 回）、それぞれ自リポ名で呼ばれる。
      expect(db.saveCurrentCodeGraph).toHaveBeenCalledTimes(2);
      const savedRepoNames = db.saveCurrentCodeGraph.mock.calls.map((c: unknown[]) => c[0]);
      expect(savedRepoNames).toEqual(['repo-a', 'repo-b']);

      // getGraph はリポごとに個別キャッシュを返す。
      expect(svc.getGraph('repo-a')).toBe(graphs[0]);
      expect(svc.getGraph('repo-b')).toBe(graphs[1]);
    } finally {
      fs.rmSync(tmpDirB, { recursive: true });
    }
  });

  it('trailGraphProvider がグラフを返すとき analyze() は呼ばれない', async () => {
    const { analyze } = require('@anytime-markdown/code-analysis-typescript/analyze') as { analyze: jest.Mock };
    analyze.mockClear();

    const trailGraph: TrailGraph = {
      nodes: [],
      edges: [],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 0 },
    };
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'repo-x', label: 'repo-x', path: tmpDir })],
      trailGraphProvider: () => ({ 'repo-x': trailGraph }),
      trailDb: db as never,
    });
    await svc.generate();
    expect(analyze).not.toHaveBeenCalled();
  });

  it('c4ElementsProvider がある場合にコミュニティラベルに反映される', async () => {
    const trailGraph: TrailGraph = {
      nodes: [
        { id: 'file::packages/ui/src/Button.tsx', label: 'Button', type: 'file', filePath: 'packages/ui/src/Button.tsx', line: 1 },
      ],
      edges: [],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 1 },
    };
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'ui-repo', label: 'ui-repo', path: tmpDir })],
      trailGraphProvider: () => ({ 'ui-repo': trailGraph }),
      c4ElementsProvider: () => [
        { id: 'pkg_ui', type: 'container', name: 'UI Package' },
      ],
      trailDb: db as never,
    });
    const graph = (await svc.generate())[0];
    // community ラベルがある（空でない）
    expect(Object.values(graph.communities).length).toBeGreaterThan(0);
  });

  it('重複するノード ID が seenNodes でフィルタされる', async () => {
    // 同じファイルが 2 回含まれるグラフ（通常は起こらないが念のため）
    const trailGraph: TrailGraph = {
      nodes: [
        { id: 'file::packages/a/src/dup.ts', label: 'dup', type: 'file', filePath: 'packages/a/src/dup.ts', line: 1 },
        { id: 'file::packages/a/src/dup.ts', label: 'dup', type: 'file', filePath: 'packages/a/src/dup.ts', line: 1 },
      ],
      edges: [],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 1 },
    };
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'dup-repo', label: 'dup-repo', path: tmpDir })],
      trailGraphProvider: () => ({ 'dup-repo': trailGraph }),
      trailDb: db as never,
    });
    const graph = (await svc.generate())[0];
    const dupNodes = graph.nodes.filter((n) => n.id === 'dup-repo:packages/a/src/dup');
    expect(dupNodes).toHaveLength(1);
  });

  it('god nodes が最大 10 件でサイズ降順に選ばれる', async () => {
    // 11 個のノードを作る。size は GraphBuilder がエッジの in-degree で設定する
    const fileNodes = Array.from({ length: 11 }, (_, i) => ({
      id: `file::packages/a/src/f${i}.ts`,
      label: `f${i}`,
      type: 'file' as const,
      filePath: `packages/a/src/f${i}.ts`,
      line: 1,
    }));
    // f0 が最も多くの in-edge を持つようにエッジを作る
    const edges = fileNodes.slice(1).map((n) => ({
      source: n.id,
      target: fileNodes[0].id,
      type: 'import' as const,
    }));
    const trailGraph: TrailGraph = {
      nodes: fileNodes,
      edges,
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 11 },
    };
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'large-repo', label: 'large-repo', path: tmpDir })],
      trailGraphProvider: () => ({ 'large-repo': trailGraph }),
      trailDb: db as never,
    });
    const graph = (await svc.generate())[0];
    expect(graph.godNodes.length).toBeLessThanOrEqual(10);
    // godNodes の先頭は最も size が大きいノードのはず
    if (graph.godNodes.length > 1) {
      const sizes = graph.nodes.reduce((m, n) => { m.set(n.id, n.size); return m; }, new Map<string, number>());
      const firstSize = sizes.get(graph.godNodes[0]) ?? 0;
      const lastSize = sizes.get(graph.godNodes[graph.godNodes.length - 1]) ?? 0;
      expect(firstSize).toBeGreaterThanOrEqual(lastSize);
    }
  });

  it('エッジの dedup: 同じ source/target ペアが 1 回だけ出力される', async () => {
    // 同一ファイルペアを source-level でも symbol-level でも参照
    const trailGraph: TrailGraph = {
      nodes: [
        { id: 'file::packages/a/src/a.ts', label: 'a', type: 'file', filePath: 'packages/a/src/a.ts', line: 1 },
        { id: 'file::packages/b/src/b.ts', label: 'b', type: 'file', filePath: 'packages/b/src/b.ts', line: 1 },
        { id: 'sym::a:fn1', label: 'fn1', type: 'function', filePath: 'packages/a/src/a.ts', line: 5 },
        { id: 'sym::b:fn2', label: 'fn2', type: 'function', filePath: 'packages/b/src/b.ts', line: 5 },
      ],
      edges: [
        { source: 'file::packages/a/src/a.ts', target: 'file::packages/b/src/b.ts', type: 'import' },
        { source: 'sym::a:fn1', target: 'sym::b:fn2', type: 'import' },
      ],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 2 },
    };
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'dedup-repo', label: 'dedup-repo', path: tmpDir })],
      trailGraphProvider: () => ({ 'dedup-repo': trailGraph }),
      trailDb: db as never,
    });
    const graph = (await svc.generate())[0];
    const key = (e: { source: string; target: string }) => `${e.source} ${e.target}`;
    const keys = graph.edges.map(key);
    const uniqueKeys = new Set(keys);
    expect(keys.length).toBe(uniqueKeys.size);
  });
});

// ---------------------------------------------------------------------------
// generate() — per-call repositories 上書き（MCP analyze_current_code の workspacePath 貫通）
// ---------------------------------------------------------------------------

describe('CodeGraphService.generate() — per-call repositories 上書き', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgs-override-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('override.repositories を渡すと config.repositories ではなく override repo に保存する', async () => {
    const { analyze } = require('@anytime-markdown/code-analysis-typescript/analyze') as { analyze: jest.Mock };
    analyze.mockClear();

    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      // config 側は使われてはならない（存在しないパスを置く）
      repositories: [makeRepo({ id: 'configured', label: 'configured', path: '/tmp/should-not-be-used' })],
      trailDb: db as never,
    });

    const overrideGraph: TrailGraph = {
      nodes: [
        { id: 'file::packages/o/src/x.ts', label: 'x', type: 'file', filePath: 'packages/o/src/x.ts', line: 1 },
      ],
      edges: [],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 1 },
    };

    const graphs = await svc.generate(undefined, {
      repositories: [{ id: 'override-repo', label: 'override-repo', path: tmpDir }],
      trailGraphByRepoId: { 'override-repo': overrideGraph },
    });

    // override repo に対して 1 回だけ保存される（config の 'configured' ではない）
    expect(db.saveCurrentCodeGraph).toHaveBeenCalledTimes(1);
    expect(db.saveCurrentCodeGraph.mock.calls[0][0]).toBe('override-repo');
    // override の TrailGraph が使われ、ノードが override repo 名で出力される
    expect(graphs[0].nodes.map((n) => n.id)).toContain('override-repo:packages/o/src/x');
    // trailGraph を渡したので runAnalyze（analyze）は呼ばれない
    expect(analyze).not.toHaveBeenCalled();
  });

  // release 遡及生成（analyzeReleaseCodeGraphsForce）は過去タグの worktree を解析する。
  // その結果を activity_current_code_graphs へ書くと「現在のグラフ」を過去版で汚染するため、
  // 生成だけ行って保存は呼び出し側（saveReleaseCodeGraph）に委ねられる必要がある。
  it('persist: false を渡すと生成はするが activity_current_code_graphs へ保存しない', async () => {
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'configured', label: 'configured', path: '/tmp/should-not-be-used' })],
      trailDb: db as never,
    });

    const releaseGraph: TrailGraph = {
      nodes: [
        { id: 'file::packages/r/src/y.ts', label: 'y', type: 'file', filePath: 'packages/r/src/y.ts', line: 1 },
      ],
      edges: [],
      metadata: { projectRoot: tmpDir, analyzedAt: '2026-01-01', fileCount: 1 },
    };

    const graphs = await svc.generate(undefined, {
      repositories: [{ id: 'release-repo', label: 'release-repo', path: tmpDir }],
      trailGraphByRepoId: { 'release-repo': releaseGraph },
      persist: false,
    });

    expect(db.saveCurrentCodeGraph).not.toHaveBeenCalled();
    // 否定形だけだと生成そのものが失敗しても通ってしまうため、成果物も検証する。
    expect(graphs).toHaveLength(1);
    expect(graphs[0].nodes.map((n) => n.id)).toContain('release-repo:packages/r/src/y');
  });

  it('override 省略時は従来どおり config.repositories を生成・保存する（リグレッション保護）', async () => {
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'configured', label: 'configured', path: tmpDir })],
      trailDb: db as never,
    });
    await svc.generate();
    expect(db.saveCurrentCodeGraph).toHaveBeenCalledTimes(1);
    expect(db.saveCurrentCodeGraph.mock.calls[0][0]).toBe('configured');
  });
});

// ---------------------------------------------------------------------------
// excludeRoot — 除外パターンの読み込みルートの切り替え
// ---------------------------------------------------------------------------

describe('CodeGraphService — excludeRoot', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgs-exclroot-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true });
  });

  it('config.excludeRoot 指定時は repo.path ではなく excludeRoot から exclude を読む', async () => {
    const { loadAnalyzeExclude } = require('@anytime-markdown/trail-activity/analyzeExclude') as {
      loadAnalyzeExclude: jest.Mock;
    };
    loadAnalyzeExclude.mockClear();

    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'mermaid', label: 'mermaid', path: tmpDir })],
      trailDb: db as never,
      excludeRoot: '/open/workspace',
    });
    await svc.generate();

    // generateForRepo / analyzeRepoTrailGraph いずれの読み込みも excludeRoot を使う。
    const calledArgs = loadAnalyzeExclude.mock.calls.map((c: unknown[]) => c[0]);
    expect(calledArgs).toContain('/open/workspace');
    expect(calledArgs).not.toContain(tmpDir);
  });

  it('config.excludeRoot 省略時は従来どおり repo.path から exclude を読む', async () => {
    const { loadAnalyzeExclude } = require('@anytime-markdown/trail-activity/analyzeExclude') as {
      loadAnalyzeExclude: jest.Mock;
    };
    loadAnalyzeExclude.mockClear();

    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'fallback', label: 'fallback', path: tmpDir })],
      trailDb: db as never,
    });
    await svc.generate();

    const calledArgs = loadAnalyzeExclude.mock.calls.map((c: unknown[]) => c[0]);
    expect(calledArgs).toContain(tmpDir);
  });
});

// ---------------------------------------------------------------------------
// runAnalyze() — tsconfig がない場合は undefined を返してスキップ
// ---------------------------------------------------------------------------

describe('CodeGraphService.generate() — runAnalyze() スキップ分岐', () => {
  it('tsconfig.json が存在しないとき解析をスキップして空グラフを生成する', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgs-notsconfig-'));
    try {
      // tsconfig.json を作らない → runAnalyze() が undefined を返す分岐に入る
      const db = makeTrailDbStub();
      const infoMessages: string[] = [];
      const svc = new CodeGraphService({
        repositories: [makeRepo({ id: 'no-tsconfig', label: 'no-tsconfig', path: tmpDir })],
        trailDb: db as never,
        logger: {
          debug: jest.fn(),
          info: jest.fn((msg: string) => infoMessages.push(msg)),
          warn: jest.fn(),
          error: jest.fn(),
          child: jest.fn(),
        },
      });
      const graph = (await svc.generate())[0];
      expect(graph.nodes).toHaveLength(0);
      expect(infoMessages.some((m) => m.includes('skipping code analysis'))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true });
    }
  });

  it('TS repo (tsconfig あり) でも in-process TS 解析は行わず空グラフを返す（TS 解析は analyze-child へ委譲）', async () => {
    // CodeGraphService は typescript を daemon バンドルから排除するため TS analyzer を
    // 登録しない。tsconfig.json があっても runAnalyze は「言語未検出」で空グラフを返し、
    // in-process の analyze() は呼ばれない（TS の code graph は AnalyzePipeline が
    // analyze-child の TrailGraph を override で渡す）。
    const { analyze } = require('@anytime-markdown/code-analysis-typescript/analyze') as { analyze: jest.Mock };
    analyze.mockClear();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgs-ts-delegated-'));
    fs.writeFileSync(path.join(tmpDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {} }));
    try {
      const db = makeTrailDbStub();
      const infoMessages: string[] = [];
      const svc = new CodeGraphService({
        repositories: [makeRepo({ id: 'ts-repo', label: 'ts-repo', path: tmpDir })],
        trailDb: db as never,
        logger: {
          debug: jest.fn(),
          info: jest.fn((msg: string) => infoMessages.push(msg)),
          warn: jest.fn(),
          error: jest.fn(),
          child: jest.fn(),
        },
      });
      const graph = (await svc.generate())[0];
      expect(analyze).not.toHaveBeenCalled();
      expect(graph.nodes).toHaveLength(0);
      expect(infoMessages.some((m) => m.includes('skipping code analysis'))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true });
    }
  });

  it('generates a Python CodeGraph from a .py repo (no tsconfig)', async () => {
    const pyRepoPath = path.join(__dirname, 'fixtures', 'pyrepo-e2e');
    const db = makeTrailDbStub();
    const svc = new CodeGraphService({
      repositories: [makeRepo({ id: 'pyrepo', label: 'pyrepo', path: pyRepoPath })],
      trailDb: db as never,
    });
    const graph = (await svc.generate())[0];
    const ids = graph.nodes.map((n) => n.id);
    expect(ids).toContain('pyrepo:app');
    expect(ids).toContain('pyrepo:pkg/models');
    expect(
      graph.edges.some((e) => e.source === 'pyrepo:app' && e.target === 'pyrepo:pkg/models'),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// loadFromDb() エラーパス
// ---------------------------------------------------------------------------

describe('CodeGraphService.loadFromDb() — エラーパス', () => {
  it('getCurrentCodeGraph が例外をスローしたとき warn ログを出し null を返す', async () => {
    const db = {
      getCurrentCodeGraph: jest.fn(() => { throw new Error('DB_ERROR'); }),
      saveCurrentCodeGraph: jest.fn(),
    };
    const warnMessages: string[] = [];
    const svc = new CodeGraphService({
      repositories: [makeRepo()],
      trailDb: db as never,
      logger: {
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn((msg: string) => warnMessages.push(msg)),
        error: jest.fn(),
        child: jest.fn(),
      },
    });
    const result = await svc.loadFromDb('test-repo');
    expect(result).toBeNull();
    expect(warnMessages.some((m) => m.includes('DB not ready'))).toBe(true);
  });

  it('getCurrentCodeGraph が null を返したとき cache を delete して null を返す', async () => {
    const db = makeTrailDbStub(null);
    const svc = new CodeGraphService({
      repositories: [makeRepo()],
      trailDb: db as never,
    });
    // 事前に何かキャッシュしておく
    await svc.loadFromDb('nonexistent');
    expect(svc.getGraph('nonexistent')).toBeNull();
  });

  it('trailDb 未設定・キー未設定のとき null を返す', async () => {
    const svc = new CodeGraphService({ repositories: [] });
    expect(await svc.loadFromDb()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// defaultRepoName() — path.basename フォールバック
// ---------------------------------------------------------------------------

describe('CodeGraphService defaultRepoName fallback', () => {
  it('label が空のとき path.basename(path) を使う', async () => {
    const db = makeTrailDbStub(makeSavedGraph('fallback-repo'));
    const svc = new CodeGraphService({
      repositories: [{ id: 'x', label: '', path: '/some/dir/fallback-repo' }],
      trailDb: db as never,
    });
    // label が空のとき、defaultRepoName() は path.basename('/some/dir/fallback-repo') = 'fallback-repo' を返す
    const result = await svc.loadFromDb();
    expect(db.getCurrentCodeGraph).toHaveBeenCalledWith('fallback-repo');
  });
});
