import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearEmergencyState,
  evaluateEmergencyGate,
  loopKillState,
  readEmergencyState,
  writeEmergencyState,
} from '../emergency';
import type { EmergencyState } from '../emergency';

const STATE: EmergencyState = {
  active: true,
  reason: 'runaway loop detected',
  triggeredBy: 'human',
  triggeredAt: '2026-07-16T10:00:00.000Z',
};

describe('emergency state ledger', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'emergency-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns null when the ledger file does not exist', () => {
    expect(readEmergencyState(dir)).toBeNull();
  });

  it('round-trips write and read', () => {
    writeEmergencyState(dir, STATE);
    const state = readEmergencyState(dir);
    expect(state).toEqual(STATE);
    expect(JSON.parse(readFileSync(join(dir, 'emergency.json'), 'utf8')).active).toBe(true);
  });

  it('returns null for a corrupted ledger (fail-open)', () => {
    writeFileSync(join(dir, 'emergency.json'), '{broken', 'utf8');
    expect(readEmergencyState(dir)).toBeNull();
  });

  it('returns null when required fields are missing (fail-open)', () => {
    writeFileSync(join(dir, 'emergency.json'), JSON.stringify({ reason: 'x' }), 'utf8');
    expect(readEmergencyState(dir)).toBeNull();
  });

  it('clearEmergencyState removes the ledger and tolerates absence', () => {
    writeEmergencyState(dir, STATE);
    clearEmergencyState(dir);
    expect(existsSync(join(dir, 'emergency.json'))).toBe(false);
    expect(() => clearEmergencyState(dir)).not.toThrow();
  });
});

describe('evaluateEmergencyGate', () => {
  it('passes when state is null (no ledger / fail-open)', () => {
    expect(evaluateEmergencyGate(null, '/ws/.git/anytime')).toEqual({ kind: 'pass' });
  });

  it('passes when kill switch is inactive', () => {
    expect(
      evaluateEmergencyGate({ ...STATE, active: false }, '/ws/.git/anytime'),
    ).toEqual({ kind: 'pass' });
  });

  it('denies when kill switch is active, with reason and release instructions', () => {
    const verdict = evaluateEmergencyGate(STATE, '/ws/.git/anytime');
    expect(verdict.kind).toBe('deny');
    if (verdict.kind === 'deny') {
      expect(verdict.reason).toContain('runaway loop detected');
      expect(verdict.reason).toContain('Kill Switch');
      expect(verdict.reason).toContain(join('/ws/.git/anytime', 'emergency.json'));
    }
  });

  // 手動発動は理由を聞かない（spec 31.trail/24 FR-JL-11）。空の理由を「理由: 」のまま出さない
  it('says the reason is not recorded when the ledger reason is empty', () => {
    const verdict = evaluateEmergencyGate({ ...STATE, reason: '' }, '/ws/.git/anytime');
    if (verdict.kind !== 'deny') throw new Error('expected deny');
    expect(verdict.reason).toContain('理由: 未記入');
  });

  it('points to the Agent extension release command (the Trail command no longer exists)', () => {
    const verdict = evaluateEmergencyGate(STATE, '/ws/.git/anytime');
    if (verdict.kind !== 'deny') throw new Error('expected deny');
    expect(verdict.reason).toContain('Anytime Agent: Kill Switch 解除');
    expect(verdict.reason).not.toContain('Anytime Trail');
  });
});

describe('セッションに限った停止（ループ検知）', () => {
  const SCOPED: EmergencyState = { ...STATE, triggeredBy: 'loop-detector', sessionId: 's1' };
  const TRIGGER = { sessionId: 's1', reason: 'loop', triggeredAt: '2026-12-25T00:00:00.000Z' };

  it('sessionId を台帳へ書き、読み戻す', () => {
    const dir = mkdtempSync(join(tmpdir(), 'emergency-'));
    try {
      writeEmergencyState(dir, SCOPED);
      expect(readEmergencyState(dir)).toEqual(SCOPED);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('止めるのは台帳の sessionId と同じセッションだけ', () => {
    expect(evaluateEmergencyGate(SCOPED, '/x', 's1').kind).toBe('deny');
    expect(evaluateEmergencyGate(SCOPED, '/x', 's2').kind).toBe('pass');
    // セッションが分からない呼び出しは止めない（読めないときは遮断しない、と同じ側）
    expect(evaluateEmergencyGate(SCOPED, '/x').kind).toBe('pass');
  });

  it('sessionId の無い台帳（手動の発動・旧版）は全セッションを止める', () => {
    expect(evaluateEmergencyGate(STATE, '/x', 's2').kind).toBe('deny');
    expect(evaluateEmergencyGate(STATE, '/x').kind).toBe('deny');
  });

  it('ループを検知したセッションに限った台帳を作る', () => {
    const expected = { active: true, reason: 'loop', triggeredBy: 'loop-detector', triggeredAt: TRIGGER.triggeredAt, sessionId: 's1' };
    expect(loopKillState(null, TRIGGER)).toEqual(expected);
    expect(loopKillState({ ...STATE, active: false }, TRIGGER)).toEqual(expected);
    expect(loopKillState(SCOPED, TRIGGER)).toEqual(expected);
  });

  it('全セッションを止めている台帳は書き換えない（範囲を狭めない）', () => {
    expect(loopKillState(STATE, TRIGGER)).toBeNull();
  });

  it('別のセッションが停止中なら、全セッションの停止へ広げる', () => {
    const state = loopKillState({ ...SCOPED, sessionId: 's0' }, TRIGGER);
    expect(state).toMatchObject({ active: true, triggeredBy: 'loop-detector' });
    expect(state?.sessionId).toBeUndefined();
  });

  it('セッションが分からなければ全セッションを止める', () => {
    expect(loopKillState(null, { ...TRIGGER, sessionId: '' })?.sessionId).toBeUndefined();
  });
});
