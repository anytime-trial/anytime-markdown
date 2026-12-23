#!/usr/bin/env node
// check-guideline-refs.mjs — ガイドライン（guideline/agent-dev-process）の参照と構成の lint。
// 冊を足す・統合するたびに、冊名と章番号で書いた参照が黙って古くなるのを検出する。
// (1) 『冊名』第N章 / 第N.M節 の冊名が『全体像』の冊の一覧にあり、番号がその冊の見出しにあるか
// (2) 冊名の無い 第N章 / 第N.M節 が、自分の冊の見出しにあるか
// (3) 相対リンクの先の .md があるか
// (4) 文書定義（document-definition/）に、同じ名前のレビュー観点（review-viewpoint/）があるか
// (5) 1 冊 400 行の上限（警告のみ）
//
// 使い方: node scripts/check-guideline-refs.mjs [--json] [dir]
//   dir 省略時は /Shared/anytime-markdown-docs/guideline/agent-dev-process。
//   ドキュメント正本はリポジトリ外にあり CI ランナーには無い。dir が無ければ検査せず 0 で終わる
//   （検査できないのであって、誤りではない）。
// 終了コード: 誤りがあるときだけ 1。警告では落とさない。

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_DIR = '/Shared/anytime-markdown-docs/guideline/agent-dev-process';
export const MAX_LINES = 400;
const DEFINITION_DIR = 'document-definition';
const VIEWPOINT_DIR = 'review-viewpoint';

