import type {
  AnalyzerContext,
  AnalyzerEvent,
  CaravanBookService,
  CaravanDbSession,
  ScopeResult,
} from '@anytime-markdown/trail-caravan-book';

import { topoSortByDependsOn } from '@anytime-markdown/trail-caravan-book';

import { BugHistoryCaravanAnalyzer } from '../BugHistoryCaravanAnalyzer';
import { CodeCaravanAnalyzer } from '../CodeCaravanAnalyzer';
import { DriftCaravanAnalyzer } from '../DriftCaravanAnalyzer';
import { JudgmentLogCaravanAnalyzer } from '../JudgmentLogCaravanAnalyzer';
import { CaravanWaveSessionProvider } from '../CaravanWaveSessionProvider';
import { ReviewFindingCaravanAnalyzer } from '../ReviewFindingCaravanAnalyzer';
import { CaravanAnalyzerBase } from '../CaravanAnalyzerBase';
import { createCaravanAnalyzers } from '../index';

function ok(scope: string): ScopeResult {
  return { scope, status: 'ok', itemsProcessed: 0, itemsFailed: 0 };
}

/** 5 scope メソッドの呼び出しを記録する fake session。 */
function makeFakeSession(overrides: Partial<Record<keyof CaravanDbSession, () => Promise<ScopeResult>>> = {}) {
  const calls: string[] = [];
  let closed = false;
  const session = {
    runCode: async () => (calls.push('code'), ok('code_incremental')),
    runBugHistory: async () => (calls.push('bugHistory'), ok('bug_history_incremental')),
    runReview: async () => (calls.push('review'), ok('review_incremental')),
    runDrift: async () => (calls.push('drift'), ok('drift_detection')),
    runJudgmentLog: async () => (calls.push('judgmentLog'), ok('judgment_log_incremental')),
    close: () => {
      closed = true;
    },
    ...overrides,
  } as unknown as CaravanDbSession;
  return { session, calls, isClosed: () => closed };
}

function makeCtx(): AnalyzerContext {
  return {
    runId: 'test-run',
    reason: 'manual',
    logger: { info: () => {}, error: () => {} },
    bus: { publish: async () => {} },
  };
}

const primaryEvent: AnalyzerEvent = { kind: 'wave_start', wave: 'memory' };

