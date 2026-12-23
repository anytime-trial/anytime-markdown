#!/usr/bin/env node
// check-guideline-refs.mjs — ガイドライン（guideline/agent-dev-process）の参照と構成の lint。
// 冊を足す・統合するたびに、冊名と章番号で書いた参照が黙って古くなるのを検出する。
// (1) 『冊名』第N章 / 第N.M節 の冊名が『全体像』の冊の一覧にあり、番号がその冊の見出しにあるか
// (2) 冊名の無い 第N章 / 第N.M節 が、自分の冊の見出しにあるか
// (3) 相対リンクの先の .md があるか
// (4) 文書定義（document-definition/）に、同じ名前のレビュー観点（review-viewpoint/）があるか
// (5) 1 冊 400 行の上限（警告のみ）
// 『全体像』の一覧に載る冊は、dir の外にあっても (1)〜(3) を検査する。
//
// 使い方: node scripts/check-guideline-refs.mjs [--json] [dir]
//   dir 省略時は /Shared/anytime-markdown-docs/guideline/agent-dev-process。
//   ドキュメント正本はリポジトリ外にあり CI ランナーには無い。dir を省略して既定の場所が無ければ検査せず 0 で終わる
//   （検査できないのであって、誤りではない）。明示した dir が無ければ 1 で終わる。
// 終了コード: 誤りがあるときだけ 1。警告では落とさない。
// 限界: 冊名と番号が文をまたぐ参照（「『A』に従う。詳細は第3章」）は、自分の冊への参照とみなす。
//   他の冊を指すときは「『A』第3章」の形で書く。

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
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
// 冊名と番号、番号と番号の間がこの語だけなら、同じ冊への参照が続いているとみなす。
const CHAIN_GAP_RE = /^(?:[\s、・,〜～との]|および|及び|または|又は|や|から)*$/;
// 間に挟まってよい補足: 冊のパスを示す括弧つきのリンク、「原則5」「Step 6」「1.2」のような番号。
const CHAIN_NOISE_RE = /（\[[^\]]*\]\([^)]*\)）|原則\s*\d+(?:[〜～]\d+)?|Step\s*\d+|\d+(?:\.\d+)*/g;
const MD_LINK_RE = /\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/g;
const BOOK_NAME_RE = /『[^』\n]*』/g;
const INLINE_CODE_RE = /`[^`\n]*`/g;

/** 『』の外にあるインラインコードを空白に置き換える(純粋関数)。書式の例を参照として拾わないため。 */
function maskInlineCode(line) {
  let out = '';
  let last = 0;
  const blank = (s) => s.replace(INLINE_CODE_RE, (c) => ' '.repeat(c.length));
  for (const m of line.matchAll(BOOK_NAME_RE)) {
    out += blank(line.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + blank(line.slice(last));
}

/** コードブロックの外の行だけを、インラインコードを除いて、行番号つきで返す(純粋関数)。 */
function proseLines(text) {
  const out = [];
  let inFence = false;
  text.split('\n').forEach((line, i) => {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      return;
    }
    if (!inFence) out.push({ line: i + 1, text: maskInlineCode(line) });
  });
  return out;
}

/** 『全体像』の本文から、リンク付きの呼び名とファイルの対応を拾う(純粋関数)。 */
export function parseBookTable(overviewText) {
  const books = new Map();
  const seen = new Map();
  for (const m of overviewText.matchAll(BOOK_LINK_RE)) {
    const name = m[1] ?? m[3];
    const file = posix.normalize(m[2] ?? m[4]);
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
 * 番号 1 件が指す冊を決め、state を進める(state を書き換える)。
 * 冊名の直後に開いた括弧の中の番号は、括弧が閉じるまでその冊に結び付ける。
 */
function bookForNumber(isSame, gap, state) {
  if (isSame) {
    state.chain = state.last;
    return state.chain;
  }
  if (state.chain === null) return null;
  const rest = gap.replace(CHAIN_NOISE_RE, '');
  if (state.inParen && !rest.includes('）')) return state.chain;
  if (state.afterBook && rest.trimStart().startsWith('（') && !rest.includes('）')) {
    state.inParen = true;
    return state.chain;
  }
  state.inParen = false;
  if (!CHAIN_GAP_RE.test(rest)) state.chain = null;
  return state.chain;
}

/**
 * 本文から章・節への参照を拾う(純粋関数)。
 * book が null の参照は、自分の冊を指す。「同第N節」は、同じ段落で直前に出た冊を指す。
 */
export function extractRefs(text) {
  const refs = [];
  const state = { chain: null, last: null, inParen: false, afterBook: false };
  for (const { line, text: lineText } of proseLines(text)) {
    if (lineText.trim() === '') state.last = null; // 空行で段落が切れたら「同」の先を忘れる
    if (lineText.startsWith('#')) continue;
    state.chain = null;
    state.inParen = false;
    let prevEnd = 0;
    for (const m of lineText.matchAll(TOKEN_RE)) {
      const book = m[1] ?? m[2];
      if (book === undefined) {
        const gap = lineText.slice(prevEnd, m.index);
        refs.push({ line, book: bookForNumber(Boolean(m[3]), gap, state), num: m[4] });
      } else {
        state.chain = book;
        state.last = book;
        state.inParen = false;
      }
      state.afterBook = book !== undefined;
      prevEnd = m.index + m[0].length;
    }
  }
  return refs;
}

/**
 * 『文書定義: 仕様書』のような題での参照を、題の前方一致で解決する(純粋関数)。
 * 題が呼び名で終わるか、括弧の補足が続くものを優先する（「仕様書」で「仕様書の差分」を拾わない）。
 * 候補が 1 件に決まらなければ null を返す。
 */
export function resolveTitledBook(name, titled) {
  const hits = [...titled].filter(([title]) => title.startsWith(name));
  const exact = hits.filter(([title]) => /^$|^[\s（(]/.test(title.slice(name.length)));
  const pool = exact.length > 0 ? exact : hits;
  return pool.length === 1 ? pool[0][1] : null;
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

/** ディレクトリを読み、検査に使う対応（本文、見出し、冊名、題）をそろえる。 */
function loadDocs(dir) {
  const files = listMarkdown(dir);
  const texts = new Map(files.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
  const overview = files.find((f) => !f.includes('/') && /-overview\.[a-z]+\.md$/.test(f)) ?? null;
  const { books, conflicts } = overview ? parseBookTable(texts.get(overview)) : { books: new Map(), conflicts: [] };
  const titled = new Map();
  for (const [f, t] of texts) {
    const title = f.includes('/') ? titleOf(t) : null;
    if (title) titled.set(title, f);
  }
  // 一覧に載る冊は、フォルダの外（ツール別の当てはめなど）にあっても、見出しと本文を照合する。
  for (const f of books.values()) {
    if (!texts.has(f) && existsSync(join(dir, f))) texts.set(f, readFileSync(join(dir, f), 'utf8'));
  }
  const headings = new Map([...texts].map(([f, t]) => [f, extractHeadingNumbers(t)]));
  return { files, texts, headings, overview, books, conflicts, titled };
}

function checkSectionRefs(file, text, docs) {
  const errors = [];
  for (const ref of extractRefs(text)) {
    const target = ref.book === null ? file : (docs.books.get(ref.book) ?? resolveTitledBook(ref.book, docs.titled));
    const where = ref.book === null ? 'この冊' : `『${ref.book}』`;
    if (!target) {
      errors.push({ kind: 'unknown-book', file, line: ref.line, detail: `${where}は冊の一覧に無い` });
    } else if (!docs.headings.has(target)) {
      errors.push({ kind: 'broken-link', file, line: ref.line, detail: `${where}の先 ${target} が無い` });
    } else if (!docs.headings.get(target).has(ref.num)) {
      errors.push({ kind: 'missing-section', file, line: ref.line, detail: `${where}に第${ref.num}の見出しが無い` });
    }
  }
  return errors;
}

function linkExists(dir, file, href) {
  try {
    return existsSync(resolve(dir, dirname(file), decodeURI(href)));
  } catch {
    // decodeURI が解釈できないパス（"100%.md" 等）は、切れたリンクとして呼び出し側が報告する。
    return false;
  }
}

function checkLinks(dir, file, text) {
  const errors = [];
  for (const { line, text: lineText } of proseLines(text)) {
    for (const m of lineText.matchAll(MD_LINK_RE)) {
      if (/^[a-z]+:/.test(m[1])) continue;
      if (!linkExists(dir, file, m[1])) errors.push({ kind: 'broken-link', file, line, detail: `${m[1]} が無い` });
    }
  }
  return errors;
}

function checkPairs(files) {
  const viewpoints = new Set(
    files.filter((f) => f.startsWith(`${VIEWPOINT_DIR}/`)).map((f) => f.slice(VIEWPOINT_DIR.length + 1)),
  );
  return files
    .filter((f) => f.startsWith(`${DEFINITION_DIR}/`) && !viewpoints.has(f.slice(DEFINITION_DIR.length + 1)))
    .map((f) => ({ kind: 'unpaired-definition', file: f, line: 0, detail: `${VIEWPOINT_DIR}/ に同じ名前のレビュー観点が無い` }));
}

function checkLength(file, text, maxLines) {
  const lineCount = text.split('\n').length;
  if (file.includes('/') || lineCount <= maxLines) return [];
  return [{ kind: 'too-long', file, line: 0, detail: `${lineCount} 行（上限 ${maxLines} 行）` }];
}

/** ディレクトリを検査し、誤りと警告を返す。 */
export function lintGuidelineDir(dir, { maxLines = MAX_LINES } = {}) {
  const docs = loadDocs(dir);
  const errors = [];
  const warnings = [];
  if (!docs.overview) {
    errors.push({ kind: 'no-overview', file: '.', line: 0, detail: '『全体像』の冊（*-overview.*.md）が無い' });
  }
  for (const c of docs.conflicts) {
    errors.push({ kind: 'name-conflict', file: docs.overview, line: 0, detail: `『${c.name}』が ${c.files.join(' と ')} を指す` });
  }
  for (const [file, text] of docs.texts) {
    errors.push(...checkSectionRefs(file, text, docs), ...checkLinks(dir, file, text));
    warnings.push(...checkLength(file, text, maxLines));
  }
  errors.push(...checkPairs(docs.files));
  return { errors, warnings, fileCount: docs.files.length };
}

/** CLI の本体。終了コードを返す。 */
export function main(argv, log = console.log) {
  const json = argv.includes('--json');
  const explicitDir = argv.find((a) => !a.startsWith('--'));
  const dir = explicitDir ?? DEFAULT_DIR;
  if (!existsSync(dir)) {
    // 既定の場所が無いのは CI など検査できない環境。明示した場所が無いのは打ち間違いなので落とす。
    log(`[check-guideline-refs] ${explicitDir ? 'error' : 'skip'}: ${dir} が無い`);
    return explicitDir ? 1 : 0;
  }
  const result = lintGuidelineDir(dir);
  if (json) {
    log(JSON.stringify(result, null, 2));
  } else {
    for (const e of result.errors) log(`error ${e.kind} ${e.file}:${e.line} ${e.detail}`);
    for (const w of result.warnings) log(`warn  ${w.kind} ${w.file} ${w.detail}`);
    log(`[check-guideline-refs] files: ${result.fileCount}, errors: ${result.errors.length}, warnings: ${result.warnings.length}`);
  }
  return result.errors.length > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exit(main(process.argv.slice(2)));
}
