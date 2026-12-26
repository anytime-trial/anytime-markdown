import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as documentModule from '../document';
import { evaluateReverseSpec } from '../orchestrator';

describe('evaluateReverseSpec', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'mdeval-orch-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns empty result for empty inputs', async () => {
    const r = await evaluateReverseSpec({ goldenFiles: [], candidateDir: tmp });
    expect(r.pairs).toEqual([]);
    expect(r.unmatched).toEqual({ reference: [], candidate: [] });
    expect(r.meta.golden_count).toBe(0);
    expect(r.meta.candidate_count).toBe(0);
    expect(r.meta.document_glob).toBe('**/*.ja.md');
    expect(r.meta.exclude_globs).toEqual(['_eval/**']);
    expect(r.meta.max_excerpt_chars).toBe(15000);
  });

  it('pairs golden and candidate documents with heuristic scoring', async () => {
    const content = '# 概要\n\nCaravanPanel handles things';
    writeFileSync(join(tmp, '01-system.ja.md'), content);

    const r = await evaluateReverseSpec({
      goldenFiles: [{ relativePath: '01-system.ja.md', content }],
      candidateDir: tmp,
    });

    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0].file).toBe('01-system.ja.md');
    expect(r.pairs[0].heuristic.intent).toBeCloseTo(1.0);
    expect(r.pairs[0].heuristic.design).toBeCloseTo(1.0);
    expect(r.pairs[0].heuristic.completeness).toBeCloseTo(1.0);
    expect(r.pairs[0].golden_excerpt).toBe(content);
    expect(r.pairs[0].candidate_excerpt).toBe(content);
    expect(r.pairs[0].truncated).toEqual({ golden: false, candidate: false });
  });

  it('lists reference-only files as unmatched.reference', async () => {
    // candidateDir is empty, but golden has one file
    const r = await evaluateReverseSpec({
      goldenFiles: [{ relativePath: '01-system.ja.md', content: '# a' }],
      candidateDir: tmp,
    });
    expect(r.pairs).toEqual([]);
    expect(r.unmatched.reference).toEqual(['01-system.ja.md']);
    expect(r.unmatched.candidate).toEqual([]);
  });

  it('lists candidate-only files as unmatched.candidate', async () => {
    writeFileSync(join(tmp, 'extra.ja.md'), '# extra');
    const r = await evaluateReverseSpec({
      goldenFiles: [],
      candidateDir: tmp,
    });
    expect(r.pairs).toEqual([]);
    expect(r.unmatched.candidate).toEqual(['extra.ja.md']);
    expect(r.unmatched.reference).toEqual([]);
  });

  it('truncates excerpts longer than maxExcerptChars', async () => {
    const long = 'x'.repeat(500);
    writeFileSync(join(tmp, '01.ja.md'), long);
    const r = await evaluateReverseSpec({
      goldenFiles: [{ relativePath: '01.ja.md', content: long }],
      candidateDir: tmp,
      maxExcerptChars: 100,
    });
    expect(r.pairs[0].truncated).toEqual({ golden: true, candidate: true });
    expect(r.pairs[0].golden_excerpt).toContain('[truncated]');
    expect(r.pairs[0].candidate_excerpt).toContain('[truncated]');
  });

  it('handles subdirectories (03.feature-detail/) recursively', async () => {
    mkdirSync(join(tmp, '03.feature-detail'));
    writeFileSync(join(tmp, '01-system.ja.md'), '# top');
    writeFileSync(join(tmp, '03.feature-detail/feature-a.ja.md'), '# nested');

    const r = await evaluateReverseSpec({
      goldenFiles: [
        { relativePath: '01-system.ja.md', content: '# top' },
        { relativePath: '03.feature-detail/feature-a.ja.md', content: '# nested' },
      ],
      candidateDir: tmp,
    });

    expect(r.pairs.map((p) => p.file).sort()).toEqual([
      '01-system.ja.md',
      '03.feature-detail/feature-a.ja.md',
    ]);
    expect(r.unmatched.reference).toEqual([]);
    expect(r.unmatched.candidate).toEqual([]);
    expect(r.meta.golden_count).toBe(2);
    expect(r.meta.candidate_count).toBe(2);
  });

  it('excludes files matching excludeGlobs from candidate', async () => {
    mkdirSync(join(tmp, '_eval'));
    writeFileSync(join(tmp, '01.ja.md'), '# top');
    writeFileSync(join(tmp, '_eval/20260517-eval.ja.md'), '# eval report');

    const r = await evaluateReverseSpec({
      goldenFiles: [{ relativePath: '01.ja.md', content: '# top' }],
      candidateDir: tmp,
      // default excludeGlobs = ['_eval/**']
    });
    expect(r.pairs.map((p) => p.file)).toEqual(['01.ja.md']);
    expect(r.unmatched.candidate).toEqual([]); // _eval/ was excluded
  });

  it('uses custom documentGlob and excludeGlobs', async () => {
    writeFileSync(join(tmp, 'README.md'), '# top');
    writeFileSync(join(tmp, 'skip.md'), '# skip');

    const r = await evaluateReverseSpec({
      goldenFiles: [{ relativePath: 'README.md', content: '# top' }],
      candidateDir: tmp,
      documentGlob: '*.md',
      excludeGlobs: ['skip.md'],
    });
    expect(r.pairs.map((p) => p.file)).toEqual(['README.md']);
    expect(r.meta.document_glob).toBe('*.md');
    expect(r.meta.exclude_globs).toEqual(['skip.md']);
  });

  it('両側にある除外対象を、unmatched にも件数にも含めない', async () => {
    mkdirSync(join(tmp, '_eval'));
    writeFileSync(join(tmp, '_eval', 'report.ja.md'), 'report');
    writeFileSync(join(tmp, 'a.ja.md'), '# a');

    const r = await evaluateReverseSpec({
      goldenFiles: [
        { relativePath: 'a.ja.md', content: '# a' },
        { relativePath: '_eval/report.ja.md', content: 'report' },
        { relativePath: 'notes.txt', content: 'x' },
      ],
      candidateDir: tmp,
    });

    expect(r.pairs.map((p) => p.file)).toEqual(['a.ja.md']);
    expect(r.unmatched).toEqual({ reference: [], candidate: [] });
    expect(r.meta.golden_count).toBe(1);
  });

  it('フォルダ外へのリンクは読まず、golden だけにある文書として返す', async () => {
    const candidateDir = join(tmp, 'candidate');
    mkdirSync(candidateDir);
    writeFileSync(join(tmp, 'secret.txt'), 'TOP-SECRET');
    symlinkSync(join(tmp, 'secret.txt'), join(candidateDir, 'a.ja.md'));

    const r = await evaluateReverseSpec({
      goldenFiles: [{ relativePath: 'a.ja.md', content: '# a' }],
      candidateDir,
    });

    expect(JSON.stringify(r)).not.toContain('TOP-SECRET');
    expect(r.pairs).toEqual([]);
    expect(r.unmatched.reference).toEqual(['a.ja.md']);
  });

  it('読めなかった candidate を unreadable に理由つきで返す', async () => {
    // 列挙の後にファイルが消えた状態を、実在しない b.ja.md を列挙させて作る。
    const listed = jest.spyOn(documentModule, 'listDocuments').mockResolvedValue(['a.ja.md', 'b.ja.md']);
    writeFileSync(join(tmp, 'a.ja.md'), '# a');
    try {
      const r = await evaluateReverseSpec({
        goldenFiles: [
          { relativePath: 'a.ja.md', content: '# a' },
          { relativePath: 'b.ja.md', content: '# b' },
        ],
        candidateDir: tmp,
      });

      expect(r.pairs.map((p) => p.file)).toEqual(['a.ja.md']);
      expect(r.unreadable).toHaveLength(1);
      expect(r.unreadable[0].file).toBe('b.ja.md');
      expect(r.unreadable[0].reason).toMatch(/ENOENT/);
    } finally {
      listed.mockRestore();
    }
  });

  it('読めない文書が無ければ unreadable は空', async () => {
    const r = await evaluateReverseSpec({ goldenFiles: [], candidateDir: tmp });
    expect(r.unreadable).toEqual([]);
  });

  it('列挙された文書の実パスがフォルダの外なら、読まずに unreadable へ返す', async () => {
    const candidateDir = join(tmp, 'candidate');
    mkdirSync(candidateDir);
    writeFileSync(join(tmp, 'secret.txt'), 'TOP-SECRET');
    symlinkSync(join(tmp, 'secret.txt'), join(candidateDir, 'a.ja.md'));
    // リンクを辿る列挙に戻った場合や、列挙の後にリンクへ差し替えられた場合を、列挙の結果を固定して作る。
    const listed = jest.spyOn(documentModule, 'listDocuments').mockResolvedValue(['a.ja.md']);
    try {
      const r = await evaluateReverseSpec({
        goldenFiles: [{ relativePath: 'a.ja.md', content: '# a' }],
        candidateDir,
      });

      expect(JSON.stringify(r)).not.toContain('TOP-SECRET');
      expect(r.pairs).toEqual([]);
      expect(r.unreadable).toEqual([{ file: 'a.ja.md', reason: 'resolves outside candidateDir' }]);
    } finally {
      listed.mockRestore();
    }
  });

  it('unreadable の理由に、フォルダの絶対パスを含めない', async () => {
    const listed = jest.spyOn(documentModule, 'listDocuments').mockResolvedValue(['b.ja.md']);
    try {
      const r = await evaluateReverseSpec({
        goldenFiles: [{ relativePath: 'b.ja.md', content: '# b' }],
        candidateDir: tmp,
      });
      expect(r.unreadable).toEqual([{ file: 'b.ja.md', reason: 'ENOENT' }]);
    } finally {
      listed.mockRestore();
    }
  });

  it('candidateDir の外を指す documentGlob では、外のファイル名も本文も返さない', async () => {
    const candidateDir = join(tmp, 'candidate');
    mkdirSync(candidateDir);
    writeFileSync(join(tmp, 'secret.ja.md'), 'TOP-SECRET');

    const r = await evaluateReverseSpec({
      goldenFiles: [{ relativePath: '../secret.ja.md', content: '# s' }],
      candidateDir,
      documentGlob: '../*.ja.md',
    });

    expect(JSON.stringify(r)).not.toContain('TOP-SECRET');
    expect(r.pairs).toEqual([]);
    expect(r.unmatched).toEqual({ reference: [], candidate: [] });
    expect(r.meta.candidate_count).toBe(0);
    expect(r.meta.golden_count).toBe(0);
  });

  const itOnPosix = process.platform === 'win32' ? it.skip : it;

  itOnPosix('確かめた後でファイルがリンクへ差し替えられても、リンク先を読まない', async () => {
    const candidateDir = join(tmp, 'candidate');
    mkdirSync(candidateDir);
    writeFileSync(join(tmp, 'secret.txt'), 'TOP-SECRET');
    const link = join(candidateDir, 'a.ja.md');
    symlinkSync(join(tmp, 'secret.txt'), link);
    const listed = jest.spyOn(documentModule, 'listDocuments').mockResolvedValue(['a.ja.md']);
    // 確かめた時点では通常のファイルだった、という状態を作る。
    const resolved = jest.spyOn(documentModule, 'resolveInside').mockReturnValue(link);
    try {
      const r = await evaluateReverseSpec({
        goldenFiles: [{ relativePath: 'a.ja.md', content: '# a' }],
        candidateDir,
      });

      expect(JSON.stringify(r)).not.toContain('TOP-SECRET');
      expect(r.unreadable).toEqual([{ file: 'a.ja.md', reason: 'ELOOP' }]);
    } finally {
      listed.mockRestore();
      resolved.mockRestore();
    }
  });
});
