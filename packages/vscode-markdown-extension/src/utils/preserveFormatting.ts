/**
 * エディタの整形を除き、ユーザーの編集だけを元の文書へ移す（塊単位の 3 方向の合成）。
 *
 * - original: 開いた時の文書
 * - baseline: original をエディタが読み込み、編集前に書き出した本文（整形だけが入っている）
 * - edited: 編集後にエディタが書き出した本文（整形と編集が入っている）
 *
 * original と baseline を、内容が確かに対応する区間に分ける。編集に触れた区間は edited を、
 * ほかの区間は original を採る。区間は段落・表・コードブロック・リスト全体などの塊を割らない。
 * 塊の途中で混ぜると、リストの記号やコードブロックの囲みが食い違い、文書の意味が変わる。
 *
 * 区間の対応は行の差分では決めない。空行・水平線・同じ見出しのような繰り返す行を取り違え、
 * 内容の消失や重複を招く。整形で変わらない文字の並びを、先頭から順に突き合わせて決める。
 */
import { diffArrays } from 'diff';

/** 差分の計算を打ち切る時間。超えたら合成せず edited を使う。 */
const DIFF_TIMEOUT_MS = 1000;

const FENCE = /^(?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*(`{3,}(?!`)(?!.*`)|~{3,}|\$\$\s*$)/;
/** 中の記号も空行もそのまま表示される HTML の始まりと、対応する終わり。 */
const RAW_HTML_OPEN = /^(?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*<(?:(?:pre|script|style|textarea)(?=[\s>]|$)|!--)/i;
const RAW_HTML_CLOSE = /<\/(?:pre|script|style|textarea)>/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const INDENTED = /^(?: {2,}|\t)/;
const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:/;
const SETEXT_UNDERLINE = /^\s*(?:-+|=+)\s*$/;
/** 直後の `---` が水平線になる行（見出し・表・囲み・水平線）。 */
const CLOSED_BLOCK = /^\s*(?:#{1,6}(?:\s|$)|\||`{3,}|~{3,}|\$\$|(?:[*_-]\s*){3,}$)/;
/** 整形で外れることのある HTML タグ。山括弧の自動リンクは含めない。 */
const HTML_TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?>/gi;
/** 目印に使う塊の最短の長さ。短い塊は、別の塊と偶然に一致する。 */
const ANCHOR_MIN_LENGTH = 8;
const TABLE_SEPARATOR = /^[|:\-\s]*$/;
const BLOCK_MARKER = /^(?:`{3,}|~{3,}|\$\$)?\\?$/;
const RULE = /^[\s>]*([-*_])(?:\s*\1){2,}\s*$/;
/** 文字の無い行の印。記号が整形で変わっても、行があることは変わらない。 */
const SYMBOL_LINE = '\u0001';
const RULE_LINE = `${SYMBOL_LINE}-`;
/** 段落に続く記号だけの行や、リスト・引用・字下げした行の直後の `---`。下線見出しか水平線かを行だけでは決められない。 */
const AMBIGUOUS_LINE = `${SYMBOL_LINE}?`;

/** 行の範囲 [start, end)。 */
interface Range {
  start: number;
  end: number;
}

/** baseline の範囲を lines に置き換える差分。 */
interface Hunk extends Range {
  lines: string[];
}

/** 空行で区切った塊。end は次の塊の開始（後ろの空行を含む）。 */
interface Unit extends Range {
  /** 整形で変わらない文字の並び。 */
  text: string;
  isList: boolean;
  /** 閉じていないコードブロックか。後ろに足した内容がコードの中に入る。 */
  unclosed: boolean;
}

/** baseline と original の対応する区間。range は baseline の行。 */
interface Segment extends Range {
  readonly original: readonly string[];
  /** 内容の対応を確かめられない区間。隣を編集した時も edited を採る。 */
  readonly uncertain: boolean;
  readonly endsWithList: boolean;
}

function toLines(text: string): string[] {
  return text.replaceAll('\r\n', '\n').split('\n');
}

/** 参照リンクの定義のラベル。定義でなければ undefined。大文字と小文字は区別しない。 */
function definitionLabel(line: string): string | undefined {
  return LINK_DEFINITION.exec(line)?.[0].trim().replaceAll(/\s+/g, ' ').toLowerCase();
}

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === '';
}

/** `* * *` は水平線で、リストの項目ではない。 */
function isListItem(line: string): boolean {
  return LIST_ITEM.test(line) && !RULE.test(line);
}

function isListLine(line: string): boolean {
  return isListItem(line) || INDENTED.test(line);
}

/** 内容を持たない行か（引用の空行・表の区切り・コードブロックの囲み）。 */
function isMarkupOnly(line: string): boolean {
  const text = line.replace(/^[\s>]+/, '').trimEnd();
  return BLOCK_MARKER.test(text) || (text.includes('|') && TABLE_SEPARATOR.test(text));
}

function lineText(line: string, previous: string | undefined, fenced: boolean, nested: boolean): string {
  if (isBlank(line) || isMarkupOnly(line)) { return ''; }
  if (!fenced && !isBlank(previous) && SETEXT_UNDERLINE.test(line) && !CLOSED_BLOCK.test(previous ?? '')) {
    return nested || INDENTED.test(previous ?? '') ? AMBIGUOUS_LINE : '';
  }
  if (!fenced && RULE.test(line)) { return RULE_LINE; }
  const content = line.replaceAll(HTML_TAG, '');
  if (isBlank(content)) { return ''; }
  const text = content.replace(LIST_ITEM, '').replaceAll(/[\s!-/:-@[-`{-~]/g, '');
  if (text !== '') { return text; }
  // 段落に続く記号だけの行は、整形で前の行とつながり、記号の行でなくなることがある
  return !fenced && !isBlank(previous) ? AMBIGUOUS_LINE : SYMBOL_LINE + content.replaceAll(/[\s\\]/g, '');
}

