/**
 * grounding.cjs の委任成績集計（delegation ブロック）のリグレッションテスト。
 *
 * 由来: 正規表現末尾の \b は JS では \w=[A-Za-z0-9_] 基準のため日本語直後に成立せず、
 * 「採用」「差し戻し」が永久に不一致になるバグをマージ前レビューが検出した(2026-07-16)。
 * 書式契約は anytime-dev-cycle references/delegation.md §2.2 と同期する。
 */
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function runGroundingRaw(setup) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'grounding-delegation-'));
  try {
    setup(ws);
    const r = spawnSync(process.execPath, [path.join(__dirname, 'grounding.cjs')], {
      cwd: ws,
      encoding: 'utf-8',
      timeout: 60000,
    });
    expect(r.status).toBe(0);
    return JSON.parse(r.stdout);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
}

function runGrounding(setup) {
  return runGroundingRaw(setup).delegation;
}

// modelBehavior 検証用の最小 activity.db を <ws>/.anytime/trail/db に作る。
// grounding が参照する列のみ定義する(他クエリはテーブル不在でエラーになるが q() が握って続行する)。
function writeTrailDb(ws, { sessions, messages, toolCalls }) {
  const dbDir = path.join(ws, '.anytime', 'trail', 'db');
  fs.mkdirSync(dbDir, { recursive: true });
  const db = new DatabaseSync(path.join(dbDir, 'activity.db'));
  db.exec(`CREATE TABLE activity_sessions (id TEXT PRIMARY KEY, start_time TEXT);
    CREATE TABLE activity_messages (session_id TEXT, type TEXT, model TEXT, agent_model TEXT, output_tokens INTEGER);
    CREATE TABLE activity_message_tool_calls (session_id TEXT, model TEXT, is_error INTEGER, has_thinking INTEGER, turn_exec_ms INTEGER);`);
  // start_time は SQLite の datetime 式で評価させる(プリペアド値だと文字列リテラルになり
  // grounding 側の datetime('now','-30 days') との比較が壊れる)。mod は '0 days'/'-40 days' 等。
  for (const s of sessions) {
    db.prepare("INSERT INTO activity_sessions VALUES (?, datetime('now', ?))").run(s.id, s.mod);
  }
  for (const m of messages) {
    db.prepare('INSERT INTO activity_messages VALUES (?,?,?,?,?)').run(
      m.session_id, m.type, m.model, m.agent_model ?? null, m.output_tokens,
    );
  }
  for (const t of toolCalls) {
    db.prepare('INSERT INTO activity_message_tool_calls VALUES (?,?,?,?,?)').run(
      t.session_id, t.model, t.is_error, 0, t.turn_exec_ms,
    );
  }
  db.close();
}