// 冊名のリンクは、[『冊名』](file) と 『[冊名](file)』 の 2 通りで書かれる。
const BOOK_LINK_RE = /\[『([^』\n]+)』\]\(([^)\s#]+\.md)(?:#[^)]*)?\)|『\[([^\]\n]+)\]\(([^)\s#]+\.md)(?:#[^)]*)?\)』/g;
const HEADING_RE = /^#{2,6}\s+(\d+(?:\.\d+)*)[.\s]/;
const FENCE_RE = /^\s*(```|~~~)/;
// 冊名（リンク付きも可）か、章・節の番号のどちらかに一致する。
const TOKEN_RE = /『(?:\[([^\]\n]+)\]\([^)]*\)|([^』\n]+))』(?:\]\([^)]*\))?|(同書?)?第\s*(\d+(?:\.\d+)*)\s*(?:章|節)/g;
// 冊名と番号、番号と番号の間がこの文字だけなら、同じ冊への参照が続いているとみなす。
const CHAIN_GAP_RE = /^[\s、・,〜～と の]*$/;
// 間に挟まってよい補足: 冊のパスを示す括弧つきのリンク、「原則5」「Step 6」のような番号。
const CHAIN_NOISE_RE = /（\[[^\]]*\]\([^)]*\)）|原則\s*\d+(?:[〜～]\d+)?|Step\s*\d+/g;
const MD_LINK_RE = /\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/g;

/** コードブロックの外の行だけを、行番号つきで返す(純粋関数)。 */
function proseLines(text) {
  const out = [];
  let inFence = false;
  text.split('\n').forEach((line, i) => {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      return;
    }
    if (!inFence) out.push({ line: i + 1, text: line });
  });
  return out;
}

/** 『全体像』の本文から、リンク付きの呼び名とファイルの対応を拾う(純粋関数)。 */
export function parseBookTable(overviewText) {
  const books = new Map();
  const seen = new Map();
  for (const m of overviewText.matchAll(BOOK_LINK_RE)) {
    const name = m[1] ?? m[3];
    const file = m[2] ?? m[4];
    if (!seen.has(name)) seen.set(name, new Set());
    seen.get(name).add(file);
    if (!books.has(name)) books.set(name, file);
  }
  const conflicts = [...seen]
    .filter(([, files]) => files.size > 1)
    .map(([name, files]) => ({ name, files: [...files] }));
  return { books, conflicts };
}

/** 見出しの章・節の番号を集める(純粋関数)。 */
export function extractHeadingNumbers(text) {
  const nums = new Set();
  for (const { text: line } of proseLines(text)) {
    const m = HEADING_RE.exec(line);
    if (m) nums.add(m[1]);
  }
  return nums;
}

/**
 * 本文から章・節への参照を拾う(純粋関数)。
 * book が null の参照は、自分の冊を指す。「同第N節」は、同じ段落で直前に出た冊を指す。
 */
export function extractRefs(text) {
  const refs = [];
  let lastBook = null; // 「同」が指す先。空行で段落が切れたら忘れる
  for (const { line, text: lineText } of proseLines(text)) {
    if (lineText.trim() === '') lastBook = null;
    if (HEADING_RE.test(lineText) || lineText.startsWith('#')) continue;
    let chainBook = null; // 冊名から番号が切れずに続いている間だけ有効
    let prevEnd = 0;
    for (const m of lineText.matchAll(TOKEN_RE)) {
      const gap = lineText.slice(prevEnd, m.index);
      const book = m[1] ?? m[2];
      if (book !== undefined) {
        chainBook = book;
        lastBook = book;
      } else {
        if (m[3]) chainBook = lastBook;
        else if (!CHAIN_GAP_RE.test(gap.replace(CHAIN_NOISE_RE, ''))) chainBook = null;
        refs.push({ line, book: chainBook, num: m[4] });
      }
      prevEnd = m.index + m[0].length;
    }
  }
  return refs;
}

/** 『文書定義: 仕様書』のような題での参照を、題の前方一致で解決する(純粋関数)。 */
export function resolveTitledBook(name, titled) {
  const hits = [...titled].filter(([title]) => title.startsWith(name));
  if (hits.length === 0) return null;
  // 題が呼び名で終わるか、括弧の補足が続くものを優先する（「仕様書」で「仕様書の差分」を拾わない）。
  const exact = hits.filter(([title]) => /^$|^[\s（(]/.test(title.slice(name.length)));
  const pool = exact.length > 0 ? exact : hits;
  pool.sort((a, b) => a[0].length - b[0].length);
  return pool[0][1];
}

function listMarkdown(dir, base = dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listMarkdown(p, base));
    else if (e.name.endsWith('.md') && !/^index\.[a-z]+\.md$/.test(e.name)) out.push(relative(base, p));
  }
  return out.sort();
}

/** frontmatter の title から、ガイド名の接頭辞を除いた題を返す。 */
function titleOf(text) {
  const m = /^title:\s*"?(.+?)"?\s*$/m.exec(text.split('\n---')[0]);
  if (!m) return null;
  const i = m[1].search(/(文書定義|レビュー観点)/);
  return i >= 0 ? m[1].slice(i) : m[1];
}

/** ディレクトリを検査し、誤りと警告を返す。 */
export function lintGuidelineDir(dir, { maxLines = MAX_LINES } = {}) {
  const errors = [];
  const warnings = [];
  const files = listMarkdown(dir);
  const texts = new Map(files.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
  const headings = new Map([...texts].map(([f, t]) => [f, extractHeadingNumbers(t)]));

  const overview = files.find((f) => !f.includes('/') && /-overview\.[a-z]+\.md$/.test(f));
  const { books, conflicts } = overview ? parseBookTable(texts.get(overview)) : { books: new Map(), conflicts: [] };
  if (!overview) errors.push({ kind: 'no-overview', file: '.', line: 0, detail: '『全体像』の冊（*-overview.*.md）が無い' });
  for (const c of conflicts) {
    errors.push({ kind: 'name-conflict', file: overview, line: 0, detail: `『${c.name}』が ${c.files.join(' と ')} を指す` });
  }
  const titled = new Map();
  for (const [f, t] of texts) {
    const title = f.includes('/') ? titleOf(t) : null;
    if (title) titled.set(title, f);
  }

  for (const [f, text] of texts) {
    for (const ref of extractRefs(text)) {
      let target = f;
      if (ref.book !== null) {
        target = books.get(ref.book) ?? resolveTitledBook(ref.book, titled);
        if (!target) {
          errors.push({ kind: 'unknown-book', file: f, line: ref.line, detail: `『${ref.book}』は冊の一覧に無い` });
          continue;
        }
      }
      const nums = headings.get(target);
      if (!nums) {
        errors.push({ kind: 'broken-link', file: overview, line: 0, detail: `『${ref.book}』の先 ${target} が無い` });
      } else if (!nums.has(ref.num)) {
        const where = ref.book === null ? 'この冊' : `『${ref.book}』`;
        errors.push({ kind: 'missing-section', file: f, line: ref.line, detail: `${where}に第${ref.num}の見出しが無い` });
      }
    }
    for (const { line, text: lineText } of proseLines(text)) {
      for (const m of lineText.matchAll(MD_LINK_RE)) {
        if (/^[a-z]+:/.test(m[1])) continue;
        if (!existsSync(resolve(dir, dirname(f), decodeURI(m[1])))) {
          errors.push({ kind: 'broken-link', file: f, line, detail: `${m[1]} が無い` });
        }
      }
    }
    const lineCount = text.split('\n').length;
    if (!f.includes('/') && lineCount > maxLines) {
      warnings.push({ kind: 'too-long', file: f, line: 0, detail: `${lineCount} 行（上限 ${maxLines} 行）` });
    }
  }

  const viewpoints = new Set(files.filter((f) => f.startsWith(`${VIEWPOINT_DIR}/`)).map((f) => f.slice(VIEWPOINT_DIR.length + 1)));
  for (const f of files.filter((x) => x.startsWith(`${DEFINITION_DIR}/`))) {
    if (!viewpoints.has(f.slice(DEFINITION_DIR.length + 1))) {
      errors.push({ kind: 'unpaired-definition', file: f, line: 0, detail: `${VIEWPOINT_DIR}/ に同じ名前のレビュー観点が無い` });
    }
  }
  return { errors, warnings, fileCount: files.length };
}

function main(argv) {
  const json = argv.includes('--json');
  const dir = argv.find((a) => !a.startsWith('--')) ?? DEFAULT_DIR;
  if (!existsSync(dir)) {
    console.log(`[check-guideline-refs] skip: ${dir} が無い（検査できない）`);
    return 0;
  }
  const result = lintGuidelineDir(dir);
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const e of result.errors) console.log(`error ${e.kind} ${e.file}:${e.line} ${e.detail}`);
    for (const w of result.warnings) console.log(`warn  ${w.kind} ${w.file} ${w.detail}`);
    console.log(`[check-guideline-refs] files: ${result.fileCount}, errors: ${result.errors.length}, warnings: ${result.warnings.length}`);
  }
  return result.errors.length > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main(process.argv.slice(2)));
}
