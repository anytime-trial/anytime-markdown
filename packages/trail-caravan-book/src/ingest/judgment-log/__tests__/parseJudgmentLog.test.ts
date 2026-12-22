import { parseJudgmentLog } from '../parseJudgmentLog';

// 判断ログ（log.md）の機械可読の書式（spec 31.trail/24 §2）を読むパーサのテスト。
// 書式外の行は throw せず警告にする（§4.3 fail-open）。

const SOURCE = '/docs/records/tasks/TASK-20261221-judgment-log-ingest/log.md';
const SID = '723b42ec-67bc-4ad3-95ae-41581ae6dd68';
const SID2 = '8156d790-91b4-4ea6-9e67-4eb8e3349dcf';

function lines(...xs: string[]): string {
  return xs.join('\n');
}

describe('parseJudgmentLog: 骨格', () => {
  it('タスク ID をディレクトリ名から取り、見出し・セッション ID・項目を読む', () => {
    const md = lines(
      '## 2026-12-21 12:11 判断ログ',
      '',
      `セッション ID: ${SID}（時刻は UTC）`,
      '',
      '- 目的: Trail が必要な情報を log.md から取得するようにする',
      '- 決定: パーサを純粋関数にする。理由: テストしやすい',
      '- 却下: 正規表現 1 本で読む案。理由: 警告の行番号が取れない',
      '- 訂正: 前の決定の理由は誤り',
      '- 残り: T3 の取り込み',
      '- 完了: 実装した',
    );
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.taskId).toBe('TASK-20261221-judgment-log-ingest');
    expect(r.warnings).toEqual([]);
    expect(r.blocks).toHaveLength(1);
    const b = r.blocks[0];
    expect(b.headingAt).toBe('2026-12-21T12:11:00.000Z');
    expect(b.sessionId).toBe(SID);
    expect(b.lineNo).toBe(1);
    expect(b.entries.map((e) => e.label)).toEqual(['目的', '決定', '却下', '訂正', '残り', '完了']);
    expect(b.entries[0]).toMatchObject({
      label: '目的',
      body: 'Trail が必要な情報を log.md から取得するようにする',
      children: [],
      lineNo: 5,
      detail: { kind: 'purpose' },
    });
    expect(b.entries[1].detail).toEqual({ kind: 'note', label: '決定' });
    expect(b.entries[5].detail).toEqual({ kind: 'completion' });
  });

  it('複数ブロックを順に読み、CRLF と frontmatter・H1 を許す', () => {
    const md = [
      '---',
      'title: x',
      '---',
      '# 判断ログ',
      '',
      '## 2026-12-21 12:11 判断ログ',
      `セッション ID: ${SID}`,
      '- 決定: A',
      '',
      '## 2026-12-22 01:02 判断ログ',
      '',
      `セッション ID: ${SID2}`,
      '- 決定: B',
    ].join('\r\n');
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.warnings).toEqual([]);
    expect(r.blocks.map((b) => [b.headingAt, b.sessionId, b.entries[0].body, b.entries[0].lineNo])).toEqual([
      ['2026-12-21T12:11:00.000Z', SID, 'A', 8],
      ['2026-12-22T01:02:00.000Z', SID2, 'B', 13],
    ]);
  });

  it('子項目は 2 文字下げで直前の項目に付き、行番号を持つ', () => {
    const md = lines(
      '## 2026-12-21 12:11 判断ログ',
      `セッション ID: ${SID}`,
      '- 振り返り訂正: ' + SID2 + ' 結果=partial',
      '  - タグ: a, b',
      '  - メモ: 途中で止めた',
    );
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.warnings).toEqual([]);
    expect(r.blocks[0].entries[0].children).toEqual([
      { key: 'タグ', value: 'a, b', lineNo: 4 },
      { key: 'メモ', value: '途中で止めた', lineNo: 5 },
    ]);
  });
});

