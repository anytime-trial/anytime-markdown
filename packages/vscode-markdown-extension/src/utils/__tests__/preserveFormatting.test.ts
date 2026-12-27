import { preserveFormatting } from '../preserveFormatting';

const doc = (...lines: string[]): string => `${lines.join('\n')}\n`;

describe('preserveFormatting', () => {
  it('編集が無ければ元の文書を返す', () => {
    expect(preserveFormatting('* a\n* b', '- a\n- b\n', '- a\n- b\n')).toBe('* a\n* b');
  });

  it('整形が無ければ編集後の本文を返す', () => {
    expect(preserveFormatting('a\n', 'a\n', 'ab\n')).toBe('ab\n');
  });

  it('編集した段落だけを変え、離れた箇所の表記を残す', () => {
    const original = doc('# T', '', 'para', '', '* a', '* b', '', 'end  ');
    const baseline = doc('# T', '', 'para', '', '- a', '- b', '', 'end');
    const edited = doc('# T', '', 'para!', '', '- a', '- b', '', 'end');
    expect(preserveFormatting(original, baseline, edited))
      .toBe(doc('# T', '', 'para!', '', '* a', '* b', '', 'end  '));
  });

  it('リストの 1 項目を編集したら、リスト全体を整形後の表記にそろえる（記号が混ざると別のリストになる）', () => {
    const original = doc('* a', '', '* b', '', '* c', '', '__x__');
    const baseline = doc('- a', '', '- b', '', '- c', '', '**x**');
    const edited = doc('- a', '', '- b2', '', '- c', '', '**x**');
    expect(preserveFormatting(original, baseline, edited))
      .toBe(doc('- a', '', '- b2', '', '- c', '', '__x__'));
  });

  it('リストの末尾に項目を足した時も、リスト全体をそろえる', () => {
    expect(preserveFormatting(doc('* a', '* b'), doc('- a', '- b'), doc('- a', '- b', '- c')))
      .toBe(doc('- a', '- b', '- c'));
  });

  it('コードブロックは開始と終了の記号を必ずそろえる', () => {
    const original = doc('~~~js', 'a', '', 'b', '~~~', '', '* x');
    const baseline = doc('```js', 'a', '', 'b', '```', '', '- x');
    const edited = doc('```js', 'a', '', 'b2', '```', '', '- x');
    expect(preserveFormatting(original, baseline, edited))
      .toBe(doc('```js', 'a', '', 'b2', '```', '', '* x'));
  });

  it('空行の無い見出しの前へ段落を足しても、段落がつながらない', () => {
    const original = doc('text', '# H');
    const baseline = doc('text', '', '# H');
    const edited = doc('text', '', 'new', '', '# H');
    expect(preserveFormatting(original, baseline, edited)).toBe(edited);
  });

  it('段落の挿入では、隣の段落の表記を変えない', () => {
    const original = doc('__a__', '', '__b__');
    const baseline = doc('**a**', '', '**b**');
    const edited = doc('**a**', '', 'new', '', '**b**');
    expect(preserveFormatting(original, baseline, edited)).toBe(doc('__a__', '', 'new', '', '__b__'));
  });

  it('段落の削除で、残りの段落の表記を変えない', () => {
    const original = doc('__a__', '', 'x', '', '__b__');
    const baseline = doc('**a**', '', 'x', '', '**b**');
    const edited = doc('**a**', '', '**b**');
    expect(preserveFormatting(original, baseline, edited)).toBe(doc('__a__', '', '__b__'));
  });

  it('空行を消して段落をつないだら、つないだ段落をまとめて編集後の表記にする', () => {
    const original = doc('__a__', '', '__b__', '', '__c__');
    const baseline = doc('**a**', '', '**b**', '', '**c**');
    const edited = doc('**a**', '**b**', '', '**c**');
    expect(preserveFormatting(original, baseline, edited)).toBe(doc('**a**', '**b**', '', '__c__'));
  });

  it('参照リンクの定義が失われる合成はせず、編集後の本文を返す', () => {
    const original = doc('[x][r]', '', 'tail', '[r]: https://e.com');
    const baseline = doc('[x](https://e.com)', '', 'tail');
    const edited = doc('[x](https://e.com)', '', 'tail2');
    const result = preserveFormatting(original, baseline, edited);
    // 定義を残すか、全体を編集後の本文にするかのどちらか。[x][r] だけが残ってはならない
    expect(result.includes('[x][r]')).toBe(result.includes('[r]: https://e.com'));
    expect(result).toContain('tail2');
  });

  describe('整形で隣り合う引用が 1 つにまとまる文書', () => {
    const original = doc('> [!NOTE]', '> a', '', '> [!IMPORTANT]', '> b', '', '## H', '', 'p');
    const baseline = doc('> \\[!NOTE\\] a', '>', '> \\[!IMPORTANT\\] b', '', '## H', '', 'p');

    it('引用を編集しても、元の引用が重ならない', () => {
      const edited = baseline.replace('] b', '] b2');
      expect(preserveFormatting(original, baseline, edited)).toBe(edited);
    });

    it('直後の見出しを編集しても、引用が失われない', () => {
      expect(preserveFormatting(original, baseline, baseline.replace('## H', '## H2')))
        .toBe(original.replace('## H', '## H2'));
    });

    it('直後へ段落を足しても、順序が入れ替わらない', () => {
      expect(preserveFormatting(original, baseline, baseline.replace('## H', 'new\n\n## H')))
        .toBe(original.replace('## H', 'new\n\n## H'));
    });
  });

  it('CRLF の文書も比べられ、LF で返す', () => {
    expect(preserveFormatting('* a\r\n\r\np\r\n', '- a\n\np\n', '- a\n\nq\n')).toBe('* a\n\nq\n');
  });

  it('末尾改行の無い文書で離れた箇所を編集しても、末尾を変えない', () => {
    expect(preserveFormatting('a\n\nb\n\nend', 'a\n\nb\n\nend\n', 'a2\n\nb\n\nend\n')).toBe('a2\n\nb\n\nend');
  });

  it('どの段落を編集しても、編集は必ず残り、触っていない段落は元のままになる', () => {
    const original = ['# T #', '__a__', '* l1\n* l2', '~~~\ncode\n\nmore\n~~~', '|a|b|\n|-|-|\n|1|2|', 'last  '];
    const baseline = ['# T', '**a**', '- l1\n- l2', '```\ncode\n\nmore\n```', '| a | b |\n| --- | --- |\n| 1 | 2 |', 'last'];
    for (let i = 0; i < baseline.length; i++) {
      const edited = baseline.map((block, j) => (j === i ? block.replace(/[a-zA-Z]\w*/, 'EDIT') : block));
      const expected = original.map((block, j) => (j === i ? edited[i] : block));
      expect(preserveFormatting(original.join('\n\n'), baseline.join('\n\n'), edited.join('\n\n')))
        .toBe(expected.join('\n\n'));
    }
  });
});
