import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listDocuments, pairDocuments, resolveInside, selectGoldenFiles } from '../document';
import type { GoldenFile } from '../types';

describe('listDocuments', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'mdeval-list-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('lists files matching glob recursively', async () => {
    writeFileSync(join(tmp, '01-system.ja.md'), '# top\n');
    mkdirSync(join(tmp, '03.feature-detail'));
    writeFileSync(join(tmp, '03.feature-detail/feature-a.ja.md'), '# a\n');
    writeFileSync(join(tmp, 'README.md'), 'unrelated'); // not .ja.md

    const result = await listDocuments(tmp, '**/*.ja.md', []);
    expect(result.sort()).toEqual(['01-system.ja.md', '03.feature-detail/feature-a.ja.md']);
  });

  it('excludes files matching excludeGlobs', async () => {
    writeFileSync(join(tmp, '01-system.ja.md'), '# top\n');
    mkdirSync(join(tmp, '_eval'));
    writeFileSync(join(tmp, '_eval/20260517-eval.ja.md'), '# eval\n');

    const result = await listDocuments(tmp, '**/*.ja.md', ['_eval/**']);
    expect(result).toEqual(['01-system.ja.md']);
  });

  it('returns empty array for non-existent directory', async () => {
    const result = await listDocuments(join(tmp, 'does-not-exist'), '**/*.ja.md', []);
    expect(result).toEqual([]);
  });

  it('returns empty array when no files match', async () => {
    writeFileSync(join(tmp, 'README.txt'), 'unrelated');
    const result = await listDocuments(tmp, '**/*.ja.md', []);
    expect(result).toEqual([]);
  });
});

describe('pairDocuments', () => {
  const mkGolden = (paths: string[]): GoldenFile[] =>
    paths.map((p) => ({ relativePath: p, content: `# ${p}\n` }));

  it('pairs documents present in both', () => {
    const golden = mkGolden(['01.md', '02.md']);
    const candidate = ['01.md', '02.md'];
    const { matched, unmatchedReference, unmatchedCandidate } = pairDocuments(
      golden,
      candidate,
    );
    expect(matched.map((p) => p.relativePath).sort()).toEqual(['01.md', '02.md']);
    expect(unmatchedReference).toEqual([]);
    expect(unmatchedCandidate).toEqual([]);
  });

  it('puts golden-only files in unmatchedReference', () => {
    const golden = mkGolden(['01.md', '02.md']);
    const candidate = ['01.md'];
    const { matched, unmatchedReference, unmatchedCandidate } = pairDocuments(
      golden,
      candidate,
    );
    expect(matched.map((p) => p.relativePath)).toEqual(['01.md']);
    expect(unmatchedReference).toEqual(['02.md']);
    expect(unmatchedCandidate).toEqual([]);
  });

  it('puts candidate-only files in unmatchedCandidate', () => {
    const golden = mkGolden(['01.md']);
    const candidate = ['01.md', '02.md'];
    const { matched, unmatchedReference, unmatchedCandidate } = pairDocuments(
      golden,
      candidate,
    );
    expect(matched.map((p) => p.relativePath)).toEqual(['01.md']);
    expect(unmatchedReference).toEqual([]);
    expect(unmatchedCandidate).toEqual(['02.md']);
  });

  it('handles empty inputs', () => {
    const { matched, unmatchedReference, unmatchedCandidate } = pairDocuments([], []);
    expect(matched).toEqual([]);
    expect(unmatchedReference).toEqual([]);
    expect(unmatchedCandidate).toEqual([]);
  });

  it('returns golden content in matched pairs', () => {
    const golden: GoldenFile[] = [{ relativePath: '01.md', content: 'golden body' }];
    const candidate = ['01.md'];
    const { matched } = pairDocuments(golden, candidate);
    expect(matched[0].golden).toEqual({ relativePath: '01.md', content: 'golden body' });
    expect(matched[0].candidateRelativePath).toBe('01.md');
  });
});

