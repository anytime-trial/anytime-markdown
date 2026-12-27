import { createFormattingPreserver, preserveFormatting } from '../preserveFormatting';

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

  describe('繰り返す行や記号だけの行があっても、内容を失わず、重ねず、入れ替えない', () => {
    it('同じ見出しが続く文書', () => {
      expect(preserveFormatting('# A #\n# A\n\n# A\n', '# A\n\n# A\n\n# A\n', '# X\n\n# A\n\n# A\n'))
        .toBe('# X\n\n# A\n\n# A\n');
    });

    it('リストと字下げコードの間を消しても、コードがリストの続きにならない', () => {
      expect(preserveFormatting('* a\n\nx\n\n    code\n', '- a\n\nx\n\n```\ncode\n```\n', '- a\n\n```\ncode\n```\n'))
        .toBe('- a\n\n```\ncode\n```\n');
    });

    it('リストにつながる記号だけの行と、独立した記号の行を取り違えない', () => {
      const original = '* w1\n...\n\n...\n\n```js\nb\n```\n';
      const baseline = '- w1 ...\n\n...\n\n```js\nb\n```\n';
      const merged = preserveFormatting(original, baseline, `${baseline}\nNEW\n`);
      expect(merged.match(/\.{3}/g)).toHaveLength(2);
    });

    it('コードブロックで囲んだ本文は、編集後の表記のまま保存する', () => {
      const edited = '```\n**first**\n\n- a\n\n**last**\n```\n';
      expect(preserveFormatting('__first__\n\n* a\n\n__last__\n', '**first**\n\n- a\n\n**last**\n', edited)).toBe(edited);
    });

    it.each([['<pre>', '</pre>'], ['<!--', '-->'], ['<PRE class="x">', '</PRE>']])('%s で囲んだ本文は、編集後の表記のまま保存する', (open, close) => {
      const edited = `${open}\n**first**\n\n- a\n\n**last**\n${close}\n`;
      expect(preserveFormatting('__first__\n\n* a\n\n__last__\n', '**first**\n\n- a\n\n**last**\n', edited)).toBe(edited);
    });

    it('リストに続く水平線の後にもう 1 本あっても、消さない', () => {
      const original = '- w1\n- a\nc\n---\n* * *\n\n---\n\na\n===\n\ntail\n';
      const baseline = '- w1\n- a c ---\n---\n\n---\n\n# a\n\ntail\n';
      const merged = preserveFormatting(original, baseline, baseline.replace('# a', '# a2'));
      expect(merged.match(/^(?:---|\* \* \*)$/gm)?.length).toBeGreaterThanOrEqual(2);
      expect(merged).toMatch(/(?:---|\* \* \*)\n\n(?:---|\* \* \*)\n\n# a2/);
    });

    it('書き出しが囲みを余分に出す文書でも、離れた箇所の編集で元の表記を残す', () => {
      const original = '__first__ paragraph\n\nsecond\n\n1. a\n   ```bash\n   x\n   ```\n2. b\n';
      const baseline = '**first** paragraph\n\nsecond\n\n1. a\n\n   ```bash\n   x\n   ```\n   ```\n2. b\n';
      expect(preserveFormatting(original, baseline, baseline)).toBe(original);
      expect(preserveFormatting(original, baseline, baseline.replace('first', 'first2'))).toBe(original.replace('__first__', '**first2**'));
    });

    it('編集で囲みを開き直した時は、その中へ定義を戻さない', () => {
      const original = '__first__ paragraph\n\n1. a\n   ```bash\n   x\n   ```\n2. b\n\n[r]: https://e.com\n';
      const baseline = '**first** paragraph\n\n1. a\n\n   ```bash\n   x\n   ```\n   ```\n2. b\n';
      const edited = '**first** paragraph\n\n~~~\nnew\n';
      expect(preserveFormatting(original, baseline, edited)).toBe(edited);
    });

    it('囲みより前の定義は、囲みの中を編集しても残す', () => {
      const original = '[r]: https://e.com\n\n[x][r] first paragraph\n\nsecond paragraph\n\n1. a\n   ```bash\n   x\n   ```\n2. b\n';
      const baseline = '[x](https://e.com) first paragraph\n\nsecond paragraph\n\n1. a\n\n   ```bash\n   x\n   ```\n   ```\n2. b\n';
      expect(preserveFormatting(original, baseline, baseline.replace('2. b', '2. b2'))).toContain('[r]: https://e.com\n');
    });

    it('同じ行で閉じる HTML コメントの後は、元の表記を残す', () => {
      expect(preserveFormatting('<!-- x -->\n\n* a\n\ntail\n', '<!-- x -->\n\n- a\n\ntail\n', '<!-- x -->\n\n- a\n\ntail2\n'))
        .toBe('<!-- x -->\n\n* a\n\ntail2\n');
    });

    it('フロントマターの中の囲みは、本文の囲みと対にしない', () => {
      const edited = '---\nx: 1\n```\n---\n\n# T\n```\n\n- a\n';
      expect(preserveFormatting('---\nx: 1\n---\n\n# T\n\n* a\n', '---\nx: 1\n---\n\n# T\n\n- a\n', edited)).toBe(edited);
    });

    it.each(['new\n', 'new\n\nnext\n', '---\nx: 1\n---\n\nnew\n'])('参照リンクの定義だけの文書へ %j を追記しても、定義と段落の区切りを残す', (edited) => {
      expect(preserveFormatting('[r]: https://e.com\n', '', edited)).toBe(`${edited}\n[r]: https://e.com\n`);
    });

    it.each(['\n', '  \n\n'])('空白だけの文書 %j への追記に、余分な空行を付けない', (original) => {
      expect(preserveFormatting(original, '', 'new\n')).toBe('new\n');
    });

    it.each(['', 'all new\n'])('全文を %j にしたら、画面に出ない定義を残さない', (edited) => {
      expect(preserveFormatting('[x][r]\n\nmiddle paragraph\n\n[r]: https://e.com\n', '[x](https://e.com)\n\nmiddle paragraph\n', edited))
        .toBe(edited);
    });

    it('字下げコードの直後の水平線を重ねない', () => {
      const baseline = '```\ncode\n```\n\n---\n';
      expect(preserveFormatting('    code\n---\n', baseline, `${baseline}\nNEW\n`)).toBe(`${baseline}\nNEW\n`);
    });

    it('リストの続きにある --- と記号だけの行を取り違えない', () => {
      const original = '* a\nb\n---\n\n...\n\ntail\n';
      const baseline = '- a b\n---\n\n...\n\ntail\n';
      expect(preserveFormatting(original, baseline, '- a b\n---\n\n...\n')).toBe('* a\nb\n---\n\n...\n');
    });

    it.each(['* a', '* a\n', '* a\n\n\n'])('末尾の改行が不ぞろいな文書 %j への追記は、空行 1 つを挟む', (original) => {
      expect(preserveFormatting(original, '- a\n', '- a\n\nnew\n')).toBe('* a\n\nnew\n');
    });

    it('見出しの直後に水平線が続く文書', () => {
      expect(preserveFormatting('c\n---\n\n* * *', '## c\n---\n', '## c2\n---\n')).toBe('## c2\n---\n');
    });

    it('閉じていないコードブロックの後へ足した段落は、コードの外に出る', () => {
      const baseline = 'intro\n\n```\\\ncode\n```\n';
      const edited = `${baseline}\nNEW\n`;
      expect(preserveFormatting('intro\n\n```\ncode\n', baseline, edited)).toBe(edited);
    });

    it.each([
      ['- a\n- b\n\n* c\n* d\n\n***\n', '- a\n- b\n\n\n- c\n- d\n\n---\n', 'a', 'a2'],
      ['- a\n\n* b\n\n***\n\ntail\n', '- a\n\n\n- b\n\n---\n\ntail\n', 'a', 'a2'],
      ['- a\n\n* b\n\n* * *\n\ntail\n\n__x__\n', '- a\n\n\n- b\n\n---\n\ntail\n\n**x**\n', 'tail', 'tail2'],
      ['> a\n\n> b\n> c\n\n***\n', '> a\n>\n> b c\n\n---\n', 'a', 'a2'],
      ['> w0\n\n> w1\n> w2\n\n***\n', '> w0\n>\n> w1 w2\n\n---\n', '---\n', '---\n\nNEW\n'],
    ])('水平線のある文書 %j', (original, baseline, from, to) => {
      const merged = preserveFormatting(original, baseline, baseline.replace(from, to));
      const words = (text: string): string[] => text.match(/[a-zA-Z0-9]+|^(?:-{3}|\*{3}|\* \* \*)$/gm)?.map((w) => (/\w/.test(w) ? w : 'hr')) ?? [];
      expect(words(merged)).toEqual(words(baseline.replace(from, to)));
    });
  });

  it('参照リンクの定義は、隣の段落を編集しても残す', () => {
    expect(preserveFormatting('[x][r]\n\nmiddle paragraph\n\ntail\n\n[r]: https://e.com\n', '[x](https://e.com)\n\nmiddle paragraph\n\ntail\n', '[x](https://e.com)\n\nmiddle paragraph\n\ntail2\n'))
      .toBe('[x][r]\n\nmiddle paragraph\n\ntail2\n\n[r]: https://e.com\n');
  });

  it('同じラベルの定義が編集で加わったら、触っていない参照のリンク先を変えない', () => {
    const baseline = '[x](https://old.com)\n\nmiddle paragraph\n\ntail\n';
    const edited = baseline.replace('middle paragraph', '[R]: https://new.com');
    expect(preserveFormatting('[x][r]\n\nmiddle paragraph\n\ntail\n\n[r]: https://old.com\n', baseline, edited)).toBe(edited);
  });

  it('整形の差分が多い大きな文書でも、編集ごとの計算は短く、触っていない行を残す', () => {
    const original = '* a\n\np\n\n'.repeat(5000);
    const baseline = '- a\n\np\n\n'.repeat(5000);
    const preserve = createFormattingPreserver(original, baseline);
    const started = performance.now();
    expect(preserve(`${baseline}end\n`)).toBe(`${original}end\n`);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('多数の段落を一括で置き換えても、合成は短く終わる', () => {
    const baseline = 'abc\n\n- x\n\n'.repeat(500);
    const preserve = createFormattingPreserver(baseline.replaceAll('- x', '* x'), baseline);
    const started = performance.now();
    expect(preserve(baseline.replaceAll('abc', 'abd'))).toBe(baseline.replaceAll('abc', 'abd').replaceAll('- x', '* x'));
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('長いリストの隣を編集しても、合成は短く終わる', () => {
    const list = '- item\n'.repeat(20000);
    const baseline = `paragraph one\n\nsecond paragraph\n${list}`;
    const preserve = createFormattingPreserver(baseline.replace('paragraph one', '__paragraph__ one'), baseline);
    const started = performance.now();
    preserve(baseline.replace('one', 'two'));
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('空白と | が長く続く行でも、すぐに終わる', () => {
    const line = `${' '.repeat(20000)}${'|'.repeat(20000)}x\n`;
    const started = performance.now();
    expect(preserveFormatting(line, line.trimStart(), line.trimStart())).toBe(line);
    expect(performance.now() - started).toBeLessThan(500);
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
