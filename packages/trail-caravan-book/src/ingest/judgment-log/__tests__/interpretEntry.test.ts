import { interpretEntry } from '../interpretEntry';
import type { JudgmentLogChild, JudgmentLogLabel } from '../types';

// 構造を持つラベル（承認・drift 解決・レビュー対処・緊急操作・振り返り訂正）の解釈（spec §2.2・§2.3）

function child(key: string, value: string, lineNo = 10): JudgmentLogChild {
  return { key, value, lineNo };
}

function run(label: JudgmentLogLabel, body: string, children: JudgmentLogChild[] = []) {
  return interpretEntry({ label, body, children, lineNo: 3 });
}

describe('interpretEntry: 承認', () => {
  it.each([
    ['人: 承認', { kind: 'human', outcome: 'approve' }],
    ['人: 修正して承認', { kind: 'human', outcome: 'modified' }],
    ['人: 差し戻し', { kind: 'human', outcome: 'reject' }],
  ])('%s', (who, decision) => {
    const r = run('承認', `仕様書（範囲）の What 承認（${who}）。理由は X`);
    expect(r.warnings).toEqual([]);
    expect(r.detail).toMatchObject({
      kind: 'approval',
      subject: '仕様書（範囲）の What 承認',
      decision,
      reason: '理由は X',
    });
  });

  it('モデルは省ける。2 回目は警告して最初の値を使う', () => {
    expect(run('承認', '主題（人: 承認）').detail).toMatchObject({ modelId: null });
    const r = run('承認', '主題（人: 承認）', [child('モデル', 'claude-opus-5-5'), child('モデル', 'other', 11)]);
    expect(r.detail).toMatchObject({ modelId: 'claude-opus-5-5' });
    expect(r.warnings.map((w) => w.kind)).toEqual(['duplicate_child']);
  });

  it('空のモデルは警告して捨て、後の有効値を使う', () => {
    const empty = run('承認', '主題（人: 承認）', [child('モデル', '')]);
    expect(empty.detail).toMatchObject({ modelId: null });
    expect(empty.warnings.map((w) => w.kind)).toEqual(['invalid_child_value']);
    const later = run('承認', '主題（人: 承認）', [child('モデル', ''), child('モデル', 'claude-opus-5-5', 11)]);
    expect(later.detail).toMatchObject({ modelId: 'claude-opus-5-5' });
    expect(later.warnings.map((w) => w.kind)).toEqual(['invalid_child_value']);
  });

  it('理由は省ける', () => {
    const r = run('承認', '主題（人: 承認）');
    expect(r.detail).toMatchObject({ kind: 'approval', subject: '主題', reason: '' });
  });

  it.each(['主題（代行: 差し戻し）。x', '主題（AI: 承認）。x', '主題。理由', '（人: 承認）。主題なし'])(
    '書式外の本文は invalid: %s',
    (body) => {
      const r = run('承認', body);
      expect(r.detail.kind).toBe('invalid');
      expect(r.warnings.map((w) => w.kind)).toEqual(['invalid_body']);
    },
  );

  it('子項目をすべて読む', () => {
    const r = run('承認', '主題（代行: 承認）。理由', [
      child('エージェント判断', '承認 / 網羅'),
      child('ゲート', 'delegable'),
      child('重大度', 'medium'),
      child('操作', 'code_change'),
      child('対象', '/a/x.ts, /a/y.ts'),
      child('論点', '粒度 → ファイル単位'),
      child('論点', '回答待ち'),
      child('引用', '/docs/norm.ja.md §2.1 「逐語の 引用」'),
      child('引用', '/docs/other.ja.md §3 「別」'),
      child('規範版', 'norm.ja.md@0123abcd'),
      child('モデル', 'claude-opus-5-5'),
    ]);
    expect(r.detail).toEqual({
      kind: 'approval',
      subject: '主題',
      decision: { kind: 'invalid_delegation', missing: ['論点の回答'] },
      reason: '理由',
      agentJudgment: 'approve',
      coverage: 'covered',
      gate: { verdict: 'delegable', reasons: [] },
      severity: 'medium',
      operationKind: 'code_change',
      targetPaths: ['/a/x.ts', '/a/y.ts'],
      points: [
        { point: '粒度', answer: 'ファイル単位' },
        { point: '回答待ち', answer: null },
      ],
      citations: [
        { path: '/docs/norm.ja.md', section: '2.1', quote: '逐語の 引用' },
        { path: '/docs/other.ja.md', section: '3', quote: '別' },
      ],
      doctrineVersions: [{ document: 'norm.ja.md', commitSha: '0123abcd' }],
      modelId: 'claude-opus-5-5',
    });
    expect(r.warnings.map((w) => w.kind)).toEqual(['invalid_delegation']);
  });

  it('ゲートの理由・英語の判断語・人の承認には代行の検査をしない', () => {
    const r = run('承認', '主題（人: 承認）', [
      child('エージェント判断', 'escalate / silent'),
      child('ゲート', 'escalate（underspecified_instruction、doctrine_silent）'),
    ]);
    expect(r.warnings).toEqual([]);
    expect(r.detail).toMatchObject({
      agentJudgment: 'escalate',
      coverage: 'silent',
      gate: { verdict: 'escalate', reasons: ['underspecified_instruction', 'doctrine_silent'] },
      decision: { kind: 'human', outcome: 'approve' },
    });
  });

  it.each([
    [[child('ゲート', 'escalate')], ['ゲート']],
    [[child('重大度', 'high')], ['重大度']],
    [[child('操作', 'dependency_change')], ['操作']],
    [[child('操作', 'destructive_git')], ['操作']],
    [[child('エージェント判断', '承認 / 矛盾')], ['カバレッジ']],
    [[child('エージェント判断', '承認 / ODD 外')], ['カバレッジ']],
    [[child('エージェント判断', '差し戻し / 網羅')], ['エージェント判断']],
    [[child('エージェント判断', 'エスカレート / 沈黙')], ['エージェント判断']],
  ])('代行の条件に反する子項目は invalid_delegation: %j', (extra, missing) => {
    const r = run('承認', '主題（代行: 承認）', [
      child('引用', '/n.md §1 「a」'),
      child('規範版', 'n.md@abcdef1'),
      ...extra,
    ]);
    expect(r.detail).toMatchObject({ decision: { kind: 'invalid_delegation', missing } });
  });

  it.each([
    [[child('操作', 'code_change')]],
    [[child('エージェント判断', '承認 / 網羅')]],
  ])('代行の条件どおりの子項目は代行として数える: %j', (extra) => {
    const r = run('承認', '主題（代行: 承認）', [child('引用', '/n.md §1 「a」'), child('規範版', 'n.md@abcdef1'), ...extra]);
    expect(r.detail).toMatchObject({ decision: { kind: 'delegated' } });
  });

  it('引用の節名とパスは空白を含められる', () => {
    const r = run('承認', '主題（代行: 承認）', [
      child('引用', '/my docs/norm.ja.md §1. Scope 「逐語 の 引用」'),
      child('規範版', 'norm.ja.md@abcdef1'),
    ]);
    expect(r.warnings).toEqual([]);
    expect(r.detail).toMatchObject({
      citations: [{ path: '/my docs/norm.ja.md', section: '1. Scope', quote: '逐語 の 引用' }],
      decision: { kind: 'delegated' },
    });
  });

  it('値の崩れた子項目は警告して捨てる（引用が全部崩れた代行は不成立）', () => {
    const r = run('承認', '主題（代行: 承認）', [
      child('引用', 'relative.md §1 「a」', 11),
      child('引用', '/abs.md 節なし', 12),
      child('規範版', 'n.md@xyz', 13),
      child('重大度', 'extreme', 14),
      child('操作', 'rm_rf', 15),
      child('エージェント判断', 'たぶん承認', 16),
      child('重大度', 'low', 17),
      child('重大度', 'medium', 18),
      child('未知', 'x', 19),
    ]);
    expect(r.detail).toMatchObject({
      citations: [],
      doctrineVersions: [],
      severity: 'low',
      operationKind: null,
      agentJudgment: null,
      coverage: null,
      decision: { kind: 'invalid_delegation', missing: ['引用', '規範版'] },
    });
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([
      [11, 'invalid_child_value'],
      [12, 'invalid_child_value'],
      [13, 'invalid_child_value'],
      [14, 'invalid_child_value'],
      [15, 'invalid_child_value'],
      [16, 'invalid_child_value'],
      [18, 'duplicate_child'],
      [19, 'unknown_child_key'],
      [3, 'invalid_delegation'],
    ]);
  });
});