describe('listDocuments: シンボリックリンク', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'mdeval-link-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('フォルダ外のファイルやフォルダへのリンクを列挙しない', async () => {
    const root = join(tmp, 'candidate');
    const outside = join(tmp, 'outside');
    mkdirSync(root);
    mkdirSync(outside);
    writeFileSync(join(root, 'real.ja.md'), 'real');
    writeFileSync(join(outside, 'secret.ja.md'), 'secret');
    symlinkSync(join(outside, 'secret.ja.md'), join(root, 'link.ja.md'));
    symlinkSync(outside, join(root, 'linked-dir'));

    expect(await listDocuments(root, '**/*.ja.md', [])).toEqual(['real.ja.md']);
  });
});

describe('selectGoldenFiles', () => {
  const g = (relativePath: string): GoldenFile => ({ relativePath, content: '' });

  it('documentGlob に合い、excludeGlobs に合わないものだけを残す', () => {
    const files = [g('a.ja.md'), g('sub/b.ja.md'), g('_eval/report.ja.md'), g('c.en.md'), g('.hidden/d.ja.md')];
    const selected = selectGoldenFiles(files, '**/*.ja.md', ['_eval/**']);
    expect(selected.map((f) => f.relativePath)).toEqual(['a.ja.md', 'sub/b.ja.md']);
  });

  it('除外が空なら、documentGlob だけで絞る', () => {
    const files = [g('a.ja.md'), g('_eval/report.ja.md')];
    expect(selectGoldenFiles(files, '**/*.ja.md', [])).toHaveLength(2);
  });
});

describe('resolveInside', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'mdeval-inside-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('フォルダ内の実ファイルは、実パスを返す', () => {
    const root = join(tmp, 'candidate');
    mkdirSync(root);
    writeFileSync(join(root, 'a.ja.md'), 'a');
    expect(resolveInside(root, 'a.ja.md')).toBe(join(realpathSync(root), 'a.ja.md'));
  });

  it('リンク先がフォルダの外なら undefined を返す', () => {
    const root = join(tmp, 'candidate');
    mkdirSync(root);
    writeFileSync(join(tmp, 'secret.md'), 'secret');
    symlinkSync(join(tmp, 'secret.md'), join(root, 'link.ja.md'));
    expect(resolveInside(root, 'link.ja.md')).toBeUndefined();
  });

  it('名前の先頭が同じ隣のフォルダを、内側と見なさない', () => {
    const root = join(tmp, 'candidate');
    mkdirSync(root);
    mkdirSync(join(tmp, 'candidate-other'));
    writeFileSync(join(tmp, 'candidate-other', 'x.md'), 'x');
    expect(resolveInside(root, '../candidate-other/x.md')).toBeUndefined();
  });

  it('存在しないファイルは例外を投げる', () => {
    const root = join(tmp, 'candidate');
    mkdirSync(root);
    expect(() => resolveInside(root, 'none.ja.md')).toThrow();
  });
});

describe('selectGoldenFiles: candidate の列挙と同じ結果になる', () => {
  let tmp: string;
  const paths = ['a.ja.md', '_eval/r.ja.md', 'sub/b.ja.md', 'sub/draft/d.ja.md', '.h/x.ja.md', '.h/y.ja.md'];

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'mdeval-same-'));
    for (const p of paths) {
      mkdirSync(join(tmp, p, '..'), { recursive: true });
      writeFileSync(join(tmp, p), p);
    }
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  const cases: [string, string, string[]][] = [
    ['既定の除外', '**/*.ja.md', ['_eval/**']],
    ['フォルダ名だけの除外', '**/*.ja.md', ['_eval']],
    ['末尾が / の除外', '**/*.ja.md', ['_eval/']],
    ['深いフォルダの除外', '**/*.ja.md', ['**/draft']],
    ['1 階層だけの除外', '**/*.ja.md', ['sub/*']],
    ['空の除外パターン', '**/*.ja.md', ['']],
    ['否定の除外パターン', '**/*.ja.md', ['!_eval/**']],
    ['ドットで始まるフォルダを明示した glob', '.h/*.ja.md', ['**/x.ja.md']],
    ['空の documentGlob', '', []],
    ['./ で始まる documentGlob', './sub/*.ja.md', []],
    ['.. を含む documentGlob', './sub/../sub/*.ja.md', []],
    ['固定のフォルダで始まる glob と、そのフォルダの除外', 'sub/*.ja.md', ['sub']],
    ['否定の documentGlob', '!**/b.ja.md', []],
  ];

  it.each(cases)('%s', async (_name, documentGlob, excludeGlobs) => {
    const listed = await listDocuments(tmp, documentGlob, excludeGlobs);
    const golden = paths.map((relativePath) => ({ relativePath, content: '' }));
    const selected = selectGoldenFiles(golden, documentGlob, excludeGlobs).map((f) => f.relativePath);
    expect(selected.toSorted()).toEqual(listed.toSorted());
  });
});