function writeDocs(ws, planLines) {
  const docs = path.join(ws, 'docs');
  fs.mkdirSync(path.join(docs, 'plan'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.anytime', 'trail'), { recursive: true });
  fs.writeFileSync(
    path.join(ws, '.anytime', 'trail', 'lep.json'),
    JSON.stringify({ sources: { docs: { root: docs } } }),
  );
  fs.writeFileSync(path.join(docs, 'plan', 'p.md'), planLines.join('\n'));
}

describe('grounding.cjs delegation 集計', () => {
  test('採用/差し戻し/abstain を版数別に数える（日本語直後の境界で取りこぼさない）', () => {
    const delegation = runGrounding((ws) =>
      writeDocs(ws, [
        '- 委譲結果: 雛形v2 採用 — 所感',
        '- 委譲結果: 雛形v2 差し戻し — 乖離内容',
        '- 委譲結果: 雛形v2 採用',
        '- 委譲結果: 雛形v3 abstain — 前提不整合',
        '- 委譲結果: 雛形v2 採用形 これは誤マッチさせない',
        '  - 委譲結果: 雛形v2 採用 — 行頭固定なのでネストは数えない',
      ]),
    );
    expect(delegation.recorded).toBe(4);
    expect(delegation.byVersion.v2).toEqual({ 採用: 2, 差し戻し: 1, abstain: 0 });
    expect(delegation.byVersion.v3).toEqual({ 採用: 0, 差し戻し: 0, abstain: 1 });
  });

  test('モデルタグ [model] を版数別とモデル別の双方に数える（後方互換）', () => {
    const delegation = runGrounding((ws) =>
      writeDocs(ws, [
        '- 委譲結果: 雛形v2 [codex] 採用 — 所感',
        '- 委譲結果: 雛形v2 [codex] 差し戻し — 乖離',
        '- 委譲結果: 雛形v2 [qwen3:8b] 採用 — 所感',
        '- 委譲結果: 雛形v2 採用 — モデルタグなし旧書式',
        '- 委譲結果: 雛形v2 [codex] 採用形 これは誤マッチさせない',
      ]),
    );
    // 版数別は従来どおり（タグ有無に依らず数える）
    expect(delegation.byVersion.v2).toEqual({ 採用: 3, 差し戻し: 1, abstain: 0 });
    // モデル別: タグ付きはモデル名で、タグなしは (unspecified) で集計
    expect(delegation.byModel.codex).toEqual({ 採用: 1, 差し戻し: 1, abstain: 0 });
    expect(delegation.byModel['qwen3:8b']).toEqual({ 採用: 1, 差し戻し: 0, abstain: 0 });
    expect(delegation.byModel['(unspecified)']).toEqual({ 採用: 1, 差し戻し: 0, abstain: 0 });
  });

  test('docs root 未解決は測定不能 null（0 件と区別する）', () => {
    const snapshot = runGroundingRaw(() => {
      /* lep.json なし */
    });
    const delegation = snapshot.delegation;
    expect(delegation.docsRoot).toBeNull();
    expect(delegation.recorded).toBeNull();
    expect(delegation.declinedDocOnly).toBeNull();
    expect(delegation.byVersion).toBeNull();
    expect(delegation.byModel).toBeNull();
    expect(snapshot.errors.some((e) => typeof e === 'string' && e.includes('delegation'))).toBe(true);
  });

  it('E6 は見送り件数に含め、委譲率の分母から除く', () => {
    const lines = ['- 委譲結果: 雛形v3 [codex] 採用', '- 委譲見送り: [E2] 小規模変更'];
    const before = runGrounding((ws) => writeDocs(ws, lines));
    const after = runGrounding((ws) => writeDocs(ws, [...lines, '- 委譲見送り: [E6] 文書更新']));
    expect(before.delegationRatePct).toBe(50);
    expect(after).toMatchObject({
      declined: 2, declinedDocOnly: 1, declinedByExclusion: { E2: 1, E6: 1 },
      delegationRatePct: before.delegationRatePct,
    });
  });

  it('E6 だけなら委譲率は測定不能になる', () => {
    const delegation = runGrounding((ws) => writeDocs(ws, ['- 委譲見送り: [E6] 文書更新']));
    expect(delegation).toMatchObject({ declined: 1, declinedDocOnly: 1, delegationRatePct: null });
  });

  test('lep.json が無くても docs/plans の委譲結果を集計する', () => {
    const snapshot = runGroundingRaw((ws) => {
      const plans = path.join(ws, 'docs', 'plans');
      fs.mkdirSync(plans, { recursive: true });
      fs.writeFileSync(path.join(plans, 'p.md'), '- 委譲結果: 雛形v3 [codex] 採用\n');
    });
    expect(snapshot.delegation.docsRoot).not.toBeNull();
    expect(snapshot.delegation.recorded).toBe(1);
  });

  test('docs はあるが plan / plans が無ければ理由付きの測定不能にする', () => {
    const snapshot = runGroundingRaw((ws) => {
      fs.mkdirSync(path.join(ws, 'docs'), { recursive: true });
    });
    expect(snapshot.delegation.recorded).toBeNull();
    expect(snapshot.errors.some((e) =>
      typeof e === 'string' && e.includes('delegation') && e.includes('plan') && e.includes('plans'),
    )).toBe(true);
  });
});

describe('grounding.cjs delegation 見積り─実測突合(estimates)', () => {
  test('見積り・実測を直前未ペア(同一モデル)でペアリングし referenceClass を中央値集計する', () => {
    const delegation = runGrounding((ws) =>
      writeDocs(ws, [
        '- 委譲見積: [sonnet] out≈8k / wall≈15m / カテゴリ=定型実装 — 根拠: 類似3件の中央値',
        '- 委譲結果: 雛形v3 [sonnet] 採用 — 所感',
        '- 委譲実測: [sonnet] out≈12k / wall≈30m',
        '- 委譲見積: [sonnet] out≈4k / wall≈10m / カテゴリ=定型実装',
        '- 委譲実測: [sonnet] out≈2k / wall≈5m',
        '- 委譲見積: [codex] out≈10k / wall≈20m / カテゴリ=バグ調査',
        '- 委譲実測: [codex] out≈10k / wall≈20m',
        '- 委譲見積: 不正書式(モデルタグなし)は数えない',
        '  - 委譲見積: [sonnet] out≈1k / wall≈1m / カテゴリ=x 行頭固定なのでネストは数えない',
      ]),
    );
    const est = delegation.estimates;
    expect(est.recorded).toBe(3);
    expect(est.actuals).toBe(3);
    expect(est.paired).toBe(3);
    expect(est.unpairedEstimates).toBe(0);
    expect(est.unpairedActuals).toBe(0);
    const key = (c, m) => est.referenceClass.find((r) => r.category === c && r.model === m);
    // sonnet×定型実装: 実測中央値 out=(12+2)/2=7k wall=(30+5)/2=17.5m、誤差比中央値 out=(1.5+0.5)/2=1 wall=(2+0.5)/2=1.25
    expect(key('定型実装', 'sonnet')).toEqual({
      category: '定型実装',
      model: 'sonnet',
      n: 2,
      medianActualOutK: 7,
      medianActualWallM: 17.5,
      medianErrorOut: 1,
      medianErrorWall: 1.25,
    });
    expect(key('バグ調査', 'codex')).toMatchObject({ n: 1, medianErrorOut: 1, medianErrorWall: 1 });
  });

  test('モデル不一致・対応なしの実測は unpaired に計上し referenceClass へ入れない', () => {
    const delegation = runGrounding((ws) =>
      writeDocs(ws, [
        '- 委譲見積: [sonnet] out≈8k / wall≈15m / カテゴリ=定型実装',
        '- 委譲実測: [codex] out≈9k / wall≈9m',
      ]),
    );
    const est = delegation.estimates;
    expect(est.recorded).toBe(1);
    expect(est.actuals).toBe(1);
    expect(est.paired).toBe(0);
    expect(est.unpairedEstimates).toBe(1);
    expect(est.unpairedActuals).toBe(1);
    expect(est.referenceClass).toEqual([]);
  });

  test('docs root 未解決は estimates も測定不能 null', () => {
    const delegation = runGrounding(() => {
      /* lep.json なし */
    });
    expect(delegation.estimates).toBeNull();
  });
});

describe('grounding.cjs modelBehavior 集計', () => {
  function byModelOf(setup) {
    const mb = runGroundingRaw(setup).modelBehavior;
    const map = {};
    for (const e of mb.byModel) map[e.model] = e;
    return { mb, map };
  }

  test('冗長性(model キー)とツール挙動を突合し、除外・窓境界・tool のみ分離を守る', () => {
    const { mb, map } = byModelOf((ws) =>
      writeTrailDb(ws, {
        sessions: [
          { id: 's_in', mod: '0 days' },
          { id: 's_out', mod: '-40 days' },
        ],
        messages: [
          { session_id: 's_in', type: 'assistant', model: 'claude-opus-4-8', output_tokens: 1000 },
          { session_id: 's_in', type: 'assistant', model: 'claude-opus-4-8', output_tokens: 500 },
          { session_id: 's_in', type: 'assistant', model: 'claude-haiku-4-5', output_tokens: 100 },
          { session_id: 's_in', type: 'assistant', model: '', output_tokens: 999 }, // 空 model 除外
          { session_id: 's_in', type: 'user', model: 'claude-opus-4-8', output_tokens: 0 }, // 非 assistant 除外
          { session_id: 's_out', type: 'assistant', model: 'claude-opus-4-8', output_tokens: 9999 }, // 窓外除外
        ],
        toolCalls: [
          { session_id: 's_in', model: 'claude-opus-4-8', is_error: 0, turn_exec_ms: 100 },
          { session_id: 's_in', model: 'claude-opus-4-8', is_error: 1, turn_exec_ms: 300 },
          { session_id: 's_in', model: 'claude-sonnet-5', is_error: 0, turn_exec_ms: 50 }, // tool のみ
          { session_id: 's_out', model: 'claude-opus-4-8', is_error: 1, turn_exec_ms: 999 }, // 窓外除外
        ],
      }),
    );

    expect(mb.windowDays).toBe(30);
    expect(mb.minSampleForJudgment).toBe(5);

    expect(map['claude-opus-4-8']).toEqual({
      model: 'claude-opus-4-8',
      assistantMsgs: 2,
      avgOutputTokens: 750,
      toolCalls: 2,
      toolErrorRatePct: 50,
      avgTurnExecMs: 200,
    });
    // tool 呼び出しの無いモデルは tool 指標が null
    expect(map['claude-haiku-4-5']).toMatchObject({
      assistantMsgs: 1,
      avgOutputTokens: 100,
      toolCalls: null,
      toolErrorRatePct: null,
      avgTurnExecMs: null,
    });
    // assistant メッセージの無いモデル(tool のみ)は verbosity 指標が null で分離される
    expect(map['claude-sonnet-5']).toMatchObject({
      assistantMsgs: null,
      avgOutputTokens: null,
      toolCalls: 1,
      toolErrorRatePct: 0,
      avgTurnExecMs: 50,
    });
    // 空 model は byModel に現れない
    expect(map['']).toBeUndefined();
  });
});

describe('grounding.cjs delegation effectiveness', () => {
  test('モデル×effort の採用率とリトライ込み CpAT を集計する', () => {
    const delegation = runGrounding((ws) => writeDocs(ws, [
      '- 委譲結果: 雛形v2 [sonnet] 採用 — effort=low',
      '- 委譲結果: 雛形v2 [sonnet] 差し戻し — 理由 effort=low',
      '- 委譲結果: 雛形v2 [sonnet] abstain — effort=low',
      '- 委譲結果: 雛形v3 [sonnet] 採用 — effort=high',
      '- 委譲結果: 雛形v3 [sonnet] 採用',
      '- 委譲結果: 雛形v3 [codex] abstain — effort=xhigh',
      '- 委譲結果: 雛形v3 [codex] 差し戻し — effort=max',
      '- 委譲結果: 雛形v3 採用 — effort=medium',
      '- 委譲実測: [sonnet] out≈10k / wall≈1m',
      '- 委譲実測: [sonnet] out≈3k / wall≈2m',
      '- 委譲実測: [codex] out≈5k / wall≈2m',
      '- 委譲実測: [actual-only] out≈2.5k / wall≈1m',
      '- 委譲見送り: [E2] 小変更',
    ]));
    expect(delegation.effectiveness.byModelEffort).toEqual([
      { model: 'sonnet', effort: 'low', 採用: 1, 差し戻し: 0, abstain: 1, acceptRatePct: 100 },
      { model: 'sonnet', effort: '(unspecified)', 採用: 1, 差し戻し: 1, abstain: 0, acceptRatePct: 50 }, // 理由文中の effort= は拾わない
      { model: 'sonnet', effort: 'high', 採用: 1, 差し戻し: 0, abstain: 0, acceptRatePct: 100 },
      { model: 'codex', effort: 'xhigh', 採用: 0, 差し戻し: 0, abstain: 1, acceptRatePct: null },
      { model: 'codex', effort: 'max', 採用: 0, 差し戻し: 1, abstain: 0, acceptRatePct: 0 },
      { model: '(unspecified)', effort: 'medium', 採用: 1, 差し戻し: 0, abstain: 0, acceptRatePct: 100 },
    ]);
    expect(delegation.effectiveness.cpat).toEqual([
      { model: 'sonnet', accepted: 3, results: 5, actuals: 2, sumActualOutK: 13, cpatOutK: 4.33 },
      { model: 'codex', accepted: 0, results: 2, actuals: 1, sumActualOutK: 5, cpatOutK: null },
      { model: '(unspecified)', accepted: 1, results: 1, actuals: 0, sumActualOutK: 0, cpatOutK: 0 },
      { model: 'actual-only', accepted: 0, results: 0, actuals: 1, sumActualOutK: 2.5, cpatOutK: null },
    ]);
    expect(delegation).toMatchObject({
      recorded: 8, declined: 1, delegationRatePct: 88.9,
      byVersion: { v2: { 採用: 1, 差し戻し: 1, abstain: 1 }, v3: { 採用: 3, 差し戻し: 1, abstain: 1 } },
      byModel: { sonnet: { 採用: 3, 差し戻し: 1, abstain: 1 }, codex: { 採用: 0, 差し戻し: 1, abstain: 1 }, '(unspecified)': { 採用: 1, 差し戻し: 0, abstain: 0 } },
      estimates: { recorded: 0, actuals: 4, paired: 0, unpairedEstimates: 0, unpairedActuals: 4, referenceClass: [] },
    });
  });

  test('採用率は小数1桁、未定義 effort は unspecified、別ファイルも合算', () => {
    const delegation = runGrounding((ws) => {
      writeDocs(ws, [
        '- 委譲結果: 雛形v2 [sonnet] 採用 — effort=invalid',
        '- 委譲結果: 雛形v2 [sonnet] 差し戻し',
        '- 委譲実測: [sonnet] out≈1k / wall≈1m',
      ]);
      fs.writeFileSync(path.join(ws, 'docs', 'plan', 'q.md'), [
        '- 委譲結果: 雛形v2 [sonnet] 差し戻し',
        '- 委譲実測: [sonnet] out≈2k / wall≈1m',
      ].join('\n'));
    });
    expect(delegation.effectiveness.byModelEffort).toEqual([
      { model: 'sonnet', effort: '(unspecified)', 採用: 1, 差し戻し: 2, abstain: 0, acceptRatePct: 33.3 },
    ]);
    expect(delegation.effectiveness.cpat[0]).toMatchObject({ actuals: 2, sumActualOutK: 3, cpatOutK: 3 });
  });

  test('plan 不在は null、空 plan は空の集計', () => {
    expect(runGrounding(() => {}).effectiveness).toBeNull();
    expect(runGrounding((ws) => fs.mkdirSync(path.join(ws, 'docs'))).effectiveness).toBeNull();
    expect(runGrounding((ws) => writeDocs(ws, [])).effectiveness).toEqual({ byModelEffort: [], cpat: [] });
  });
});