describe('memory analyzers', () => {
  it('each analyzer calls its own scope method on wave_complete:primary', async () => {
    const { session, calls } = makeFakeSession();
    const provider = new CaravanWaveSessionProvider(async () => session);
    const ctx = makeCtx();

    await new CodeCaravanAnalyzer(provider).onEvent(primaryEvent, ctx);
    await new BugHistoryCaravanAnalyzer(provider).onEvent(primaryEvent, ctx);
    await new ReviewFindingCaravanAnalyzer(provider).onEvent(primaryEvent, ctx);
    await new DriftCaravanAnalyzer(provider).onEvent(primaryEvent, ctx);
    await new JudgmentLogCaravanAnalyzer(provider).onEvent(primaryEvent, ctx);

    expect(calls).toEqual(['code', 'bugHistory', 'review', 'drift', 'judgmentLog']);
  });

  it('only acts on wave_start:memory (ignores other waves/events)', async () => {
    const { session, calls } = makeFakeSession();
    const provider = new CaravanWaveSessionProvider(async () => session);
    const ctx = makeCtx();
    const a = new CodeCaravanAnalyzer(provider);

    await a.onEvent({ kind: 'wave_start', wave: 'sources' }, ctx);
    await a.onEvent({ kind: 'wave_start', wave: 'primary' }, ctx);
    await a.onEvent({ kind: 'wave_complete', wave: 'primary' }, ctx);
    await a.onEvent({ kind: 'session_imported', sessionId: 's', messageCount: 1, repoName: 'r' }, ctx);
    expect(calls).toEqual([]);
  });

  it('throws when scope result status is error', async () => {
    const { session } = makeFakeSession({
      runDrift: async () => ({ scope: 'drift_detection', status: 'error', itemsProcessed: 0, itemsFailed: 0, error: 'boom' }),
    });
    const provider = new CaravanWaveSessionProvider(async () => session);
    await expect(new DriftCaravanAnalyzer(provider).onEvent(primaryEvent, makeCtx())).rejects.toThrow('boom');
  });

  it('throws with generic message when scope status is error but error field is absent', async () => {
    const { session } = makeFakeSession({
      runCode: async () => ({ scope: 'code_incremental', status: 'error', itemsProcessed: 0, itemsFailed: 0 }),
    });
    const provider = new CaravanWaveSessionProvider(async () => session);
    // error フィールドが undefined → `${id} failed` にフォールバック
    await expect(new CodeCaravanAnalyzer(provider).onEvent(primaryEvent, makeCtx())).rejects.toThrow('CodeCaravanAnalyzer failed');
  });

  it('skips silently when session factory returns null (activity.db missing)', async () => {
    const provider = new CaravanWaveSessionProvider(async () => null);
    await expect(new CodeCaravanAnalyzer(provider).onEvent(primaryEvent, makeCtx())).resolves.toBeUndefined();
  });

  it('all analyzers share one session (factory called once)', async () => {
    const { session } = makeFakeSession();
    let factoryCalls = 0;
    const provider = new CaravanWaveSessionProvider(async () => {
      factoryCalls++;
      return session;
    });
    const ctx = makeCtx();
    const analyzers: CaravanAnalyzerBase[] = [
      new CodeCaravanAnalyzer(provider),
      new DriftCaravanAnalyzer(provider),
    ];
    for (const a of analyzers) await a.onEvent(primaryEvent, ctx);
    expect(factoryCalls).toBe(1);
  });

  it('provider.closeIfOpen closes the session exactly once', () => {
    const { session, isClosed } = makeFakeSession();
    const provider = new CaravanWaveSessionProvider(async () => session);
    return provider.ensure().then(() => {
      expect(provider.isOpen).toBe(true);
      provider.closeIfOpen();
      expect(isClosed()).toBe(true);
      expect(provider.isOpen).toBe(false);
      provider.closeIfOpen(); // 2 回目は no-op
    });
  });

  it('tier and subscribes are correct (tier 3, wave_start)', () => {
    const provider = new CaravanWaveSessionProvider(async () => null);
    const a = new CodeCaravanAnalyzer(provider);
    expect(a.tier).toBe(3);
    expect(a.subscribes).toEqual(['wave_start']);
  });

  it('dependsOn ordering: Drift last', () => {
    const provider = new CaravanWaveSessionProvider(async () => null);
    const analyzers = [
      new DriftCaravanAnalyzer(provider),
      new CodeCaravanAnalyzer(provider),
      new BugHistoryCaravanAnalyzer(provider),
      new ReviewFindingCaravanAnalyzer(provider),
    ];
    const ordered: string[] = topoSortByDependsOn(analyzers).map((a) => a.id);
    const driftIdx = ordered.indexOf('DriftCaravanAnalyzer');
    for (const contentId of [
      'CodeCaravanAnalyzer',
      'BugHistoryCaravanAnalyzer',
      'ReviewFindingCaravanAnalyzer',
    ]) {
      expect(ordered.indexOf(contentId)).toBeLessThan(driftIdx);
    }
    expect(driftIdx).toBe(ordered.length - 1);
  });

  it('dependsOn ordering: JudgmentLog after Review and Drift', () => {
    const provider = new CaravanWaveSessionProvider(async () => null);
    const ordered = topoSortByDependsOn([
      new JudgmentLogCaravanAnalyzer(provider),
      new DriftCaravanAnalyzer(provider),
      new ReviewFindingCaravanAnalyzer(provider),
    ]).map((a) => a.id);
    expect(ordered.indexOf('JudgmentLogCaravanAnalyzer')).toBeGreaterThan(ordered.indexOf('DriftCaravanAnalyzer'));
    expect(ordered.indexOf('JudgmentLogCaravanAnalyzer')).toBeGreaterThan(ordered.indexOf('ReviewFindingCaravanAnalyzer'));
  });
});

describe('createCaravanAnalyzers', () => {
  function makeCaravanBookService(): CaravanBookService {
    return {
      openScopeSession: async () => null,
    } as unknown as CaravanBookService;
  }

  it('returns 5 analyzers and a provider by default', () => {
    const svc = makeCaravanBookService();
    const { analyzers, provider } = createCaravanAnalyzers(svc);
    expect(analyzers).toHaveLength(5);
    expect(provider).toBeInstanceOf(CaravanWaveSessionProvider);
  });

  it('filters out disabled analyzer ids', () => {
    const svc = makeCaravanBookService();
    const { analyzers } = createCaravanAnalyzers(svc, {
      disabledAnalyzerIds: ['CodeCaravanAnalyzer', 'BugHistoryCaravanAnalyzer'],
    });
    expect(analyzers).toHaveLength(3);
    const ids = analyzers.map((a) => a.id);
    expect(ids).not.toContain('CodeCaravanAnalyzer');
    expect(ids).not.toContain('BugHistoryCaravanAnalyzer');
  });

  it('provider.ensure() delegates to caravanBookService.openScopeSession()', async () => {
    let called = false;
    const svc = {
      openScopeSession: async () => { called = true; return null; },
    } as unknown as CaravanBookService;
    const { provider } = createCaravanAnalyzers(svc);
    await provider.ensure();
    expect(called).toBe(true);
  });
});
