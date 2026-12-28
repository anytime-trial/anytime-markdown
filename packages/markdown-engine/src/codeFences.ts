import { normalizeLineEndings } from "./lineEndings";

interface FenceOpener {
  readonly char: "`" | "~";
  readonly length: number;
  /** 開始フェンスの字下げ（空白の数）。省略時は 0 */
  readonly indent?: number;
}

const FENCE_OPENER_RE = /^( {0,3})(`{3,}|~{3,})([^\n]*)$/;
const MAX_CLOSER_INDENT = 3;

/**
 * 行がコードフェンスの始まりなら、その文字種・長さ・字下げを返す。
 * 字下げは CommonMark と同じく空白 3 つまで。行頭だけに限ると、字下げした開始フェンスの
 * 閉じ行を新しい開始と読み違え、後ろの HTML をコードとして素通しする。
 */
function parseFenceOpener(line: string): FenceOpener | null {
  const m = FENCE_OPENER_RE.exec(line);
  if (!m) return null;
  const char = m[2].startsWith("`") ? "`" : "~";
  // バッククォートのフェンスは、情報文字列にバッククォートを含められない（CommonMark）
  if (char === "`" && m[3].includes("`")) return null;
  return { char, length: m[2].length, indent: m[1].length };
}

/** 行の字下げの幅。空行は判定の対象にしないため無限大を返す */
function indentWidth(line: string): number {
  let width = 0;
  for (const c of line) {
    if (c === " ") width++;
    else if (c === "\t") width += 4;
    else return width;
  }
  return Number.POSITIVE_INFINITY;
}

/** 行が opener を閉じるフェンスか（同じ文字で同じ長さ以上、字下げは空白 3 つまで） */
function isFenceCloser(line: string, opener: FenceOpener): boolean {
  let i = 0;
  while (i < MAX_CLOSER_INDENT && line[i] === " ") i++;
  let run = 0;
  while (line[i + run] === opener.char) run++;
  if (run < opener.length) return false;
  for (let k = i + run; k < line.length; k++) {
    if (line[k] !== " " && line[k] !== "\t") return false;
  }
  return true;
}

function lineEndFrom(md: string, from: number): number {
  const nl = md.indexOf("\n", from);
  return nl === -1 ? md.length : nl;
}

/** opener の次の行から探し、コードの終わり（閉じフェンスの行末。無ければ文書の終わり）を返す */
function findCodeEnd(md: string, openerLineEnd: number, opener: FenceOpener): number {
  let pos = openerLineEnd + 1;
  while (pos < md.length) {
    const eol = lineEndFrom(md, pos);
    if (isFenceCloser(md.slice(pos, eol), opener)) return eol;
    pos = eol + 1;
  }
  return md.length;
}

/** 字下げが深すぎて閉じフェンスにならないが、リスト項目の中では閉じフェンスになり得る行か */
function isDeepCloser(line: string, opener: FenceOpener, openerIndent: number): boolean {
  const indent = indentWidth(line);
  if (indent <= MAX_CLOSER_INDENT || indent > openerIndent + MAX_CLOSER_INDENT) return false;
  return isFenceCloser(line.trimStart(), opener);
}

interface FenceScan {
  /** コードの最後の行（閉じフェンス。閉じていなければ文書の最後の行） */
  readonly end: number;
  readonly closed: boolean;
  /** リスト項目の中か外かで、Markdown のパーサがコードを終える行が変わるか */
  readonly ambiguous: boolean;
}

/**
 * lines[start] の開始フェンスから、閉じフェンスまでを調べる。
 * 読み方が分かれるのは、コードの範囲に開始より字下げの浅い行か、字下げの深い閉じフェンスがあるとき。
 * splitByCodeBlocks の findCodeEnd と走査を分けているのは、こちらが行の配列を書き換えながら進むため。
 */
function scanFence(lines: readonly string[], start: number, opener: FenceOpener): FenceScan {
  const openerIndent = opener.indent ?? 0;
  let ambiguous = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (indentWidth(line) < openerIndent || isDeepCloser(line, opener, openerIndent)) ambiguous = true;
    if (isFenceCloser(line, opener)) return { end: i, closed: true, ambiguous };
  }
  return { end: lines.length - 1, closed: false, ambiguous };
}

/**
 * 読み方が分かれるかだけを調べる。分かれると決まった行で止める。
 * 閉じフェンスまで読み続けると、リスト項目の中で閉じるフェンスが並ぶ文書で、同じ行を何度も読む。
 */
function isAmbiguousFence(lines: readonly string[], start: number, opener: FenceOpener): boolean {
  const openerIndent = opener.indent ?? 0;
  if (openerIndent === 0) return false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (indentWidth(line) < openerIndent || isDeepCloser(line, opener, openerIndent)) return true;
    if (isFenceCloser(line, opener)) return false;
  }
  return false;
}

function stripIndent(line: string, width: number): string {
  let i = 0;
  while (i < width && line[i] === " ") i++;
  return line.slice(i);
}

const LIST_MARKER_RE = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?: +|\t|$)/;
// SHORTCUT: リストの記号を、開始フェンスから上へこの行数だけ探す. ceiling: それより長いリスト項目の中の
// 崩れたフェンスは項目の外と見て行頭へ寄せる（サニタイズの範囲は変わらない）. upgrade: 長い項目で
// フェンスがリストの外へ出る報告が出たら、前方走査でリストの状態を持つ形へ替える.
const LIST_LOOKBACK_LINES = 200;

/**
 * lines[index] の字下げした開始フェンスがリスト項目の中にありそうなら、その項目の本文の字下げを返す。
 * 上へたどって見つかるリストの記号が、フェンスの字下げ以下に本文を置き、そこからフェンスまでに
 * 項目を終わらせる行が無ければ、中と見る。
 * 厳密な判定ではない。どちらを返しても、呼び出し側の書き換えで読み方は 1 つに決まる。
 */
function listContentIndent(lines: readonly string[], index: number, openerIndent: number): number | null {
  const stop = Math.max(0, index - LIST_LOOKBACK_LINES);
  for (let k = index - 1; k >= stop; k--) {
    const marker = LIST_MARKER_RE.exec(lines[k]);
    if (!marker) continue;
    const itemIndent = marker[0].length;
    if (itemIndent > openerIndent) return null;
    return listEndsBefore(lines, k, index, itemIndent) ? null : itemIndent;
  }
  return null;
}

/** 記号の行から開始フェンスまでの間に、リスト項目を終わらせる行（空行の次の、本文より字下げの浅い行）があるか */
function listEndsBefore(lines: readonly string[], markerLine: number, index: number, itemIndent: number): boolean {
  for (let k = markerLine + 2; k < index; k++) {
    if (lines[k - 1].trim() === "" && indentWidth(lines[k]) < itemIndent) return true;
  }
  return false;
}

/** 行の字下げを、keep までを残して最大 width だけ除く */
function stripIndentDownTo(line: string, width: number, keep: number): string {
  let spaces = 0;
  while (line[spaces] === " ") spaces++;
  return line.slice(Math.min(width, Math.max(0, spaces - keep)));
}

/**
 * リスト項目の中と見たフェンスを、項目の本文の字下げへそろえ、項目の中で閉じる。
 * 次に読む行の位置を返す。
 */
function closeInsideListItem(lines: string[], start: number, opener: FenceOpener, itemIndent: number): number {
  const shift = (opener.indent ?? 0) - itemIndent;
  const closer = " ".repeat(itemIndent) + opener.char.repeat(opener.length);
  lines[start] = lines[start].slice(shift);
  for (let j = start + 1; j < lines.length; j++) {
    const line = lines[j];
    if (indentWidth(line) < itemIndent) {
      // 項目の本文より字下げの浅い行で項目が終わる。その手前で明示的に閉じる
      lines.splice(j, 0, closer);
      return j + 1;
    }
    if (isFenceCloser(line.trimStart(), opener) && indentWidth(line) <= (opener.indent ?? 0) + MAX_CLOSER_INDENT) {
      lines[j] = closer;
      return j + 1;
    }
    lines[j] = stripIndentDownTo(line, shift, itemIndent);
  }
  return lines.length;
}

/** 行頭へ寄せたフェンスを、中身のフェンス記号の列で閉じられない長さにする */
function fenceLongerThan(content: string, char: string, minLength: number): string {
  let length = minLength;
  let run = 0;
  for (const c of content) {
    run = c === char ? run + 1 : 0;
    if (run + 1 > length) length = run + 1;
  }
  return char.repeat(length);
}

/** リスト項目の外と見たフェンスを、行頭へ寄せる。次に読む行の位置を返す */
function moveToLineStart(lines: string[], start: number, opener: FenceOpener, scan: FenceScan): number {
  const indent = opener.indent ?? 0;
  const contentEnd = scan.closed ? scan.end - 1 : scan.end;
  for (let j = start + 1; j <= contentEnd; j++) lines[j] = stripIndent(lines[j], indent);
  // 字下げを除くと、中身のフェンス記号の行が閉じフェンスになり得る。中身より長いフェンスで囲む
  const content = lines.slice(start + 1, contentEnd + 1).join("\n");
  const fence = fenceLongerThan(content, opener.char, opener.length);
  lines[start] = fence + lines[start].slice(indent + opener.length);
  if (scan.closed) lines[scan.end] = fence;
  return scan.end + 1;
}

/**
 * 読み方が分かれる字下げフェンスを、読み方が 1 つに決まる形へ書き換える。
 *
 * 字下げした開始フェンスは、リスト項目の中なら項目の終わりで閉じ、外なら閉じフェンスまで続く。
 * 読み違えると、HTML がコードとして素通しになる。Markdown のパーサと同じブロック構造の解析を
 * 持つ代わりに、文書の側を書き換える。
 * - リスト項目の中と見たフェンス: 項目の本文の字下げへそろえ、項目が終わる行の手前に閉じフェンスを足す
 * - それ以外: 開始フェンスと中身を行頭へ寄せる
 * 見立てが外れても、書き換えた後の読み方は 1 つなので、サニタイズの範囲はパーサと一致する。
 * 読み方が分かれないフェンス（リスト項目の中の整ったコード）は変えない。
 */
export function disambiguateIndentedFences(md: string): string {
  if (!/^ {1,3}(?:`{3}|~{3})/m.test(md)) return md;
  const lines = normalizeLineEndings(md).split("\n");
  let i = 0;
  while (i < lines.length) {
    const opener = parseFenceOpener(lines[i]);
    if (!opener) {
      i++;
      continue;
    }
    if (!isAmbiguousFence(lines, i, opener)) {
      i = scanFence(lines, i, opener).end + 1;
      continue;
    }
    const itemIndent = listContentIndent(lines, i, opener.indent ?? 0);
    i = itemIndent === null
      ? moveToLineStart(lines, i, opener, scanFence(lines, i, opener))
      : closeInsideListItem(lines, i, opener, itemIndent);
  }
  return lines.join("\n");
}

