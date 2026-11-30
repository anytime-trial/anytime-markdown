import { parseDeadCodeIgnore, matchIgnore } from '../parseDeadCodeIgnore';

describe('parseDeadCodeIgnore', () => {
  it('空行・コメントを除外', () => {
    const r = parseDeadCodeIgnore(`
# comment
**/*.ts

!**/foo.ts
`);
    expect(r.patterns).toEqual(['**/*.ts']);
    expect(r.negations).toEqual(['**/foo.ts']);
  });

  it('複数パターンを正しく分類', () => {
    const r = parseDeadCodeIgnore(`**/*.config.ts\n**/index.ts\n!**/special.ts`);
    expect(r.patterns).toEqual(['**/*.config.ts', '**/index.ts']);
    expect(r.negations).toEqual(['**/special.ts']);
  });
});

describe('matchIgnore', () => {
  it('パターンマッチで true', () => {
    const rules = parseDeadCodeIgnore('**/*.config.ts');
    const m = matchIgnore('packages/foo/jest.config.ts', rules);
    expect(m.matched).toBe(true);
    expect(m.pattern).toBe('**/*.config.ts');
  });

  it('否定パターンで除外を打ち消す', () => {
    const rules = parseDeadCodeIgnore(`**/*.config.ts\n!**/important.config.ts`);
    expect(matchIgnore('packages/foo/important.config.ts', rules).matched).toBe(false);
    expect(matchIgnore('packages/foo/other.config.ts', rules).matched).toBe(true);
  });

  // .deadcodeignore は利用者が編集するファイル。波括弧の展開を含むパターンで例外にならないこと
  // （minimatch 11 と brace-expansion 1.x の組み合わせで TypeError になった回帰の防止）。
  it('波括弧の展開を含むパターンで照合できる', () => {
    const rules = parseDeadCodeIgnore(`**/*.{test,spec}.ts\n!src/{keep,pin}/**`);
    expect(matchIgnore('packages/foo/a.test.ts', rules).matched).toBe(true);
    expect(matchIgnore('packages/foo/a.spec.ts', rules).matched).toBe(true);
    expect(matchIgnore('packages/foo/a.ts', rules).matched).toBe(false);
    expect(matchIgnore('src/keep/a.test.ts', rules).matched).toBe(false);
  });
});
