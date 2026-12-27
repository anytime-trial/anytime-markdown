import { FormattingBaseline } from '../formattingBaseline';

function opened(original: string, baseline: string): FormattingBaseline {
  const state = new FormattingBaseline();
  state.reset(1, original);
  state.setBaseline(baseline, 1);
  return state;
}

describe('FormattingBaseline', () => {
  const original = '* a\n\npara\n';
  const baseline = '- a\n\npara\n';

  it('オフなら、編集を続けても、触っていない箇所の元の表記を残す', () => {
    const state = opened(original, baseline);
    expect(state.resolveEdit('- a\n\npara1\n', 1, false)).toBe('* a\n\npara1\n');
    expect(state.resolveEdit('- a\n\npara12\n', 1, false)).toBe('* a\n\npara12\n');
  });

  it('オンなら、文書全体の整形を採る。途中でオフにしても、保存した整形を元へ戻さない', () => {
    const state = opened(original, baseline);
    expect(state.resolveEdit('- a\n\npara1\n', 1, true)).toBe('- a\n\npara1\n');
    expect(state.resolveEdit('- a\n\npara12\n', 1, false)).toBe('- a\n\npara12\n');
  });

  it('控えと版が違う編集は、そのまま返す', () => {
    const state = opened(original, baseline);
    expect(state.resolveEdit('- a\n\nx\n', 2, false)).toBe('- a\n\nx\n');
    state.reset(2, 'new\n');
    expect(state.resolveEdit('- a\n\nx\n', 2, false)).toBe('- a\n\nx\n');
  });

  it('古い版の書き出し結果を控えない', () => {
    const state = new FormattingBaseline();
    state.reset(2, original);
    state.setBaseline(baseline, 1);
    expect(state.resolveEdit('- a\n\nx\n', 2, false)).toBe('- a\n\nx\n');
  });

  it('ソースモードでの編集を保ったまま、読み直しによる整形を除く', () => {
    const state = opened(original, baseline);
    // ソースモードで段落を __b__ に変え、WYSIWYG へ戻ると **b** に整形される
    state.setBaseline('- a\n\n**b**\n', 1, '- a\n\n__b__\n');
    expect(state.resolveEdit('- a\n\n**b**\n\nnew\n', 1, false)).toBe('* a\n\n__b__\n\nnew\n');
  });

  it('編集前にエディタを作り直しても、控えは変わらない', () => {
    const state = opened(original, baseline);
    state.setBaseline(baseline, 1, original);
    expect(state.resolveEdit('- a\n\npara1\n', 1, false)).toBe('* a\n\npara1\n');
  });

  it('ソースモードの間に届いた外部変更でも、WYSIWYG へ戻った後に元の表記を残す', () => {
    const state = opened(original, original);
    state.setBaseline(baseline, 1, original);
    expect(state.resolveEdit('- a\n\npara1\n', 1, false)).toBe('* a\n\npara1\n');
  });

  it('セクションのロックを変えた時は、ハッシュと合うように整形後の本文を採る', () => {
    const state = opened(`---\ntitle: x\n---\n\n${original}`, `---\ntitle: x\n---\n\n${baseline}`);
    const locked = `---\ntitle: x\nlockedSections:\n  - path: "# A"\n    hash: h\n---\n\n${baseline}`;
    expect(state.resolveEdit(locked, 1, false)).toBe(locked);
    expect(state.resolveEdit(`${locked}\nend\n`, 1, false)).toBe(`${locked}\nend\n`);
  });

  it('ロック情報の途中に空行があっても、その後の変更を見落とさない', () => {
    const doc = (hash: string, body: string): string => `---\nlockedSections:\n  - path: "# A"\n\n    hash: ${hash}\ntitle: x\n---\n\n${body}`;
    const state = opened(doc('h1', original), doc('h1', baseline));
    expect(state.resolveEdit(doc('h2', baseline), 1, false)).toBe(doc('h2', baseline));
  });

  it('ソースモードで書き直した表記を、保存を挟んでも元へ戻さない', () => {
    const state = opened('* a\n\n* * *\n', '- a\n\n---\n');
    expect(state.resolveEdit('+ a\n\n---\n', 1, false, true)).toBe('+ a\n\n* * *\n');
    expect(state.resolveEdit('- a\n\n---\n', 1, false, true)).toBe('- a\n\n* * *\n');
  });

  it('ソースモードでコードブロックを打っている途中の保存が、ほかの箇所の整形を定着させない', () => {
    const state = opened('* a\n\npara\n\n* b\n', '- a\n\npara\n\n- b\n');
    const typing = '- a\n\n```\npara\n\n- b\n';
    expect(state.resolveEdit(typing, 1, false, true)).toBe(typing);
    expect(state.resolveEdit('- a\n\n```\npara\n```\n\n- b\n', 1, false, true)).toBe('* a\n\n```\npara\n```\n\n* b\n');
  });

  it('ロックを変えた後も、ソースモードで書いた表記を残す', () => {
    const locked = `---\nlockedSections:\n  - path: "# A"\n---\n\n`;
    const state = opened(original, baseline);
    expect(state.resolveEdit(`${locked}${baseline}`, 1, false)).toBe(`${locked}${baseline}`);
    state.setBaseline(`${locked}- a\n\n**b**\n`, 1, `${locked}* a\n\n__b__\n`);
    expect(state.resolveEdit(`${locked}- a\n\n**b**\n\nnew\n`, 1, false)).toBe(`${locked}* a\n\n__b__\n\nnew\n`);
  });

  it('ロックに触れないフロントマターの編集では、元の表記を残す', () => {
    const state = opened(`---\ntitle: x\n---\n\n${original}`, `---\ntitle: x\n---\n\n${baseline}`);
    expect(state.resolveEdit(`---\ntitle: y\n---\n\n${baseline}`, 1, false)).toBe(`---\ntitle: y\n---\n\n${original}`);
  });
});
