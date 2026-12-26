import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  extractHeadingNumbers,
  extractRefs,
  lintGuidelineDir,
  main,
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

test('「および」「や」「から」で続く番号も同じ冊として拾う', () => {
  const refs = extractRefs('『A』第1章および第3章。『A』第1章や第4章。『A』第1章から第5章');
  assert.deepEqual(refs.map((r) => r.book), ['A', 'A', 'A', 'A', 'A', 'A']);
});

test('冊名の直後の括弧の中の番号は、その冊として拾う', () => {
  const refs = extractRefs('『CI 監査』（仕様とテストの突合、第6章で扱う。第7章も）と、第2章');
  assert.deepEqual(refs.map((r) => [r.book, r.num]), [['CI 監査', '6'], ['CI 監査', '7'], [null, '2']]);
});

test('「第」の無い番号を挟んでも、同じ冊として拾う', () => {
  const refs = extractRefs('『セキュリティ』1.2、第4章');
  assert.deepEqual(refs, [{ line: 1, book: 'セキュリティ', num: '4' }]);
});

test('インラインコードの中の番号とリンクは拾わない', () => {
  const dir = fixture({
    'g-010-overview.ja.md': '# 全体像\n\n書き方は \`[題](path.md)\` とする。\`第9章\` と書かない。\n',
  });
  try {
    assert.deepEqual(lintGuidelineDir(dir).errors, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('『全体像』が無い、呼び名が衝突する、パスを解釈できないリンクを誤りとして返す', () => {
  const none = fixture({ 'g-110-core.ja.md': '# 基本原則\n' });
  const conflict = fixture({
    'g-010-overview.ja.md': '# 全体像\n\n[『基本原則』](a.ja.md) [『基本原則』](./b.ja.md) [x](100%.md)\n',
    'a.ja.md': '# a\n',
    'b.ja.md': '# b\n',
  });
  try {
    assert.deepEqual(lintGuidelineDir(none).errors.map((e) => e.kind), ['no-overview']);
    assert.deepEqual(lintGuidelineDir(conflict).errors.map((e) => e.kind).sort(), ['broken-link', 'name-conflict']);
  } finally {
    rmSync(none, { recursive: true, force: true });
    rmSync(conflict, { recursive: true, force: true });
  }
});

test('場所の指定が無い、または指定した場所が無ければ 1、誤りが無ければ 0 で終わる', () => {
  const dir = fixture({ 'g-010-overview.ja.md': '# 全体像\n' });
  const lines = [];
  try {
    // 既定の場所を持たない。指定が無いのに検査済みとして通さない。
    assert.equal(main([], (l) => lines.push(l)), 1);
    assert.equal(main(['--json'], (l) => lines.push(l)), 1);
    assert.equal(main([join(dir, 'missing')], (l) => lines.push(l)), 1);
    assert.equal(main([dir], (l) => lines.push(l)), 0);
    assert.equal(main(['--json', dir], (l) => lines.push(l)), 0);
    assert.equal(JSON.parse(lines.at(-1)).fileCount, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('一覧がフォルダの外の冊を指すとき、その冊の見出しと本文も照合する', () => {
  const root = fixture({
    'process/g-010-overview.ja.md': '# 全体像\n\n## 1. 一覧\n\n[『権限の実装』](../tool/permissions.ja.md)\n\n『権限の実装』第2章。『権限の実装』第9章。\n',
    'tool/permissions.ja.md': '# 権限の実装\n\n## 2. 固定する項目\n\n『全体像』は一覧に無い。第2章と第8章。\n',
    'tool/other.ja.md': '# 一覧に無い冊\n\n第7章\n',
  });
  try {
    const { errors } = lintGuidelineDir(join(root, 'process'));
    assert.deepEqual(errors.map((e) => [e.kind, e.file]), [
      ['missing-section', 'g-010-overview.ja.md'],
      ['missing-section', '../tool/permissions.ja.md'],
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('一覧が指すフォルダの外の冊が無ければ、例外にせず切れたリンクとして返す', () => {
  const dir = fixture({
    'g-010-overview.ja.md': '# 全体像\n\n[『無い冊』](../tool/none.ja.md)\n\n『無い冊』第1章\n',
  });
  try {
    assert.deepEqual(lintGuidelineDir(dir).errors.map((e) => e.kind), ['broken-link', 'broken-link']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