describe('interpretEntry: drift 解決', () => {
  it.each([
    ['#drift-01 是正。理由: 直した', 'fixed'],
    ['#abc123 逸脱受容。理由: 意図した', 'accepted_deviation'],
  ])('%s', (body, kind) => {
    const r = run('drift 解決', body);
    expect(r.warnings).toEqual([]);
    expect(r.detail).toEqual({
      kind: 'drift_resolution',
      driftId: body.slice(1, body.indexOf(' ')),
      resolutionKind: kind,
      reason: body.slice(body.indexOf('理由: ') + 4),
    });
  });

  it.each(['drift-01 是正。理由: x', '#d 直した。理由: x', '#d 是正', '#d 是正。理由: '])('書式外は invalid: %s', (body) => {
    expect(run('drift 解決', body).detail.kind).toBe('invalid');
  });
});

describe('interpretEntry: レビュー対処', () => {
  it('finding ID とコミット SHA を読む', () => {
    expect(run('レビュー対処', '#rf-42 → 0123abcDEF').detail).toEqual({
      kind: 'review_address',
      findingId: 'rf-42',
      commitSha: '0123abcdef',
    });
  });

  it.each(['#rf-42 0123abc', '#rf-42 → xyz', 'rf → 0123abc'])('書式外は invalid: %s', (body) => {
    expect(run('レビュー対処', body).detail.kind).toBe('invalid');
  });
});