/** 行 line の後も続く囲みの、終わりを判定する関数。囲みが始まらないか、同じ行で終われば null。 */
function openBlock(line: string): ((line: string) => boolean) | null {
  const marker = FENCE.exec(line)?.[1].trim();
  if (marker !== undefined) {
    return (next) => {
      const text = next.replace(/^[\s>]+/, '').trimEnd();
      return text.startsWith(marker) && [...text].every((char) => char === marker[0]);
    };
  }
  const raw = RAW_HTML_OPEN.exec(line)?.[0];
  if (raw === undefined) { return null; }
  const closes = raw.endsWith('<!--')
    ? (next: string): boolean => next.includes('-->')
    : (next: string): boolean => RAW_HTML_CLOSE.test(next);
  return closes(line.slice(raw.length)) ? null : closes;
}

/** フロントマターの終わりの行。無ければ -1。 */
function frontmatterEnd(lines: readonly string[]): number {
  return lines[0] === '---' ? lines.indexOf('---', 1) : -1;
}

/** 文書を塊に分ける。フロントマターは本文と切り離す。コードブロックは中の空行で切らず、空行を挟むリストは 1 つにまとめる。 */
function splitUnits(lines: readonly string[]): Unit[] {
  const units: Unit[] = [];
  let current: Unit | null = null;
  let closes: ((line: string) => boolean) | null = null;
  const metadataEnd = frontmatterEnd(lines);
  if (metadataEnd > 0) {
    units.push({ start: 0, end: metadataEnd + 1, text: lines.slice(0, metadataEnd + 1).join('\n'), isList: false, unclosed: false });
  }
  for (let i = metadataEnd + 1; i < lines.length; i++) {
    const line = lines[i];
    const inside = closes !== null;
    if (!inside && isBlank(line)) {
      current = null;
      continue;
    }
    if (current === null) {
      const previous = units.at(-1);
      if (previous?.isList && isListLine(line)) {
        current = previous;
      } else {
        if (previous) { previous.end = i; }
        current = { start: i, end: lines.length, text: '', isList: false, unclosed: false };
        units.push(current);
      }
    }
    current.text += lineText(line, lines[i - 1], inside, current.isList || lines[current.start].trimStart().startsWith('>'));
    if (closes === null) {
      if (isListItem(line)) { current.isList = true; }
      closes = openBlock(line);
    } else if (closes(line)) {
      closes = null;
    }
  }
  if (closes !== null && current) { current.unclosed = true; }
  // 後ろに空行だけがあるフロントマター
  if (units.length === 1 && metadataEnd > 0) { units[0].end = lines.length; }
  return units;
}

