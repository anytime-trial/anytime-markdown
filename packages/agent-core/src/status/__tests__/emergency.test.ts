import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearEmergencyState,
  evaluateEmergencyGate,
  listSessionEmergencies,
  readActiveEmergency,
  readEmergencyState,
  sessionEmergencyLedgerPath,
  writeEmergencyState,
  writeLoopKill,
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
  const TRIGGER = { sessionId: 's1', reason: 'loop', triggeredAt: '2026-12-25T00:00:00.000Z' };
  const LOOP = { active: true, reason: 'loop', triggeredBy: 'loop-detector', triggeredAt: TRIGGER.triggeredAt };
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'emergency-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('検知したセッションの台帳だけを書き、全セッションの台帳は作らない', () => {
    expect(writeLoopKill(dir, TRIGGER)).toEqual({ ...LOOP, sessionId: 's1' });
    expect(JSON.parse(readFileSync(sessionEmergencyLedgerPath(dir, 's1'), 'utf8'))).toEqual(LOOP);
    expect(existsSync(join(dir, 'emergency.json'))).toBe(false);
    expect(readEmergencyState(dir)).toBeNull();
  });

  it('止めるのは検知したセッションだけ', () => {
    writeLoopKill(dir, TRIGGER);
    expect(evaluateEmergencyGate(readActiveEmergency(dir, 's1'), dir, 's1').kind).toBe('deny');
    expect(evaluateEmergencyGate(readActiveEmergency(dir, 's2'), dir, 's2').kind).toBe('pass');
    // セッションが分からない呼び出しは止めない（読めないときは遮断しない、と同じ側）
    expect(evaluateEmergencyGate(readActiveEmergency(dir), dir).kind).toBe('pass');
  });

  it('拒否の理由に、そのセッションの台帳のパスを書く', () => {
    writeLoopKill(dir, TRIGGER);
    const verdict = evaluateEmergencyGate(readActiveEmergency(dir, 's1'), dir, 's1');
    if (verdict.kind !== 'deny') throw new Error('expected deny');
    expect(verdict.reason).toContain(sessionEmergencyLedgerPath(dir, 's1'));
    expect(verdict.reason).toContain('このセッションの');
  });

  // 終了済みのセッションの台帳が残っていても、別のセッションの検知で全セッションへ広げない。
  it('別のセッションが停止中でも、ほかのセッションを巻き込まない', () => {
    writeLoopKill(dir, { ...TRIGGER, sessionId: 's0' });
    writeLoopKill(dir, TRIGGER);
    expect(readActiveEmergency(dir, 's0')?.sessionId).toBe('s0');
    expect(readActiveEmergency(dir, 's1')?.sessionId).toBe('s1');
    expect(readActiveEmergency(dir, 's2')).toBeNull();
    expect(listSessionEmergencies(dir).map((s) => s.sessionId).sort()).toEqual(['s0', 's1']);
  });

  // 台帳が別なので、どちらを先に書いても手動の全停止は残る（同時の書き込みで範囲が狭まらない）。
  it('手動の全停止は、ループ検知の前後どちらで書いても全セッションを止める', () => {
    writeEmergencyState(dir, STATE);
    writeLoopKill(dir, TRIGGER);
    expect(evaluateEmergencyGate(readActiveEmergency(dir, 's2'), dir, 's2').kind).toBe('deny');
    expect(evaluateEmergencyGate(readActiveEmergency(dir), dir).kind).toBe('deny');
    expect(readEmergencyState(dir)).toEqual(STATE);
  });

  it('セッションが分からない・台帳の名前に使えない ID の検知は、全セッションを止める', () => {
    for (const sessionId of ['', '../x', 'a/b']) {
      rmSync(dir, { recursive: true, force: true });
      const state = writeLoopKill(dir, { ...TRIGGER, sessionId });
      expect(state.sessionId).toBeUndefined();
      expect(readEmergencyState(dir)).toEqual(LOOP);
      expect(listSessionEmergencies(dir)).toEqual([]);
    }
  });

  it('台帳の名前に使えない ID では、セッションの台帳を読まない', () => {
    writeLoopKill(dir, TRIGGER);
    expect(readActiveEmergency(dir, '../emergency-sessions/s1')).toBeNull();
  });

  it('解除は、セッションに限った停止も消す', () => {
    writeEmergencyState(dir, STATE);
    writeLoopKill(dir, TRIGGER);
    clearEmergencyState(dir);
    expect(readActiveEmergency(dir, 's1')).toBeNull();
    expect(listSessionEmergencies(dir)).toEqual([]);
  });
});
