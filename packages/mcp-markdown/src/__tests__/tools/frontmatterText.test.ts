import { applyFrontmatterEdits } from '../../tools/frontmatterText';

describe('applyFrontmatterEdits', () => {
  it('changes only the selected value and preserves dates, comments, blanks, quotes, flow arrays and key order', () => {
    const content = '---\ndate: 2026-01-01\n# comment\n\ntitle: "Sample"\ntags: [one, two]\nstatus: draft\n---\n\nBody\n';
    expect(applyFrontmatterEdits(content, { set: { status: 'published' }, removeKeys: [] }))
      .toBe(content.replace('status: draft', 'status: published'));
  });

  it.each(['items:\n  - one\n  - two', 'items:\n  nested:\n    value: one'])('replaces and removes an entire block: %s', (block) => {
    const content = `---\n${block}\nkeep: yes\n---\nBody`;
    expect(applyFrontmatterEdits(content, { set: { items: 'done' }, removeKeys: [] }))
      .toBe('---\nitems: done\nkeep: yes\n---\nBody');
    expect(applyFrontmatterEdits(content, { set: {}, removeKeys: ['items'] }))
      .toBe('---\nkeep: yes\n---\nBody');
  });

  it('preserves trailing comments and blank lines when replacing or removing a key', () => {
    const content = '---\nstatus: draft\n\n# next key\n\nkeep: 1\n# end\n\n---\nBody\n';
    expect(applyFrontmatterEdits(content, { set: { status: 'done' }, removeKeys: ['keep'] }))
      .toBe('---\nstatus: done\n\n# next key\n\n# end\n\n---\nBody\n');
  });

  it('appends new keys immediately before the closing delimiter and gives removal precedence', () => {
    expect(applyFrontmatterEdits('---\nkeep: 1\n# end\n\n---\nBody', {
      set: { added: ['x', 'y'], omitted: true }, removeKeys: ['omitted'],
    })).toBe("---\nkeep: 1\n# end\n\nadded:\n  - x\n  - 'y'\n---\nBody");
  });

  it('preserves CRLF for existing and added lines and leaves the body unchanged', () => {
    expect(applyFrontmatterEdits('---\r\nstatus: draft\r\n# end\r\n---\r\nBody\n', {
      set: { status: 'done', added: 1 }, removeKeys: [],
    })).toBe('---\r\nstatus: done\r\n# end\r\nadded: 1\r\n---\r\nBody\n');
  });

  it('recognizes single and double quoted keys', () => {
    expect(applyFrontmatterEdits('---\n"status": draft\n\'title\': old\n---\n', {
      set: { status: 'done' }, removeKeys: ['title'],
    })).toBe('---\nstatus: done\n---\n');
  });

  it.each(['Body\n', '---\nstatus: draft\n'])('returns null without complete frontmatter: %s', (content) => {
    expect(applyFrontmatterEdits(content, { set: { status: 'done' }, removeKeys: [] })).toBeNull();
  });

  it.each(['status: one\nstatus: two', 'status: one\n"status": two', '"a:b": value'])('returns null for ambiguous keys: %s', (yaml) => {
    expect(applyFrontmatterEdits(`---\n${yaml}\n---\n`, { set: { status: 'done' }, removeKeys: [] })).toBeNull();
  });

  // レビュー指摘: 行範囲の境界（ブロックスカラー・複数行フロー）を固定する
  it.each(['|', '>', '|+'])('keeps a %s block scalar intact while editing the next key', (indicator) => {
    const content = `---\nnote: ${indicator}\n  line one\n  line two\nstatus: draft\n---\nBody\n`;
    expect(applyFrontmatterEdits(content, { set: { status: 'done' }, removeKeys: [] }))
      .toBe(`---\nnote: ${indicator}\n  line one\n  line two\nstatus: done\n---\nBody\n`);
  });

  it('replaces a block scalar value as a whole', () => {
    const content = '---\nnote: |\n  old\n  text\nstatus: draft\n---\n';
    expect(applyFrontmatterEdits(content, { set: { note: 'new' }, removeKeys: [] }))
      .toBe('---\nnote: new\nstatus: draft\n---\n');
  });

  it('keeps an indented multi-line flow sequence intact while editing another key', () => {
    const content = '---\ntags: [a,\n  b]\nstatus: draft\n---\n';
    expect(applyFrontmatterEdits(content, { set: { status: 'done' }, removeKeys: [] }))
      .toBe('---\ntags: [a,\n  b]\nstatus: done\n---\n');
  });
});