describe('listDocuments: rootDir の外を列挙しない', () => {
  let tmp: string;
  let root: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'mdeval-out-'));
    root = join(tmp, 'candidate');
    mkdirSync(join(tmp, 'out'));
    mkdirSync(root);
    writeFileSync(join(tmp, 'out', 'o.ja.md'), 'outside');
    writeFileSync(join(tmp, 'top.ja.md'), 'outside');
    writeFileSync(join(root, 'in.ja.md'), 'inside');
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it.each([
    ['../*.ja.md'],
    ['../out/*.ja.md'],
    ['sub/../../*.ja.md'],
    ['..{/out,/zz}/*.ja.md'],
    ['..{/,}out/*.ja.md'],
    ['..@(/out)/*.ja.md'],
    ['..\\/out/*.ja.md'],
    ['@(..)/out/*.ja.md'],
  ])('documentGlob が %s でも、外のファイルを返さない', async (documentGlob) => {
    expect(await listDocuments(root, documentGlob, ['../zz'])).toEqual([]);
  });

  it('documentGlob が絶対パスでも、外のファイルを返さない', async () => {
    expect(await listDocuments(root, join(tmp, 'out', '*.ja.md'), [])).toEqual([]);
  });

  it('絶対パスや .. を含む除外は、どの文書にも合わない', async () => {
    expect(await listDocuments(root, '**/*.ja.md', [join(root, '**'), '../candidate/**'])).toEqual(['in.ja.md']);
    const golden = [{ relativePath: 'in.ja.md', content: '' }];
    expect(selectGoldenFiles(golden, '**/*.ja.md', [join(root, '**'), '../candidate/**'])).toHaveLength(1);
  });
});

describe('listDocuments: 対応しないパターンの扱い', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'mdeval-pat-'));
    for (const p of ['a.ja.md', '_eval/r.ja.md', 'sub/b.ja.md', '.h/x.ja.md']) {
      mkdirSync(join(tmp, p, '..'), { recursive: true });
      writeFileSync(join(tmp, p), p);
    }
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  const list = async (documentGlob: string, excludeGlobs: string[]) =>
    (await listDocuments(tmp, documentGlob, excludeGlobs)).toSorted();

  it('否定の除外パターンは無視する（ほかの文書を除外しない）', async () => {
    expect(await list('**/*.ja.md', ['_eval/**', '!_eval/r.ja.md'])).toEqual(['a.ja.md', 'sub/b.ja.md']);
    expect(await list('**/*.ja.md', ['!_eval/**'])).toEqual(['_eval/r.ja.md', 'a.ja.md', 'sub/b.ja.md']);
  });

  it('否定の documentGlob は、どの文書にも合わない（隠しファイルにも合わない）', async () => {
    expect(await list('!**/b.ja.md', [])).toEqual([]);
  });

  it('.. を含む documentGlob は、正規化すると中を指す場合でも、どの文書にも合わない', async () => {
    expect(await list('sub/../*.ja.md', [])).toEqual([]);
  });

  it('.. を含む除外と絶対パスの除外は無視する', async () => {
    expect(await list('*.ja.md', ['sub/../a.ja.md', join(tmp, 'a.ja.md')])).toEqual(['a.ja.md']);
  });

  it('./ で始まるパターンは、付けない場合と同じに扱う', async () => {
    expect(await list('./sub/*.ja.md', ['./_eval/'])).toEqual(['sub/b.ja.md']);
  });

  it('ドットで始まる名前には、明示したときだけ合う', async () => {
    expect(await list('**/*.ja.md', ['_eval'])).toEqual(['a.ja.md', 'sub/b.ja.md']);
    expect(await list('.h/*.ja.md', [])).toEqual(['.h/x.ja.md']);
  });
});
