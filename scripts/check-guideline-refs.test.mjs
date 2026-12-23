import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  extractHeadingNumbers,
  extractRefs,
  lintGuidelineDir,
  parseBookTable,
  resolveTitledBook,
} from './check-guideline-refs.mjs';

test('冊の一覧からリンク付きの呼び名を拾う', () => {
  const { books, conflicts } = parseBookTable(
    '| 1 | ・[『基本原則』](a-110-core.ja.md)<br>・[『HITL 型』](a-120-hitl.ja.md) |\n本文の『基本原則』はリンクでない',
  );
  assert.deepEqual([...books], [['基本原則', 'a-110-core.ja.md'], ['HITL 型', 'a-120-hitl.ja.md']]);
  assert.deepEqual(conflicts, []);
});

test('同じ呼び名が別のファイルを指すと衝突として返す', () => {
  const { conflicts } = parseBookTable('[『基本原則』](a.ja.md) [『基本原則』](b.ja.md)');
  assert.deepEqual(conflicts, [{ name: '基本原則', files: ['a.ja.md', 'b.ja.md'] }]);
});

test('見出しの章と節の番号を拾い、コードブロックの中は拾わない', () => {
  const text = ['## 1. 目的', '### 1.2 範囲', '#### 6.3.2 検証', '```', '## 9. 例', '```', '## 備考'].join('\n');
  assert.deepEqual([...extractHeadingNumbers(text)], ['1', '1.2', '6.3.2']);
});

test('冊名に続く章と節を、その冊への参照として拾う', () => {
  const refs = extractRefs('判定は『基本原則』第6.1節、必須の層は同第6.2節に従う。');
  assert.deepEqual(refs, [
    { line: 1, book: '基本原則', num: '6.1' },
    { line: 1, book: '基本原則', num: '6.2' },
  ]);
});

test('リンク付きの冊名と、読点で続く番号を同じ冊として拾う', () => {
  const refs = extractRefs('（[『CI 監査』](x.ja.md)第1章、第5章）');
  assert.deepEqual(refs.map((r) => [r.book, r.num]), [['CI 監査', '1'], ['CI 監査', '5']]);
});

test('冊名の中にリンクを書く形も拾う', () => {
  const refs = extractRefs('『[基本原則](x.ja.md)』第2章');
  assert.deepEqual(refs, [{ line: 1, book: '基本原則', num: '2' }]);
  const { books } = parseBookTable('『[基本原則](x.ja.md)』');
  assert.equal(books.get('基本原則'), 'x.ja.md');
});

test('括弧つきのリンクや原則の番号を挟んでも、同じ冊として拾う', () => {
  const refs = extractRefs('『文書定義: 仕様書』（[spec.ja.md](spec.ja.md)）第2.1節。『HOTL 型』第3章 原則5、第6.3節');
  assert.deepEqual(refs.map((r) => [r.book, r.num]), [['文書定義: 仕様書', '2.1'], ['HOTL 型', '3'], ['HOTL 型', '6.3']]);
});

test('「同」は前の行の冊を指し、空行で切れる', () => {
  const refs = extractRefs('- 『基本原則』第1章\n- 続き（同書第2章）\n\n（同第3章）');
  assert.deepEqual(refs.map((r) => [r.book, r.num]), [['基本原則', '1'], ['基本原則', '2'], [null, '3']]);
});

test('冊名の無い番号は、自分の冊への参照として拾う', () => {
  const refs = extractRefs('『基本原則』に従う。詳細は第3.1節に置く。');
  assert.deepEqual(refs, [{ line: 1, book: null, num: '3.1' }]);
});

test('コードブロックの中の番号は拾わない', () => {
  assert.deepEqual(extractRefs('```\n第9章\n```'), []);
});

test('文書定義は題の前方一致で解決する', () => {
  const titled = new Map([
    ['文書定義: 仕様書（REQ-*、SPEC-*）', 'document-definition/spec.ja.md'],
    ['文書定義: 仕様書の差分', 'document-definition/spec-diff.ja.md'],
  ]);
  assert.equal(resolveTitledBook('文書定義: 仕様書', titled), 'document-definition/spec.ja.md');
  assert.equal(resolveTitledBook('文書定義: 無い文書', titled), null);
});

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'guideline-refs-'));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

test('存在しない章、知らない冊名、切れたリンク、対の無い文書定義を誤りとして返す', () => {
  const dir = fixture({
    'g-010-overview.ja.md': '# 全体像\n\n## 1. 一覧\n\n[『基本原則』](g-110-core.ja.md)\n',
    'g-110-core.ja.md': [
      '# 基本原則',
      '',
      '## 1. 判断基準',
      '',
      '『全体像』は一覧に無い呼び名でも、番号が無ければ調べない。',
      '『基本原則』第2章は無い。第1章はある。『謎の冊』第1章は知らない。',
      '[切れたリンク](missing.ja.md)',
    ].join('\n'),
    'document-definition/spec.ja.md': '---\ntitle: "ガイド 文書定義: 仕様書"\n---\n\n# x\n',
    'review-viewpoint/common.ja.md': '# 共通\n',
  });
  try {
    const { errors } = lintGuidelineDir(dir);
    assert.deepEqual(
      errors.map((e) => e.kind).sort(),
      ['broken-link', 'missing-section', 'unknown-book', 'unpaired-definition'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('400 行を超える冊は警告にとどめる', () => {
  const dir = fixture({
    'g-010-overview.ja.md': '# 全体像\n',
    'g-110-core.ja.md': `# 基本原則\n${'本文\n'.repeat(401)}`,
  });
  try {
    const { errors, warnings } = lintGuidelineDir(dir);
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings.map((w) => w.kind), ['too-long']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