/** 囲みが閉じていない最後の塊の本文。閉じていれば null。 */
function unclosedTail(lines: readonly string[], units: readonly Unit[]): string | null {
  const last = units.at(-1);
  return last?.unclosed ? lines.slice(last.start, last.end).join('\n') : null;
}

/** 両方の文書に 1 度だけ現れる同じ塊の組。対応を取り違えることが無い。順序が入れ替わっていれば使わない。 */
function findAnchors(base: readonly Unit[], original: readonly Unit[]): Array<readonly [number, number]> {
  const uniqueIndexes = (units: readonly Unit[]): Map<string, number> => {
    const indexes = new Map<string, number>();
    units.forEach((unit, i) => indexes.set(unit.text, indexes.has(unit.text) ? -1 : i));
    return indexes;
  };
  const originalIndexes = uniqueIndexes(original);
  const anchors: Array<readonly [number, number]> = [];
  for (const [text, i] of uniqueIndexes(base)) {
    const j = originalIndexes.get(text) ?? -1;
    if (i >= 0 && j >= 0 && text.length >= ANCHOR_MIN_LENGTH && !text.includes(SYMBOL_LINE)) { anchors.push([i, j]); }
  }
  anchors.sort((a, b) => a[0] - b[0]);
  return anchors.every((anchor, k) => k === 0 || anchor[1] > anchors[k - 1][1]) ? anchors : [];
}

/** 2 つの文書を、対応する区間に分ける。 */
function alignSegments(baseLines: readonly string[], base: readonly Unit[], originalLines: readonly string[]): Segment[] {
  const original = splitUnits(originalLines);
  const segments: Segment[] = [];
  const startOf = (units: readonly Unit[], i: number, length: number): number =>
    i === 0 ? 0 : units[i]?.start ?? length;

  const add = (i: number, iEnd: number, j: number, jEnd: number, matched: boolean): void => {
    if (i === iEnd && j === jEnd) { return; }
    const start = startOf(base, i, baseLines.length);
    const end = startOf(base, iEnd, baseLines.length);
    const lines = originalLines.slice(
      startOf(original, j, originalLines.length),
      startOf(original, jEnd, originalLines.length),
    );
    // 整形で消えた参照リンクの定義だけの区間は、隣を編集しても残してよい
    const definitionsOnly = i === iEnd && lines.every((line) => isBlank(line) || LINK_DEFINITION.test(line));
    segments.push({
      start,
      end,
      original: lines,
      uncertain: !definitionsOnly && (!matched || original[jEnd - 1]?.unclosed === true || base[iEnd - 1]?.unclosed === true),
      endsWithList: base[iEnd - 1]?.isList === true && i < iEnd,
    });
  };

  let i = 0;
  let j = 0;
  for (const [iAnchor, jAnchor] of [...findAnchors(base, original), [base.length, original.length] as const]) {
    // 目印は、突き合わせが食い違った時の再開点にだけ使う
    if (iAnchor < i || jAnchor < j) { continue; }
    let iEnd = i;
    let jEnd = j;
    let baseText = '';
    let originalText = '';
    // 短い方へ塊を足し、内容がそろうたびに区切る。食い違ったら、次の目印までを 1 つの区間にする
    while (iEnd < base.length || jEnd < original.length) {
      if (!baseText.startsWith(originalText) && !originalText.startsWith(baseText)) { break; }
      const takeBase = iEnd < base.length && (baseText.length <= originalText.length || jEnd === original.length);
      if (takeBase) { baseText += base[iEnd++].text; } else { originalText += original[jEnd++].text; }
      // 解釈の決まらない行があると、塊の数が違うまま内容がそろい、隣の水平線と取り違えることがある
      const trusted = !baseText.includes(AMBIGUOUS_LINE) || iEnd - i === jEnd - j;
      if (iEnd > i && jEnd > j && baseText === originalText && trusted) {
        add(i, iEnd, j, jEnd, true);
        i = iEnd;
        j = jEnd;
        baseText = '';
        originalText = '';
      }
    }
    if (iAnchor < i || jAnchor < j) { continue; }
    add(i, iAnchor, j, jAnchor, false);
    i = iAnchor;
    j = jAnchor;
  }
  if (segments.length === 0) {
    segments.push({
      start: 0, end: baseLines.length, original: originalLines,
      uncertain: true, endsWithList: false,
    });
  }
  return segments;
}

