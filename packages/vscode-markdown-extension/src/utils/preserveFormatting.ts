/**
 * エディタの整形を除き、ユーザーの編集だけを元の文書へ移す（行単位の 3 方向の合成）。
 *
 * - original: 開いた時の文書
 * - baseline: original をエディタが読み込み、編集前に書き出した本文（整形だけが入っている）
 * - edited: 編集後にエディタが書き出した本文（整形と編集が入っている）
 *
 * baseline→edited の差分が編集、baseline→original の差分が元の表記である。編集に関わる塊
 * （段落・表・コードブロック・リスト全体）は edited を採り、ほかは original を採る。塊の途中で
 * 混ぜると、リストの記号やコードブロックの囲みが食い違い、文書の意味が変わる。
 */
import { diffArrays } from 'diff';

/** 差分の計算を打ち切る時間。超えたら合成せず edited を使う。 */
const DIFF_TIMEOUT_MS = 1000;

const FENCE = /^(?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*(`{3,}|~{3,}|\$\$\s*$)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const INDENTED = /^(?: {2,}|\t)/;
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:/;

/** baseline の [start, end) 行を lines に置き換える差分。 */
interface Hunk {
  readonly start: number;
  readonly end: number;
  readonly lines: readonly string[];
}

/** baseline の行の範囲 [start, end)。 */
interface Range {
  start: number;
  end: number;
}

interface Unit extends Range {
  isList: boolean;
}

function toLines(text: string): string[] {
  return text.replaceAll('\r\n', '\n').split('\n');
}

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === '';
}

function diffLines(base: string[], other: string[]): Hunk[] | null {
  const changes = diffArrays(base, other, { timeout: DIFF_TIMEOUT_MS });
  if (!changes) { return null; }
  const hunks: Hunk[] = [];
  let position = 0;
  let open: { start: number; end: number; lines: string[] } | null = null;
  for (const change of changes) {
    if (!change.added && !change.removed) {
      if (open) { hunks.push(open); }
      open = null;
      position += change.value.length;
      continue;
    }
    open ??= { start: position, end: position, lines: [] };
    if (change.added) {
      open.lines.push(...change.value);
    } else {
      position += change.value.length;
      open.end = position;
    }
  }
  if (open) { hunks.push(open); }
  return hunks;
}

/** 記法を除いた文字だけの内容。整形の前後で変わらない。 */
function textOf(lines: readonly string[]): string {
  return lines.map((line) => line.replace(LIST_ITEM, '').replaceAll(/[^\p{L}\p{N}]/gu, '')).join('');
}

/** 元の表記の差分。selfContained は、差分の前後で文字の内容が同じこと。 */
interface FormattingHunk extends Hunk {
  readonly selfContained: boolean;
}

/** 前後の変わらない行を差分から外す（隣の塊に接して、余分に整形されるのを防ぐ）。 */
function trimCommonEdges(hunk: Hunk, base: readonly string[]): Hunk {
  let { start, end } = hunk;
  let from = 0;
  let to = hunk.lines.length;
  while (start < end && from < to && base[end - 1] === hunk.lines[to - 1]) { end -= 1; to -= 1; }
  while (start < end && from < to && base[start] === hunk.lines[from]) { start += 1; from += 1; }
  return { start, end, lines: hunk.lines.slice(from, to) };
}

/**
 * 元の表記の差分を、内容が過不足なく対応する単位にまとめ直す。
 *
 * 行の差分は空行どうしも一致と見なすので、隣の塊の空行に対応づき、1 つの塊の内容が前後の差分に
 * 分かれることがある。片方だけを採ると、内容が重なるか失われる。
 */
function pairFormatting(hunks: readonly Hunk[], base: readonly string[]): FormattingHunk[] {
  const paired: FormattingHunk[] = [];
  for (const hunk of hunks) {
    const previous = paired.at(-1);
    const gap = previous ? base.slice(previous.end, hunk.start) : [];
    const joined = previous && !previous.selfContained && gap.every(isBlank)
      ? { start: previous.start, end: hunk.end, lines: [...previous.lines, ...gap, ...hunk.lines] }
      : null;
    if (joined) { paired.pop(); }
    const next = joined ? trimCommonEdges(joined, base) : hunk;
    paired.push({ ...next, selfContained: textOf(base.slice(next.start, next.end)) === textOf(next.lines) });
  }
  return paired;
}

/** 各行がコードブロック・数式ブロックの中か（囲みの行を含む）。 */
function markFenced(lines: readonly string[]): boolean[] {
  let marker: string | null = null;
  return lines.map((line) => {
    if (marker === null) {
      const opened = FENCE.exec(line)?.[1].trim();
      if (opened === undefined) { return false; }
      marker = opened;
      return true;
    }
    const text = line.replace(/^[\s>]+/, '').trimEnd();
    if (text.startsWith(marker) && [...text].every((char) => char === marker?.[0])) { marker = null; }
    return true;
  });
}

/** 空行で区切った塊に分ける。コードブロックは中の空行で切らず、空行を挟むリストは 1 つにまとめる。 */
function splitUnits(lines: readonly string[], fenced: readonly boolean[]): Unit[] {
  const units: Unit[] = [];
  let current: Unit | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (!fenced[i] && isBlank(lines[i])) {
      current = null;
      continue;
    }
    if (current === null) {
      const previous = units.at(-1);
      if (previous?.isList && (LIST_ITEM.test(lines[i]) || INDENTED.test(lines[i]))) {
        current = previous;
      } else {
        current = { start: i, end: i, isList: false };
        units.push(current);
      }
    }
    current.end = i + 1;
    if (!fenced[i] && LIST_ITEM.test(lines[i])) { current.isList = true; }
  }
  return units;
}

/** 重なる塊と、その前後の空行まで範囲を広げる。 */
function growToUnits(range: Range, units: readonly Unit[], lines: readonly string[]): void {
  for (const unit of units) {
    if (unit.start < range.end && unit.end > range.start) {
      range.start = Math.min(range.start, unit.start);
      range.end = Math.max(range.end, unit.end);
    }
  }
  while (range.start > 0 && isBlank(lines[range.start - 1])) { range.start -= 1; }
  while (range.end < lines.length && isBlank(lines[range.end])) { range.end += 1; }
}

/** 編集の差分から、edited を採る範囲を求める。前後の塊へつながる編集は、その塊も含める。 */
function editedRange(hunk: Hunk, units: readonly Unit[], lines: readonly string[]): Range {
  const range: Range = { start: hunk.start, end: hunk.end };
  const first = hunk.lines.length > 0 ? hunk.lines[0] : lines[hunk.end];
  const last = hunk.lines.length > 0 ? hunk.lines.at(-1) : lines[hunk.start - 1];
  if (hunk.start > 0 && !isBlank(lines[hunk.start - 1]) && !isBlank(first)) { range.start -= 1; }
  if (hunk.end < lines.length && !isBlank(lines[hunk.end]) && !isBlank(last)) { range.end += 1; }
  growToUnits(range, units, lines);
  if (hunk.lines.some((line) => LIST_ITEM.test(line) || INDENTED.test(line))) {
    // 空行を挟んで足した項目も、隣のリストの一部になる
    const neighbours = units.filter((unit) => unit.isList && (unit.end === range.start || unit.start === range.end));
    for (const unit of neighbours) {
      range.start = Math.min(range.start, unit.start);
      range.end = Math.max(range.end, unit.end);
    }
    growToUnits(range, units, lines);
  }
  return range;
}

/** 範囲と重なる差分は edited に含まれる。内容が対応しない差分は、接するだけでも範囲に含める。 */
function overlaps(hunk: FormattingHunk, range: Range): boolean {
  return hunk.selfContained
    ? hunk.start < range.end && hunk.end > range.start
    : hunk.start <= range.end && hunk.end >= range.start;
}

/** 元の表記の差分と重なる範囲を、差分が途中で切れなくなるまで広げ、接する範囲を 1 つにまとめる。 */
function settleRanges(ranges: Range[], formatting: readonly FormattingHunk[], units: readonly Unit[], lines: readonly string[]): Range[] {
  for (const range of ranges) {
    let before: number;
    do {
      before = range.end - range.start;
      for (const hunk of formatting) {
        if (!overlaps(hunk, range)) { continue; }
        range.start = Math.min(range.start, hunk.start);
        range.end = Math.max(range.end, hunk.end);
      }
      growToUnits(range, units, lines);
    } while (range.end - range.start !== before);
  }
  const merged: Range[] = [];
  for (const range of ranges.toSorted((a, b) => a.start - b.start || a.end - b.end)) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end);
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/** baseline の範囲に当たる edited の行を取り出す。範囲は差分の途中で切れない。 */
function sliceEdited(range: Range, edits: readonly Hunk[], edited: readonly string[]): string[] {
  let startShift = 0;
  let endShift = 0;
  for (const hunk of edits) {
    const shift = hunk.lines.length - (hunk.end - hunk.start);
    if (hunk.start < range.start) { startShift += shift; }
    if (hunk.start <= range.end) { endShift += shift; }
  }
  return edited.slice(range.start + startShift, range.end + endShift);
}

/** 整形で消えた参照リンクの定義が、合成の結果にも残っていないか。 */
function losesLinkDefinition(original: readonly string[], baseline: readonly string[], merged: readonly string[]): boolean {
  const kept = new Set(merged);
  const formatted = new Set(baseline);
  return original.some((line) => LINK_DEFINITION.test(line) && !formatted.has(line) && !kept.has(line));
}

/**
 * original へユーザーの編集だけを移した本文を LF で返す。安全に合成できない時は edited を返す
 * （その保存では、整形が文書全体に入る）。
 */
export function preserveFormatting(original: string, baseline: string, edited: string): string {
  const originalLines = toLines(original);
  const baselineLines = toLines(baseline);
  const editedLines = toLines(edited);
  const notation = diffLines(baselineLines, originalLines);
  const edits = diffLines(baselineLines, editedLines);
  if (notation === null || edits === null) { return editedLines.join('\n'); }
  if (edits.length === 0) { return originalLines.join('\n'); }
  if (notation.length === 0) { return editedLines.join('\n'); }

  const formatting = pairFormatting(notation, baselineLines);
  const units = splitUnits(baselineLines, markFenced(baselineLines));
  const ranges = settleRanges(
    edits.map((hunk) => editedRange(hunk, units, baselineLines)),
    formatting,
    units,
    baselineLines,
  );
  const pieces: Hunk[] = [
    ...formatting.filter((hunk) => !ranges.some((range) => overlaps(hunk, range))),
    ...ranges.map((range) => ({ ...range, lines: sliceEdited(range, edits, editedLines) })),
  ].sort((a, b) => a.start - b.start || a.end - b.end);

  let merged: string[] = [];
  let position = 0;
  for (const piece of pieces) {
    merged = merged.concat(baselineLines.slice(position, piece.start), piece.lines);
    position = piece.end;
  }
  merged = merged.concat(baselineLines.slice(position));
  return (losesLinkDefinition(originalLines, baselineLines, merged) ? editedLines : merged).join('\n');
}