describe('parseJudgmentLog: 書式外は警告にして他を読む', () => {
  it('タスク ID の無いパスは taskId=null と警告', () => {
    const r = parseJudgmentLog('', '/tmp/x/log.md');
    expect(r.taskId).toBeNull();
    expect(r.warnings.map((w) => w.kind)).toEqual(['invalid_task_dir']);
  });

  it('セッション ID の無いブロックは取り込まず、次のブロックは読む', () => {
    const md = lines(
      '## 2026-12-21 12:11 判断ログ',
      '',
      '- 決定: 取り込まれない',
      '- 決定: これも',
      '## 2026-12-21 13:00 判断ログ',
      `セッション ID: ${SID}`,
      '- 決定: 取り込まれる',
    );
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.blocks).toHaveLength(1);
    expect(r.blocks[0].entries[0].body).toBe('取り込まれる');
    expect(r.warnings).toEqual([{ lineNo: 1, kind: 'missing_session_id', message: expect.any(String) }]);
  });

  it('UUID でないセッション ID はブロックごと落とす', () => {
    const md = lines('## 2026-12-21 12:11 判断ログ', 'セッション ID: abc', '- 決定: x');
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.blocks).toEqual([]);
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([[2, 'missing_session_id']]);
  });

  // 回帰: 定義書は「承認記録」「レビュー記録」の見出しも認めるのに、ブロックごと読み飛ばしていた。
  it.each(['判断ログ', '承認記録', 'レビュー記録'])('見出しの種類「%s」を読み、取り込み先はラベルで決める', (kind) => {
    const md = lines(`## 2026-12-21 12:11 ${kind}`, '', `セッション ID: ${SID}`, '', '- レビュー対処: #f1 → abcdef1', '- 決定: x。理由: y');
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.warnings).toEqual([]);
    expect(r.blocks[0].headingAt).toBe('2026-12-21T12:11:00.000Z');
    expect(r.blocks[0].entries.map((e) => e.label)).toEqual(['レビュー対処', '決定']);
  });

  it('書式外の見出しは警告し、その下の行は次の見出しまで読まない', () => {
    const md = lines(
      '## 2026-12-21 判断ログ',
      `セッション ID: ${SID}`,
      '- 決定: x',
      '## 2026-13-40 12:11 判断ログ',
      `セッション ID: ${SID}`,
      '## 2026-12-21 12:11 判断ログ',
      `セッション ID: ${SID}`,
      '- 決定: y',
    );
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.blocks.map((b) => b.entries.map((e) => e.body))).toEqual([['y']]);
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([
      [1, 'invalid_heading'],
      [4, 'invalid_heading'],
    ]);
  });

  it('未知のラベル・書式外の行・親の無い子項目・ブロック外の行を警告する', () => {
    const md = lines(
      'ブロック外の文',
      '## 2026-12-21 12:11 判断ログ',
      `セッション ID: ${SID}`,
      '  - タグ: 親なし',
      '- 感想: よかった',
      '  - メモ: 未知ラベルの子は親なし扱い',
      '- 決定：全角コロン',
      '普通の段落',
      '    - 深い: 子',
      '- 決定: 有効',
    );
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.blocks[0].entries.map((e) => e.body)).toEqual(['有効']);
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([
      [1, 'outside_block'],
      [4, 'orphan_child'],
      [5, 'unknown_label'],
      [6, 'orphan_child'],
      [7, 'invalid_line'],
      [8, 'invalid_line'],
      [9, 'invalid_line'],
    ]);
  });

  it('子項目を取らないラベルの子と、未知のキーを警告する（子は保持する）', () => {
    const md = lines(
      '## 2026-12-21 12:11 判断ログ',
      `セッション ID: ${SID}`,
      '- 決定: x',
      '  - メモ: y',
    );
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.blocks[0].entries[0].children).toEqual([{ key: 'メモ', value: 'y', lineNo: 4 }]);
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([[4, 'unknown_child_key']]);
  });

  it('本文の空な項目は警告する（完了は本文を省ける）', () => {
    const md = lines('## 2026-12-21 12:11 判断ログ', `セッション ID: ${SID}`, '- 決定:', '- 完了:');
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.blocks[0].entries.map((e) => e.detail.kind)).toEqual(['invalid', 'completion']);
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([[3, 'invalid_body']]);
  });

  it('構造を持つラベルの本文が崩れていれば invalid として残し警告する', () => {
    const md = lines(
      '## 2026-12-21 12:11 判断ログ',
      `セッション ID: ${SID}`,
      '- 承認: 範囲はユーザーが選んだ。doctrine judgment #141 に記録した',
    );
    const r = parseJudgmentLog(md, SOURCE);
    expect(r.blocks[0].entries[0].detail.kind).toBe('invalid');
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([[3, 'invalid_body']]);
  });
});

describe('parseJudgmentLog: 承認の代行', () => {
  const head = ['## 2026-12-21 12:11 判断ログ', `セッション ID: ${SID}`];

  it('引用と規範版の無い代行は invalid_delegation で警告し、代行として数えない', () => {
    const r = parseJudgmentLog(lines(...head, '- 承認: 仕様書（代行: 承認）。理由', '  - 重大度: low'), SOURCE);
    const d = r.blocks[0].entries[0].detail;
    expect(d.kind).toBe('approval');
    if (d.kind !== 'approval') throw new Error('unreachable');
    expect(d.decision).toEqual({
      kind: 'invalid_delegation',
      missing: ['引用', '規範版', '根拠', '却下案', '想定失敗', '成果物版'],
    });
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([[3, 'invalid_delegation']]);
  });

  it('子項目が揃った代行は delegated になり警告しない', () => {
    const r = parseJudgmentLog(
      lines(
        ...head,
        '- 承認: 仕様書（代行: 承認）。理由',
        '  - 引用: /docs/norm.ja.md §2.1 「逐語」',
        '  - 規範版: norm.ja.md@0123abc',
        '  - 根拠: 条項どおり',
        '  - 却下案: なし',
        '  - 想定失敗: 条項の読み違い',
        '  - 成果物版: /docs/spec.ja.md@0123abc',
      ),
      SOURCE,
    );
    const d = r.blocks[0].entries[0].detail;
    expect(d.kind === 'approval' && d.decision).toEqual({ kind: 'delegated' });
    expect(r.warnings).toEqual([]);
  });
});

describe('parseJudgmentLog: 実例（形式を固定する前の log.md）', () => {
  it('throw せず、警告を出して読める行は読む', () => {
    const md = lines(
      '## 2026-12-21 12:11 判断ログ',
      '',
      `セッション ID: ${SID2}（時刻は UTC）`,
      '',
      '- 目的: Trail の情報源を限る',
      '- 承認: 範囲はユーザーが選んだ（機能ごと削除、検証台帳も削除）。doctrine judgment #141 に記録した',
      '- 決定: MCP ツール list_groups も削除した。理由: 常に空を返すため',
      '- 残り: 拡張の新版リリース後に 041 → 042 を登録する',
    );
    const r = parseJudgmentLog(md, '/Shared/docs/records/tasks/TASK-20261221-trail-scope-reduction/log.md');
    expect(r.taskId).toBe('TASK-20261221-trail-scope-reduction');
    expect(r.blocks[0].entries.map((e) => e.detail.kind)).toEqual(['purpose', 'invalid', 'note', 'note']);
    expect(r.warnings.map((w) => [w.lineNo, w.kind])).toEqual([[6, 'invalid_body']]);
  });
});