/** part が閉じフェンスで終わるコードブロックか */
export function isClosedFencedCodePart(part: string): boolean {
  const lines = part.split("\n");
  const opener = parseFenceOpener(lines[0]);
  return opener !== null && lines.length > 1 && isFenceCloser(lines[lines.length - 1], opener);
}

/** part が字下げした開始フェンスで始まるコードブロックか */
export function isIndentedFencedCodePart(part: string): boolean {
  return part.startsWith(" ") && isFencedCodePart(part);
}

/** {@link splitByCodeBlocks} が返した部分が、フェンスで囲んだコードか */
export function isFencedCodePart(part: string): boolean {
  return parseFenceOpener(part.slice(0, lineEndFrom(part, 0))) !== null;
}

/**
 * マークダウン文字列をコードブロックの内外に分割する。
 * 正規表現の [\s\S]*? による多項式バックトラック（ReDoS）を回避するため、
 * 行単位の線形スキャンで分割する。
 * parts.join("") は、改行を LF にそろえた md と一致する。
 * コードかどうかは {@link isFencedCodePart} で判定する。
 * 閉じないフェンスは、CommonMark と同じく文書の終わりまでをコードとする。
 */
export function splitByCodeBlocks(md: string): string[] {
  md = normalizeLineEndings(md);
  const parts: string[] = [];
  let textStart = 0;
  let pos = 0;

  while (pos < md.length) {
    const eol = lineEndFrom(md, pos);
    const opener = parseFenceOpener(md.slice(pos, eol));
    if (!opener) {
      pos = eol + 1;
      continue;
    }
    const codeEnd = findCodeEnd(md, eol, opener);
    if (pos > textStart) parts.push(md.slice(textStart, pos));
    parts.push(md.slice(pos, codeEnd));
    textStart = codeEnd;
    pos = codeEnd + 1;
  }
  if (textStart < md.length) parts.push(md.slice(textStart));
  return parts;
}

