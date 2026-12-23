/**
 * スキル本文の issue 起票の記述を固定する。
 *
 * 本文は LLM への手順書で実行時に検証されない。次の 2 方向の誤りは、どちらも静かに起きる。
 * - 起票先を解決できないワークスペース（gh が無い・未認証）を起票失敗として扱い、誤警報を出す
 * - 起票した issue にラベル agent を付け、人の採否を経ずに anytime-loop-start が自動実行する
 */
const fs = require('node:fs');
const path = require('node:path');

const skill = fs.readFileSync(path.join(__dirname, 'SKILL.md'), 'utf-8');

function sectionOf(startMarker, endMarker) {
  const start = skill.indexOf(startMarker);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = skill.indexOf(endMarker, start + startMarker.length);
  expect(end).toBeGreaterThan(start);
  return skill.slice(start, end);
}

// 節内で keyword を含む行を 1 行だけ取り出す（節のどこかに語があれば通る検査にしない）
function lineOf(section, keyword) {
  const lines = section.split('\n').filter((l) => l.includes(keyword));
  expect(lines).toHaveLength(1);
  return lines[0];
}

const filing = () => sectionOf('### 4.1 issue 起票', '### 4.2');
const stagnation = () => sectionOf('**起票済み issue の滞留点検**:', '\n- **');
const meta = () => sectionOf('- **メタ機構の健全性**', '**起票済み issue の滞留点検**:');

describe('SKILL.md の issue 起票の記述', () => {
  it('廃止したチケットの起票経路（create_ticket・.tickets・設定キー）を本文に残さない', () => {
    expect(skill).not.toContain('create_ticket');
    expect(skill).not.toContain('.tickets/');
    expect(skill).not.toContain('anytimeAgent.tickets');
  });

  it('起票先は origin のリポジトリで、gh repo view の成否と hasIssuesEnabled で判定する', () => {
    const line = lineOf(filing(), '**issue 運用の判定**');
    expect(line).toMatch(/`origin`/);
    expect(line).toMatch(/`gh repo view[^`]*hasIssuesEnabled[^`]*`/);
  });

  it('判定は §4.1 の 1 箇所に置き、§3 の滞留点検はそれを参照する', () => {
    expect(lineOf(stagnation(), '最初に')).toMatch(/§4\.1[^\n]*issue 運用の判定/);
  });

  it('未解決時は起票をスキップし、ほかのリポジトリへ起票せず not-used を記録する', () => {
    expect(filing()).toContain('issue を使わない運用');
    expect(lineOf(filing(), '起票をスキップ')).toMatch(/`-R`[^\n]*起票しない/);
    expect(lineOf(filing(), 'issueStatus: "not-used"` を書く')).toMatch(/`issueBlockedReason`[^\n]*書かない/);
    expect(lineOf(filing(), '起票経路の確保')).toMatch(/未起票の警告を出さず[^\n]*「次アクション候補」に挙げない/);
  });

  it('unfiled は起票を試みて失敗した場合に限る', () => {
    expect(lineOf(filing(), '- 不成立時')).toMatch(/`issueStatus: "unfiled"`[^\n]*起票を試みて失敗/);
  });

  it('起票した issue にラベル agent を付けず、ラベル retro で集計する', () => {
    expect(lineOf(filing(), 'ラベル `agent` は付けない')).toMatch(/人が採否を判断して[^\n]*ループの対象外/);
    expect(filing()).toMatch(/gh issue create[^\n`]*--body-file[^\n`]*--label retro/);
    expect(filing()).not.toMatch(/gh issue create[^\n`]*--label agent/);
    expect(lineOf(stagnation(), '解決できた場合')).toMatch(/gh issue list --label retro --state open/);
  });

  it('同じ件名の open の issue があれば起票しない', () => {
    expect(lineOf(filing(), '同じ件名')).toMatch(/あれば起票せず/);
  });

  it('公開リポジトリでは本文に絶対パス・会話内容・資格情報を書かない', () => {
    const line = lineOf(filing(), '`PUBLIC`');
    expect(line).toMatch(/絶対パス[^\n]*会話内容[^\n]*資格情報[^\n]*書かない/);
  });

  it('§3 の滞留点検は未解決時に対象外の 1 行だけを記載し、確認先を併記する', () => {
    const line = lineOf(stagnation(), '解決できない場合');
    expect(line).toContain('issue を使わない運用');
    expect(line).toMatch(/対象外（issue 未使用。確認先:/);
    expect(line).toMatch(/欠陥・警告・「次アクション候補」のいずれにも挙げない/);
  });

  it('not-used の提案を未起票として再掲せず、旧版の ticketStatus は読まない', () => {
    expect(meta()).toMatch(/`issueStatus: "not-used"`[^\n。]*再掲しない/);
    expect(meta()).toMatch(/`ticketStatus`[^\n。]*読まず/);
  });
});
