import { parseMatter } from '../parseMatter';

const flag = globalThis as { __parseMatterExecuted?: boolean };

describe('parseMatter', () => {
  beforeEach(() => {
    delete flag.__parseMatterExecuted;
  });

  it.each(['js', 'javascript', 'JS', ' js '])('---%s の frontmatter を実行せず例外にする', (language) => {
    const content = `---${language}\n{ title: (globalThis.__parseMatterExecuted = true, "x") }\n---\n本文\n`;
    expect(() => parseMatter(content)).toThrow('JavaScript frontmatter is not allowed');
    expect(flag.__parseMatterExecuted).toBeUndefined();
  });

  it('YAML と JSON の frontmatter は従来どおり読む', () => {
    expect(parseMatter('---\ntitle: A\n---\n本文\n')).toMatchObject({ data: { title: 'A' }, content: '本文\n' });
    expect(parseMatter('---json\n{"title":"B"}\n---\n本文\n').data).toEqual({ title: 'B' });
    expect(parseMatter('本文だけ\n')).toMatchObject({ data: {}, content: '本文だけ\n' });
  });

  it('壊れた YAML は何度読んでも例外にする（gray-matter のキャッシュを使わない）', () => {
    const broken = '---\na: [\n---\n本文\n';
    expect(() => parseMatter(broken)).toThrow();
    expect(() => parseMatter(broken)).toThrow();
  });
});