/** baseline→edited の差分。挿入と削除は、同じ結果になる範囲で塊の境目まで後ろへずらす。 */
function diffEdits(base: string[], edited: string[], boundaries: ReadonlySet<number>): Hunk[] | null {
  const changes = diffArrays(base, edited, { timeout: DIFF_TIMEOUT_MS });
  if (!changes) { return null; }
  const hunks: Hunk[] = [];
  let position = 0;
  let open: Hunk | null = null;
  for (const change of changes) {
    if (!change.added && !change.removed) {
      open = null;
      position += change.value.length;
      continue;
    }
    if (open === null) {
      open = { start: position, end: position, lines: [] };
      hunks.push(open);
    }
    if (change.added) {
      open.lines = open.lines.concat(change.value);
    } else {
      position += change.value.length;
      open.end = position;
    }
  }
  hunks.forEach((hunk, k) => {
    const limit = hunks[k + 1]?.start ?? base.length;
    const slid = slideToBoundary(hunk, base, boundaries, limit);
    if (slid) { hunks[k] = slid; }
  });
  return hunks;
}

function slideToBoundary(hunk: Hunk, base: readonly string[], boundaries: ReadonlySet<number>, limit: number): Hunk | null {
  const inserted = hunk.start === hunk.end;
  if (!inserted && hunk.lines.length > 0) { return null; }
  const size = inserted ? hunk.lines.length : hunk.end - hunk.start;
  for (let shift = 0; shift <= size && hunk.end + shift <= limit; shift++) {
    if (boundaries.has(hunk.start + shift)) {
      return {
        start: hunk.start + shift,
        end: hunk.end + shift,
        lines: inserted ? [...hunk.lines.slice(shift), ...hunk.lines.slice(0, shift)] : [],
      };
    }
    const leaving = inserted ? hunk.lines[shift] : base[hunk.start + shift];
    if (hunk.end + shift >= limit || base[hunk.end + shift] !== leaving) { return null; }
  }
  return null;
}

/** 条件を満たす要素が前に並ぶ配列で、満たさない最初の位置を返す。 */
function partitionPoint<T>(items: readonly T[], matches: (item: T) => boolean): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (matches(items[middle])) { low = middle + 1; } else { high = middle; }
  }
  return low;
}

/** baseline の行の位置を edited の位置へ移す。範囲の端が差分の途中に無いことを前提にする。 */
class EditedPositions {
  /** shifts[k] は、先頭から k 個の差分で増えた行数。 */
  private readonly shifts: number[] = [0];

  constructor(private readonly edits: readonly Hunk[], private readonly lines: readonly string[]) {
    for (const hunk of edits) {
      this.shifts.push((this.shifts.at(-1) ?? 0) + hunk.lines.length - (hunk.end - hunk.start));
    }
  }

  /** 位置 line で始まる内容の開始。line への挿入は含めない（挿入は手前の範囲に属する）。 */
  after(line: number): number {
    return line + this.shifts[partitionPoint(this.edits, (hunk) => hunk.start <= line)];
  }