/** 保存時の字下げや引用を含むフェンスを保護し、その外側の行だけをまとめて変換する。 */
export function mapOutsideFencedCode(md: string, transform: (text: string) => string): string {
  const parts: string[] = [];
  let partStart = 0;
  let lineStart = 0;
  let open: (FenceOpener & { prefix: string }) | null = null;

  // 改行コードを正規化すると、変換対象外の部分まで変わってしまう。
  for (const ending of md.matchAll(/\r\n?|\n|$/g)) {
    if (lineStart === md.length) break;
    const line = md.slice(lineStart, ending.index);
    const nextLineStart = ending.index + ending[0].length;
    let prefixEnd = 0;
    while (line[prefixEnd] === " " || line[prefixEnd] === "\t" || line[prefixEnd] === ">") {
      prefixEnd++;
    }
    const prefix = line.slice(0, prefixEnd);
    const fence = line.slice(prefixEnd);

    if (open) {
      const matchesPrefix = open.prefix === "" ? /^ {0,3}$/.test(prefix) : prefix === open.prefix;
      if (matchesPrefix && isFenceCloser(fence, open)) {
        parts.push(md.slice(partStart, nextLineStart));
        partStart = nextLineStart;
        open = null;
      }
    } else {
      const opener = parseFenceOpener(fence);
      if (opener) {
        if (lineStart > partStart) parts.push(transform(md.slice(partStart, lineStart)));
        partStart = lineStart;
        open = { ...opener, prefix };
      }
    }
    lineStart = nextLineStart;
  }

  if (partStart < md.length) {
    const tail = md.slice(partStart);
    parts.push(open ? tail : transform(tail));
  }
  return parts.join("");
}

/** 本文中のバッククォート列で閉じられない長さのフェンスを返す。 */
export function fenceFor(content: string): string {
  return fenceLongerThan(content, "`", 3);
}
