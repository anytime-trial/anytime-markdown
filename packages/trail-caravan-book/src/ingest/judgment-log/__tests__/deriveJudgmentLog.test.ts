import { deriveJudgmentLog, parseTaskIndex } from '../deriveJudgmentLog';
import { parseJudgmentLog } from '../parseJudgmentLog';

// 判断ログ 1 ファイルから取り込み先の行を組み立てる（spec 31.trail/24 §1・FR-JL-2〜4）

const PATH = '/docs/records/tasks/TASK-20261221-x/log.md';
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';

/** 承認に必須の 4 つの子項目 */
const MATERIAL_LINES = [
  '  - 根拠: 条項どおり',
  '  - 却下案: 列を分ける。理由: 読みにくい',
  '  - 想定失敗: 条項の読み違い',
  '  - 成果物版: /docs/spec.ja.md@abcdef1',
];

function derive(md: string, indexSummary: string | null = null) {
  const d = deriveJudgmentLog(parseJudgmentLog(md, PATH), { indexSummary });
  if (d === null) throw new Error('derivation is null');
  return d;
}

const LOG = [
  '## 2026-12-21 12:11 判断ログ',
  '',
  `セッション ID: ${S1}（時刻は UTC）`,
  '',
  '- 目的: log.md を取り込む',
  '- 承認: 取り込み先（人: 修正して承認）。列を足す',
  '  - 論点: 既存行 → 削除する',
  '  - 論点: 名前',
  '- 決定: A にする。理由: B',
  '',
  '## 2026-12-21 13:00 判断ログ',
  '',
  `セッション ID: ${S2}`,
  '',
  '- 承認: 取り込み先（人: 承認）。再確認',
  '  - エージェント判断: 承認 / 沈黙',
  '  - 論点: 名前 → caravan_judgment_log_entries',
  '- drift 解決: #d1 是正。理由: 直した',
  '- drift 解決: #d1 逸脱受容。理由: 受け入れる',
  '- レビュー対処: #f1 → ABCDEF1',
  `- 振り返り訂正: ${S1} 結果=partial`,
  '  - タグ: a, b',
  '- 完了: 済み',
  '',
].join('\n');