describe('interpretEntry: 緊急操作', () => {
  it.each([
    ['rollback_executed 2026-12-21 12:30。理由: 壊れた', '2026-12-21T12:30:00.000Z'],
    ['kill_switch_on 2026-12-21T12:30:05Z。理由: 暴走', '2026-12-21T12:30:05.000Z'],
    ['kill_switch_off 2026-12-21T12:30:05.123Z。理由: 復旧', '2026-12-21T12:30:05.123Z'],
  ])('%s', (body, at) => {
    const r = run('緊急操作', body);
    expect(r.detail).toMatchObject({ kind: 'emergency', occurredAt: at });
  });

  it.each(['explode 2026-12-21 12:30。理由: x', 'rollback_executed 昨日。理由: x', 'rollback_executed 2026-12-21 12:30'])(
    '書式外は invalid: %s',
    (body) => {
      expect(run('緊急操作', body).detail.kind).toBe('invalid');
    },
  );
});

describe('interpretEntry: 振り返り訂正', () => {
  it('結果を outcome に写し、タグとメモを読む', () => {
    const sid = '8156d790-91b4-4ea6-9e67-4eb8e3349dcf';
    const r = run('振り返り訂正', `${sid} 結果=failed`, [child('タグ', 'a, b ,, c'), child('メモ', '本文')]);
    expect(r.warnings).toEqual([]);
    expect(r.detail).toEqual({
      kind: 'flight_review_correction',
      sessionId: sid,
      outcome: 'unachieved',
      tags: ['a', 'b', 'c'],
      notes: '本文',
    });
  });

  it.each([
    ['success', 'achieved'],
    ['partial', 'partial'],
  ])('%s → %s、タグ・メモは省ける', (result, outcome) => {
    const r = run('振り返り訂正', `8156d790-91b4-4ea6-9e67-4eb8e3349dcf 結果=${result}`);
    expect(r.detail).toMatchObject({ outcome, tags: [], notes: null });
  });

  it.each(['x 結果=success', '8156d790-91b4-4ea6-9e67-4eb8e3349dcf 結果=ok'])('書式外は invalid: %s', (body) => {
    expect(run('振り返り訂正', body).detail.kind).toBe('invalid');
  });
});