  slice(range: Range): string[] {
    const before = partitionPoint(this.edits, (hunk) => hunk.start < range.start);
    return this.lines.slice(range.start + this.shifts[before], this.after(range.end));
  }
}

/** 接する範囲と重なる範囲を 1 つにまとめる。 */
function mergeRanges(ranges: readonly Range[]): Range[] {
  const merged: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function withOneBlankEnd(lines: readonly string[]): string[] {
  const last = lines.findLastIndex((line) => !isBlank(line));
  return [...lines.slice(0, last + 1), ''];
}

/** 範囲の前後の区間を edited にそろえる必要があるか。元の表記のまま隣に置くと、塊がつながるか分かれる。 */
function widen(range: Range, segments: readonly Segment[], lines: readonly string[], length: number): boolean {
  const { start, end } = range;
  // 範囲に接する区間だけを見る。区間は位置の順に並ぶ
  const nearby: Segment[] = [];
  for (let k = partitionPoint(segments, (segment) => segment.end < start); segments[k]?.start <= end; k++) {
    nearby.push(segments[k]);
  }
  for (const segment of nearby) {
    const overlaps = segment.start < end && segment.end > start;
    const touches = segment.start <= end && segment.end >= start;
    if (overlaps || (touches && segment.uncertain)) {
      range.start = Math.min(range.start, segment.start);
      range.end = Math.max(range.end, segment.end);
    }
  }
  if (range.start !== start || range.end !== end) { return true; }

  const before = nearby.findLast((segment) => segment.end === start && segment.start < start);
  const after = nearby.find((segment) => segment.start === end && segment.end > end);
  const content = lines.filter((line) => !isBlank(line));
  // 字下げした行も、リストの直後ではリストの続きになる
  const continuesList = isListLine(after?.original.find((line) => !isBlank(line)) ?? '');
  const joinsLists = content.length === 0 && before?.endsWithList === true && continuesList;
  const hasContent = content.length > 0;
  if (before && ((hasContent && start < length && !isBlank(before.original.at(-1)))
    || (before.endsWithList && hasContent && isListLine(content[0])) || joinsLists)) {
    range.start = before.start;
  }
  if (after && ((hasContent && !isBlank(lines.at(-1)))
    || (continuesList && content.some(isListItem)) || joinsLists)) {
    range.end = after.end;
  }
  return range.start !== start || range.end !== end;
}

/** 編集の差分から、edited を採る範囲を求める。 */
function editedRanges(edits: readonly Hunk[], segments: readonly Segment[], positions: EditedPositions, length: number): Range[] {
  let ranges = mergeRanges(edits);
  let widened = true;
  while (widened) {
    widened = false;
    for (const range of ranges) {
      if (widen(range, segments, positions.slice(range), length)) { widened = true; }
    }
    ranges = mergeRanges(ranges);
  }
  return ranges;
}

/** 編集した範囲に入らない区間。 */
function untouchedSegments(segments: readonly Segment[], ranges: readonly Range[]): Segment[] {
  return segments.filter((segment) => {
    const range = ranges[partitionPoint(ranges, ({ end }) => end <= segment.start)];
    if (!range) { return true; }
    return segment.start === segment.end ? range.start >= segment.start : range.start >= segment.end;
  });
}

/** 参照リンクの定義だけの文書は、画面では空に見える。書き足した本文の後に、元の定義を残す。 */
function appendDefinitions(edited: readonly string[], original: readonly string[], labels: ReadonlySet<string | undefined>): string | null {
  if (edited.every(isBlank)) { return original.join('\n'); }
  if (original.every(isBlank)) { return edited.join('\n'); }
  const redefined = edited.some((line) => labels.has(definitionLabel(line) ?? ''));
  if (redefined || splitUnits(edited).at(-1)?.unclosed) { return null; }
  return [...withOneBlankEnd(edited), ...original].join('\n');
}

/**
 * original と baseline の対応を 1 度だけ求め、edited から保存する本文を作る関数を返す。
 *
 * 返す本文は LF。安全に合成できない時は null を返す。
 */
export function createFormattingPreserver(original: string, baseline: string): (edited: string) => string | null {
  const originalLines = toLines(original);
  const baseLines = toLines(baseline);
  if (originalLines.join('\n') === baseLines.join('\n')) { return (edited) => toLines(edited).join('\n'); }

  // 書き出しが囲みを余分に出すことがある。読み込み直後から閉じていなければ、編集によるものではない
  const baseUnits = splitUnits(baseLines);
  const baseTail = unclosedTail(baseLines, baseUnits);
  const segments = alignSegments(baseLines, baseUnits, originalLines);
  const boundaries = new Set(segments.flatMap((segment) => [segment.start, segment.end]));
  const hasBody = baseLines.some((line) => !isBlank(line));
  const formattedLines = new Set(baseLines);
  // 整形で消えた参照リンクの定義。参照だけが残ると、リンクが切れる
  const droppedDefinitions = originalLines.filter((line) => LINK_DEFINITION.test(line) && !formattedLines.has(line));

  const droppedLabels = new Set(droppedDefinitions.map(definitionLabel));

  return (edited) => {
    const editedLines = toLines(edited);
    const asEdited = editedLines.join('\n');
    if (!hasBody) { return appendDefinitions(editedLines, originalLines, droppedLabels); }
    const edits = diffEdits(baseLines, editedLines, boundaries);
    if (edits === null) { return null; }

    const positions = new EditedPositions(edits, editedLines);
    const ranges = editedRanges(edits, segments, positions, baseLines.length);
    const untouched = untouchedSegments(segments, ranges);
    // 全文の削除と置き換え。画面に出ない参照リンクの定義だけを残さない
    if (untouched.every((segment) => segment.start === segment.end)) { return asEdited; }
    // 編集でコードブロックなどに囲まれた区間は、表記もデータの一部になる。閉じていない囲みは後ろをすべて含む
    const editedUnits = splitUnits(editedLines);
    const tail = unclosedTail(editedLines, editedUnits);
    if (tail !== null && tail !== baseTail) {
      // 編集した囲みの後に、画面に出ない定義を戻すと、コードの中に入る
      const tailStart = editedUnits.at(-1)?.start ?? 0;
      const swallowed = untouched.some((segment) => positions.after(segment.start) > tailStart && !segment.original.every(isBlank));
      if (baseTail === null || swallowed) { return null; }
    }
    const unitStarts = new Set(editedUnits.map((unit) => unit.start));
    const enclosed = untouched.some((segment) => {
      const first = baseLines.slice(segment.start, segment.end).findIndex((line) => !isBlank(line));
      return first >= 0 && !unitStarts.has(positions.after(segment.start) + first);
    });
    if (enclosed) { return null; }

    // 末尾への追記。元の文書の末尾は、改行が無いことも、空行が余っていることもある
    const appended = ranges.at(-1)?.start === baseLines.length;
    const pieces: Hunk[] = [
      ...untouched.map(({ start, end, original: lines }) => ({
        start,
        end,
        lines: end === baseLines.length && appended ? withOneBlankEnd(lines) : [...lines],
      })),
      ...ranges.map((range) => ({ ...range, lines: positions.slice(range) })),
    ].sort((x, y) => x.start - y.start || x.end - y.end);
    const merged = pieces.flatMap((piece) => piece.lines);
    if (droppedDefinitions.length > 0) {
      // 同じラベルの定義が編集で加わると、触っていない参照のリンク先が変わりうる
      if (editedLines.some((line) => droppedLabels.has(definitionLabel(line) ?? ''))) { return null; }
      const kept = new Set(merged);
      if (droppedDefinitions.some((line) => !kept.has(line))) { return null; }
    }
    return merged.join('\n');
  };
}

/** {@link createFormattingPreserver} を 1 度だけ使う時の短縮形。安全に合成できない時は edited を返す。 */
export function preserveFormatting(original: string, baseline: string, edited: string): string {
  return createFormattingPreserver(original, baseline)(edited) ?? edited.replaceAll('\r\n', '\n');
}