describe('deriveJudgmentLog', () => {
  it('目的・完了・セッションから指示を作る', () => {
    const d = derive(LOG);
    expect(d.instruction).toEqual({
      id: 'TASK-20261221-x',
      summary: 'log.md を取り込む',
      originSessionId: S1,
      startedAt: '2026-12-21T12:11:00.000Z',
      closedAt: '2026-12-21T13:00:00.000Z',
    });
    expect(d.sessions).toEqual([
      { sessionId: S1, sequence: 1, declaredAt: '2026-12-21T12:11:00.000Z' },
      { sessionId: S2, sequence: 2, declaredAt: '2026-12-21T13:00:00.000Z' },
    ]);
  });

  it('目的が無ければ index.md の説明を summary に使う（FR-JL-4）', () => {
    const md = ['## 2026-12-21 12:11 判断ログ', '', `セッション ID: ${S1}`, '', '- 決定: x。理由: y', ''].join('\n');
    expect(derive(md, '索引の説明').instruction?.summary).toBe('索引の説明');
    expect(derive(md).instruction?.summary).toBe('');
  });

  it('同じ主題の承認は後のブロックが勝ち、論点は和集合で回答は消えない', () => {
    const [j] = derive(LOG).judgments;
    expect(j.sessionId).toBe(S2);
    expect(j.decision).toEqual({ kind: 'human', outcome: 'approve', decidedAt: '2026-12-21T13:00:00.000Z' });
    expect(j.agentJudgment).toBe('approve');
    expect(j.coverage).toBe('silent');
    expect(j.points).toEqual([
      { point: '既存行', answer: '削除する', answeredAt: '2026-12-21T12:11:00.000Z' },
      { point: '名前', answer: 'caravan_judgment_log_entries', answeredAt: '2026-12-21T13:00:00.000Z' },
    ]);
  });

  it('エージェント判断が無い承認は escalate / silent として扱う', () => {
    const md = ['## 2026-12-21 12:11 判断ログ', '', `セッション ID: ${S1}`, '', '- 承認: X（人: 差し戻し）。違う', ''].join('\n');
    const [j] = derive(md).judgments;
    expect([j.agentJudgment, j.coverage, j.agentJudgmentStated]).toEqual(['escalate', 'silent', false]);
    expect(j.decision.kind).toBe('human');
  });

  it('代行は delegatedAt を持ち、条件を欠いた代行は判断待ちとして残す', () => {
    const md = [
      '## 2026-12-21 12:11 判断ログ',
      '',
      `セッション ID: ${S1}`,
      '',
      '- 承認: A（代行: 承認）。条項どおり',
      '  - 引用: /n.md §1 「x」',
      '  - 規範版: n.md@abcdef1',
      ...MATERIAL_LINES,
      '- 承認: B（代行: 承認）。引用なし',
      '',
    ].join('\n');
    const js = derive(md).judgments;
    expect(js.find((j) => j.subject === 'A')?.decision).toEqual({ kind: 'delegated', delegatedAt: '2026-12-21T12:11:00.000Z' });
    expect(js.find((j) => j.subject === 'B')?.decision).toEqual({ kind: 'invalid_delegation' });
  });

  it('最新の承認の判断の材料と成果物版を持つ。欠けた項目は null のまま', () => {
    const md = [
      '## 2026-12-21 12:11 判断ログ',
      '',
      `セッション ID: ${S1}`,
      '',
      '- 承認: A（人: 承認）。よい',
      ...MATERIAL_LINES,
      '- 承認: B（人: 承認）。材料なし',
      '',
    ].join('\n');
    const js = derive(md).judgments;
    expect(js.find((j) => j.subject === 'A')).toMatchObject({
      materials: { rationale: '条項どおり', rejected: [{ alternative: '列を分ける', reason: '読みにくい' }], premortem: '条項の読み違い' },
      artifactVersions: [{ path: '/docs/spec.ja.md', version: 'abcdef1' }],
    });
    expect(js.find((j) => j.subject === 'B')).toMatchObject({
      decision: { kind: 'human', outcome: 'approve' },
      materials: { rationale: null, rejected: null, premortem: null },
      artifactVersions: [],
    });
  });

  it('drift・指摘・振り返りは対象ごとに最後の記入を使う', () => {
    const d = derive(LOG);
    expect(d.driftResolutions).toEqual([
      expect.objectContaining({ driftId: 'd1', kind: 'accepted_deviation', note: '受け入れる', resolvedAt: '2026-12-21T13:00:00.000Z' }),
    ]);
    expect(d.reviewAddresses).toEqual([expect.objectContaining({ findingId: 'f1', commitSha: 'abcdef1' })]);
    expect(d.flightCorrections).toEqual([expect.objectContaining({ sessionId: S1, outcome: 'partial', tags: ['a', 'b'], notes: null })]);
  });

  it('全項目を項目表の行にする', () => {
    const d = derive(LOG);
    expect(d.entries.map((e) => e.label)).toEqual([
      '目的', '承認', '決定', '承認', 'drift 解決', 'drift 解決', 'レビュー対処', '振り返り訂正', '完了',
    ]);
    expect(JSON.parse(d.entries[1].childrenJson)).toHaveLength(2);
  });

  it('タスク ID の取れないパスは導出しない', () => {
    expect(deriveJudgmentLog(parseJudgmentLog(LOG, '/x/log.md'), { indexSummary: null })).toBeNull();
  });
});

describe('parseTaskIndex', () => {
  it('index.md の行からタスク ID と説明を取る', () => {
    const map = parseTaskIndex('# タスクの記録\n\n- [TASK-20261220-a](TASK-20261220-a/log.md): 説明 A\n- 関係ない行\n');
    expect([...map.entries()]).toEqual([['TASK-20261220-a', '説明 A']]);
  });
});

describe('deriveJudgmentLog: 引き継いだ論点と代行', () => {
  const delegatedLater = (pointsInLater: string[]) =>
    [
      '## 2026-12-21 12:11 判断ログ',
      '',
      `セッション ID: ${S1}`,
      '',
      '- 承認: 主題（人: 差し戻し）。曖昧',
      '  - 論点: 粒度',
      '',
      '## 2026-12-21 13:00 判断ログ',
      '',
      `セッション ID: ${S1}`,
      '',
      '- 承認: 主題（代行: 承認）。条項どおり',
      '  - 引用: /n.md §1 「a」',
      '  - 規範版: n.md@abcdef1',
      ...MATERIAL_LINES,
      ...pointsInLater,
      '',
    ].join('\n');

  it('前のブロックの未回答の論点が残る代行は invalid_delegation にし、警告を出す', () => {
    const d = derive(delegatedLater([]));
    expect(d.judgments).toHaveLength(1);
    expect(d.judgments[0].decision).toEqual({ kind: 'invalid_delegation' });
    expect(d.judgments[0].points).toEqual([{ point: '粒度', answer: null, answeredAt: null }]);
    expect(d.warnings).toEqual([
      { lineNo: 12, kind: 'invalid_delegation', message: expect.stringContaining('粒度') },
    ]);
  });

  it('後のブロックで論点に回答した代行は代行として数える', () => {
    const d = derive(delegatedLater(['  - 論点: 粒度 → ファイル単位']));
    expect(d.judgments[0].decision).toEqual({ kind: 'delegated', delegatedAt: '2026-12-21T13:00:00.000Z' });
    expect(d.warnings).toEqual([]);
  });
});
