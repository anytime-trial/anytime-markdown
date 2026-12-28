import DOMPurify from "dompurify";

import { disambiguateIndentedFences, isFencedCodePart, isIndentedFencedCodePart, splitByCodeBlocks } from "./codeFences";
import { preprocessComments } from "./commentHelpers";
import { preprocessFootnoteRefs } from "./footnoteHelpers";
import { protectLiteralText, restoreLiteralText } from "./htmlTextGuard";
import { normalizeLineEndings } from "./lineEndings";
import { preprocessMathBlock } from "./mathHelpers";

export { fenceFor, isFencedCodePart, mapOutsideFencedCode, splitByCodeBlocks } from "./codeFences";

const ALLOWED_TAGS = ["br", "hr", "sub", "sup", "mark", "kbd", "u"];
const ALLOWED_ATTR: string[] = [];

type Purifier = {
  sanitize: (
    source: string,
    config: { ALLOWED_TAGS: string[]; ALLOWED_ATTR: string[]; KEEP_CONTENT: boolean },
  ) => string;
};

let purifier: Purifier | null = null;

/**
 * DOMPurify インスタンスを解決する。
 * ブラウザではグローバル window に紐づく既定インスタンス、
 * Node 等の非ブラウザ環境では {@link configureSanitizerWindow} で注入された
 * window に紐づくインスタンスを返す。どちらも無い場合は null（素通し）。
 */
function resolvePurifier(): Purifier | null {
  if (purifier) return purifier;
  if (typeof window !== "undefined") {
    purifier = DOMPurify as unknown as Purifier;
    return purifier;
  }
  return null;
}

/**
 * 非ブラウザ環境（Node 等）向けに DOMPurify 用の window を注入する。
 * jsdom 等で生成した window を渡すと、グローバル（globalThis.window 等）を
 * 汚染せずに {@link sanitizeMarkdown} がフル機能で動作する。
 */
export function configureSanitizerWindow(win: unknown): void {
  const factory = DOMPurify as unknown as (w: unknown) => Purifier;
  purifier = factory(win);
}

/**
 * 目印の 2 文字目（WORD JOINER）。
 * ZWSP と ZWNJ は、文書が元から持つことがある（ペルシャ語の綴りなど）。1 文字だけを目印にすると、
 * 保存時に元の文字まで消える。表示されない 2 文字の並びにして、元の文字と見分ける。
 * 私用領域の文字にしないのは、目印がエディタの本文に入り、豆腐として表示されるため。
 */
const MARKER_SUFFIX = "\u2060";

/** 空行保持用のマーカー（ZWSP + WORD JOINER） */
export const BLANK_LINE_MARKER = "\u200B" + MARKER_SUFFIX;

/** ブロック間 tight transition マーカー（ZWNJ + WORD JOINER） */
export const TIGHT_TRANSITION_MARKER = "\u200C" + MARKER_SUFFIX;

const isHeading = (line: string) => /^#{1,6}\s/.test(line);
const isListStart = (line: string) => /^[-*+]\s|^\d+[.)]\s/.test(line);
const isBlockquoteStart = (line: string) => /^>\s?/.test(line);
const isHR = (line: string) => /^(?:---+|___+|\*\*\*+)\s*$/.test(line);
const isIndented = (line: string) => /^[ \t]/.test(line);
const isTableRow = (line: string) => line.trimStart().startsWith("|");
/**
 * 脚注定義行 `[^id]:` か。sanitizeMarkdown（preprocessFootnoteRefs）の後では
 * 先頭の [ がエスケープされた `\[^id]:` になっているため両方を受け付ける。
 */
const isFootnoteDefinition = (line: string) => /^\\?\[\^[^\]]+\]:/.test(line);
/** 新しいブロックを開始する行か */
const isBlockStart = (line: string) =>
  isHeading(line) || isListStart(line) || isBlockquoteStart(line) || isHR(line) || isFootnoteDefinition(line);
/**
 * 1行で完結するブロックか（見出し・水平線・脚注定義）。
 * 脚注定義は専用ノードを持たず段落テキストとして保持されるため、連続する定義行を
 * 1 段落にまとめてハードブレイクで繋ぐと保存時に行末 `\` が残る。
 * 行ごとに別段落とし、tight transition マーカーで元の改行（空行なし）を復元する。
 * インデントの無い継続行（lazy continuation）は別段落になる。保存結果は変わらないが、
 * 脚注ツールチップの定義文には含まれない。
 */
const isOneLineBlock = (line: string) => isHeading(line) || isHR(line) || isFootnoteDefinition(line);

/** ZWNJ を行末に付与する（強調末尾はスペースを挟む） */
function appendMarker(line: string): string {
  if (/[*_]$/.test(line)) return line + " " + TIGHT_TRANSITION_MARKER;
  return line + TIGHT_TRANSITION_MARKER;
}

/** 同一ブロックの継続行ペアか判定する */
export function isSameBlockContinuation(cur: string, nxt: string): boolean {
  // バックスラッシュ改行（ハードブレイク）は同一ブロックの継続
  if (cur.endsWith("\\")) return true;
  // 同じ blockquote 内
  if (isBlockquoteStart(cur) && isBlockquoteStart(nxt)) return true;
  // 同一リスト内（同種のリストマーカー）
  if (isListStart(cur) && isListStart(nxt)) {
    const curOrd = /^\d+[.)]\s/.test(cur);
    const nxtOrd = /^\d+[.)]\s/.test(nxt);
    if (curOrd === nxtOrd) return true;
  }
  // インデント行は前ブロックの継続
  const curBlockRelated = isBlockStart(cur) || isIndented(cur);
  if (curBlockRelated && isIndented(nxt)) return true;
  return false;
}

/** 行ペアが tight transition（マーカー付与が必要）か判定する */
export function needsTightMark(cur: string, nxt: string): boolean {
  if (isOneLineBlock(cur)) return true;
  if (isBlockStart(nxt)) return true;
  const curBlockRelated = isBlockStart(cur) || isIndented(cur);
  return curBlockRelated && !isBlockStart(nxt) && !isIndented(nxt);
}

/**
 * ブロック間の tight transition（空行なし）を ZWNJ マーカーで記録する。
 * ProseMirror はブロック間を \n\n に正規化するため、元の \n を保持するために使用。
 * コードブロック外のテキストに対して呼び出すこと。
 */
function markTightBlockTransitions(text: string): string {
  const lines = text.split("\n");
  if (lines.length < 2) return text;

  const marked = [...lines];

  for (let i = 0; i < lines.length - 1; i++) {
    const cur = lines[i];
    const nxt = lines[i + 1];

    if (cur === "" || nxt === "") continue;
    if (isSameBlockContinuation(cur, nxt)) continue;
    if (!needsTightMark(cur, nxt)) continue;
    // 脚注定義行は markdown-it 上ではブロックでなくただのテキスト行のため、
    // マーカーだけでは段落が分かれない。空行を挟んで別段落にし、
    // restoreBlankLines（ZWNJ + \n\n → \n）で元の改行に戻す。
    const splitsParagraph = isFootnoteDefinition(cur) || isFootnoteDefinition(nxt);
    marked[i] = appendMarker(cur) + (splitsParagraph ? "\n" : "");
  }

  return marked.join("\n");
}

/**
 * 同一段落内の連続プレーンテキスト行にハードブレイク（\）を付加する。
 * CommonMark では連続行は1段落に結合されるが、元の改行を保持するためバックスラッシュを追加する。
 * コードブロック外のテキストに対して markTightBlockTransitions の後に呼び出すこと。
 */
/** ハードブレイク付加をスキップすべき行ペアか判定する */
export function shouldSkipHardBreak(cur: string, nxt: string): boolean {
  // 空行
  if (cur === "" || nxt === "") return true;
  // 既にハードブレイクがある行
  if (cur.endsWith("\\") || cur.endsWith("  ")) return true;
  // tight transition マーカー付きの行（別ブロック遷移として処理済み）
  if (cur.endsWith(TIGHT_TRANSITION_MARKER) || cur.endsWith(" " + TIGHT_TRANSITION_MARKER)) return true;
  // ブロック要素
  if (isHeading(cur) || isHR(cur)) return true;
  if (isListStart(cur) || isListStart(nxt)) return true;
  if (isBlockquoteStart(cur) || isBlockquoteStart(nxt)) return true;
  // マークダウンテーブル行
  if (isTableRow(cur) || isTableRow(nxt)) return true;
  // HTML タグ行
  if (cur.startsWith("<") || nxt.startsWith("<") || cur.startsWith("</") || nxt.startsWith("</")) return true;
  return false;
}

function addHardBreaksToConsecutiveLines(text: string): string {
  const lines = text.split("\n");
  if (lines.length < 2) return text;

  const result = [...lines];
  for (let i = 0; i < lines.length - 1; i++) {
    const cur = lines[i];
    const nxt = lines[i + 1];

    if (shouldSkipHardBreak(cur, nxt)) continue;
    // タブ区切りデータ（スプレッドシートからのコピー等）は <br> を付加
    if (cur.includes("\t") || nxt.includes("\t")) {
      result[i] = cur + "<br>";
      continue;
    }
    if (isBlockStart(nxt)) continue;
    // インデント行（リスト継続等）はスキップ
    if (isIndented(cur) || isIndented(nxt)) continue;

    // 両方がプレーンテキスト → ハードブレイクを付加
    result[i] = cur + "\\";
  }

  return result.join("\n");
}

/**
 * テーブル行内のコードスパンに含まれるパイプ `|` を `&#124;` にエスケープする。
 * tiptap-markdown がコードスパン認識前にパイプでセル分割するのを防ぐ。
 */
export function escapeTableCodeSpanPipes(md: string): string {
  return md.replaceAll(/^(\|.+\|)$/gm, (line) => {
    return line.replaceAll(/(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g, (m, ticks: string, content: string) => {
      if (!content.includes("|")) return m;
      return ticks + content.replaceAll(/(?<!\\)\|/g, String.raw`\|`) + ticks;
    });
  });
}

/** コードスパン内の閉じバッククォートを探す。見つからなければ -1 を返す */
export function findClosingTicks(text: string, openTicks: string, tickCount: number, from: number): number {
  let searchFrom = from;
  while (searchFrom < text.length) {
    const closePos = text.indexOf(openTicks, searchFrom);
    if (closePos === -1) return -1;
    const before = closePos > 0 ? text[closePos - 1] : "";
    const after = closePos + tickCount < text.length ? text[closePos + tickCount] : "";
    if (before !== "`" && after !== "`") return closePos;
    searchFrom = closePos + 1;
  }
  return -1;
}

/** インラインコードスパンをプレースホルダに退避し、退避リストを返す */
export function protectInlineCodeSpans(text: string): { result: string; codes: string[] } {
  const codes: string[] = [];
  let out = "";
  let j = 0;
  while (j < text.length) {
    if (text[j] !== "`") { out += text[j]; j++; continue; }
    const tickStart = j;
    while (j < text.length && text[j] === "`") j++;
    const tickCount = j - tickStart;
    const openTicks = "`".repeat(tickCount);
    const closePos = findClosingTicks(text, openTicks, tickCount, j);
    if (closePos === -1) { out += openTicks; continue; }
    const fullCode = text.slice(tickStart, closePos + tickCount);
    codes.push(fullCode);
    out += `\uE000IC${codes.length - 1}\uE000`;
    j = closePos + tickCount;
  }
  return { result: out, codes };
}

/** DOMPurify から保護するためにタグをプレースホルダに退避する汎用関数 */
export function protectSpans(text: string, pattern: RegExp, prefix: string): { result: string; spans: string[] } {
  const spans: string[] = [];
  const result = text.replace(pattern, (m) => {
    spans.push(m);
    return `\uE000${prefix}${spans.length - 1}\uE000`;
  });
  return { result, spans };
}

/** プレースホルダを元のスパンに復元する */
export function restoreSpans(text: string, prefix: string, spans: string[]): string {
  return text.replaceAll(new RegExp(`\uE000${prefix}(\\d+)\uE000`, "g"), (_, i) => spans[Number(i)]);
}

/**
 * マークダウン文字列中のHTMLをサニタイズする。
 * 許可リスト外のタグは除去し、テキスト内容は保持する。
 * コードブロック（```...```）内はサニタイズ対象外とし、
 * DOMPurify による &gt; 等のエスケープを防ぐ。
 */
/**
 * 本文が元から持つ退避用の目印（U+E000）を、別の並びへ逃がす。
 * 逃がさないと、目印と同じ並びの本文が、復元のときに別の文字へ変わる。
 */
function escapeOriginalMarks(text: string): string {
  if (!/[\uE000\uE001]/.test(text)) return text;
  return text.replaceAll(/[\uE000\uE001]/g, (c) => (c === "\uE000" ? "\uE001B" : "\uE001A"));
}

function restoreOriginalMarks(text: string): string {
  if (!text.includes("\uE001")) return text;
  return text.replaceAll(/\uE001([AB])/g, (_, kind: string) => (kind === "B" ? "\uE000" : "\uE001"));
}

/** 最後の空行より後ろに、タグの始まりになり得る `<` があるか */
function endsInsideHtmlLikeRun(text: string): boolean {
  const lastBlank = text.lastIndexOf("\n\n", text.length - 2);
  return /<[A-Za-z/!?]/.test(text.slice(lastBlank + 1));
}

/**
 * フェンスの直前の本文を、空行でフェンスから切り離す。
 * markdown-it は、タグで始まる HTML ブロックを空行まで続ける。直後にフェンスがあると、
 * その中身をコードでなく生の HTML として読むため、サニタイズしていない中身が HTML になる。
 */
function separateHtmlFromFences(parts: string[]): string[] {
  return parts.map((part, i) => {
    const next = parts[i + 1];
    if (next === undefined || isFencedCodePart(part) || !isFencedCodePart(next)) return part;
    if (!part.endsWith("\n") || part.endsWith("\n\n") || !endsInsideHtmlLikeRun(part)) return part;
    return part + "\n";
  });
}

/** `<hr` で始まる行。Markdown のパーサは、ここから空行までを HTML ブロックとして読む */
const HTML_BLOCK_START_RE = /^ {0,3}<hr(?=[\s/>]|$)/i;
/**
 * タグ 1 つだけの行。段落の途中でなければ、同じくここから空行までが HTML ブロックになる。
 * 名前の直後が空白・`/`・`>` のものに限る（`<https://…>` のオートリンクはタグではない）。
 */
const LONE_TAG_LINE_RE = /^ {0,3}<\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t][^<>]*)?\/?>[ \t]*$/;
/**
 * 段落の続きと見てよい行。タグ 1 つだけの行は、段落の途中では HTML ブロックを始めない。
 * 見出し・リスト・引用・表などの記号や数字で始まる行は、段落でないかもしれないので含めない。
 */
const PLAIN_PARAGRAPH_LINE_RE = /^ {0,3}[^\s#>\-*+=_|<`~\d\\[!:]/;

function startsHtmlBlock(lines: readonly string[], i: number): boolean {
  if (HTML_BLOCK_START_RE.test(lines[i])) return true;
  if (!LONE_TAG_LINE_RE.test(lines[i])) return false;
  return i === 0 || !PLAIN_PARAGRAPH_LINE_RE.test(lines[i - 1]);
}

/**
 * サニタイズ後の本文のうち、HTML ブロックとして読まれる範囲を、インラインコードを保護せずに
 * サニタイズし直す。HTML ブロックの中ではバッククォートがコードにならないので、保護した中身が
 * そのまま HTML になる。サニタイズ後に判定するのは、取り除かれたタグの後ろに残ったタグが
 * ブロックの始まりになるため。
 */
function resanitizeHtmlBlocks(text: string): string {
  if (!text.includes("`") || !text.includes("<")) return text;
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!startsHtmlBlock(lines, i)) {
      out.push(lines[i]);
      i++;
      continue;
    }
    let end = i;
    while (end + 1 < lines.length && lines[end + 1].trim() !== "") end++;
    const block = lines.slice(i, end + 1).join("\n");
    out.push(block.includes("`") ? sanitizeNonCodePart(block, false) : block);
    i = end + 1;
  }
  return out.join("\n");
}

/** 非コード部分をサニタイズする */
function sanitizeNonCodePart(part: string, protectInlineCode = true): string {
  // DOMPurify は前後の改行を除去するため、退避して復元する
  let leadingNL = "";
  for (let i = 0; i < part.length && part[i] === "\n"; i++) leadingNL += "\n";
  let trailingNL = "";
  for (let i = part.length - 1; i >= 0 && part[i] === "\n"; i--) trailingNL += "\n";
  let inner = part.slice(leadingNL.length, part.length - (trailingNL.length || 0));
  if (!inner) return part;

  // 退避の目印を足す前に、本文が元から持つ同じ文字を逃がす
  inner = escapeOriginalMarks(inner);

  // インラインコードを保護
  const { result: withoutCode, codes: inlineCodes } = protectInlineCode
    ? protectInlineCodeSpans(inner)
    : { result: inner, codes: [] };
  inner = withoutCode;

  // 各種 HTML スパンをプレースホルダに退避
  const math = protectSpans(inner, /<span data-math-inline="[^"]*"><\/span>/g, "MATH");
  inner = math.result;
  const fn = protectSpans(inner, /<sup data-footnote-ref="[^"]*">[^<]*<\/sup>/g, "FN");
  inner = fn.result;
  const adm = protectSpans(inner, /<blockquote data-admonition-type="[^"]*">[^<]*(?:<(?!\/blockquote>)[^<]*)*<\/blockquote>/g, "ADM");
  inner = adm.result;
  const cmt = protectSpans(inner, /<span data-comment-id="[^"]*">[^<]*(?:<(?!\/span>)[^<]*)*<\/span>/g, "CMT");
  inner = cmt.result;
  const cmtp = protectSpans(inner, /<span data-comment-point="[^"]*"><\/span>/g, "CMTP");
  inner = cmtp.result;
  // CommonMark の山括弧オートリンク（<https://...> 等）を退避する。
  // DOMPurify は HTML パーサのためこの構文を <a> タグとして認識できず、
  // 不正なタグとして丸ごと消費して削除してしまう（ALLOWED_TAGS に a を足しても直らない）。
  const autolink = protectSpans(inner, /<[a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>\x00-\x1F]*>/g, "AL");
  inner = autolink.result;

  // DOM も注入 window も無い環境では素通しする
  const activePurifier = resolvePurifier();
  if (!activePurifier) return part;

  // 完結したタグだけを DOMPurify へ渡す。DOMPurify が返した実体参照は戻さない
  // （中身を文字として残す要素の `&lt;img …&gt;` が、本物のタグになるため）。
  let sanitized = activePurifier.sanitize(protectLiteralText(inner), {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    KEEP_CONTENT: true,
  });

  // プレースホルダを復元
  sanitized = restoreSpans(sanitized, "MATH", math.spans);
  sanitized = restoreSpans(sanitized, "ADM", adm.spans);
  sanitized = restoreSpans(sanitized, "FN", fn.spans);
  sanitized = restoreSpans(sanitized, "CMTP", cmtp.spans);
  sanitized = restoreSpans(sanitized, "CMT", cmt.spans);
  sanitized = restoreSpans(sanitized, "AL", autolink.spans);
  sanitized = restoreSpans(sanitized, "IC", inlineCodes);
  return leadingNL + restoreOriginalMarks(restoreLiteralText(sanitized)) + trailingNL;
}

export function sanitizeMarkdown(md: string): string {
  md = normalizeLineEndings(md);
  // フェンスの内外を読む処理より前に、読み方が分かれるフェンスを 1 つの読み方へそろえる
  md = disambiguateIndentedFences(md);
  md = preprocessMathBlock(md);
  md = escapeTableCodeSpanPipes(md);
  md = preprocessFootnoteRefs(md);
  md = preprocessComments(md);
  const parts = splitByCodeBlocks(md).map((part) =>
    isFencedCodePart(part) ? part : resanitizeHtmlBlocks(sanitizeNonCodePart(part)),
  );
  return separateHtmlFromFences(parts).join("");
}

/**
 * 連続する空行（3つ以上の改行）を ZWSP マーカー段落に変換して保持する。
 * markdown-it (CommonMark) は連続空行を1つに圧縮するため、
 * 余分な空行を ZWSP 段落として挿入し、パース後も空行数を維持する。
 * コードブロック内はそのまま保持する。
 */
export function preserveBlankLines(md: string): string {
  md = normalizeLineEndings(md);
  const parts = splitByCodeBlocks(md);
  // NOTE: ProseMirror はブロック間を \n\n に正規化し、
  // 連続段落行をソフトブレーク（スペース結合）にする。これは仕様として許容する。

  // 1. 非コード部分: tight transition マーキング + ZWSP 処理
  const processed = parts.map((part) => {
    if (isFencedCodePart(part)) return part;
    // テーブルセル内のバックスラッシュ改行を <br> に変換する。
    // GFM テーブルは \+改行 をセル内改行として扱わないため、
    // <br> に変換して tiptap がセル内改行として認識できるようにする。
    part = part.replaceAll(/^(\|.+)\\\n(?!\|)(.+\|)$/gm, "$1<br>$2");
    // blockquote 内の空行区切り（> のみの行）の後に > ** が続く場合、
    // tiptap-markdown が段落をマージする不具合がある。
    // 空行区切りを二重改行に変換して別ブロックとして解析させ、
    // tiptap が blockquote ノードを結合する挙動を利用して元に戻す。
    part = part.replaceAll(/^(>[ \t]*)\n(> \*\*)/gm, "$1\n\n$2");
    part = markTightBlockTransitions(part);
    part = addHardBreaksToConsecutiveLines(part);
    // Admonition blockquote 間の余分な空行を正規化（シリアライザの出力で \n\n\n になる場合がある）
    part = part.replaceAll(/(<\/blockquote>)\n{3,}/g, "$1\n\n");
    return part.replaceAll(/\n{3,}/g, (match) => {
      const extra = match.length - 2;
      return "\n\n" + `${BLANK_LINE_MARKER}\n\n`.repeat(extra);
    });
  });

  // 2. コードフェンス境界の tight transition
  for (let j = 0; j < processed.length - 1; j++) {
    const cur = processed[j];
    const nxt = processed[j + 1];
    const curIsCode = isFencedCodePart(cur);
    const nxtIsCode = isFencedCodePart(nxt);
    // リスト項目の中のフェンスには目印を付けない。後ろの行の頭に付けると、次の項目が
    // リストの記号で始まらなくなり、リストの外の段落になる。
    if (isIndentedFencedCodePart(cur) || isIndentedFencedCodePart(nxt)) continue;

    // 非コード → コード: フェンス前が \n（空行なし）ならマーク
    if (!curIsCode && nxtIsCode && cur.endsWith("\n") && !cur.endsWith("\n\n")) {
      const trimmed = cur.slice(0, -1);
      const lastLine = trimmed.slice(trimmed.lastIndexOf("\n") + 1);
      if (lastLine !== "") {
        processed[j] = trimmed.slice(0, -lastLine.length) + appendMarker(lastLine) + "\n";
      }
    }
    // コード → 非コード: フェンス後が \n（空行なし）かつ実コンテンツありならマーク
    if (curIsCode && !nxtIsCode && nxt.startsWith("\n") && !nxt.startsWith("\n\n")) {
      const afterNl = nxt.slice(1);
      if (afterNl.trim() !== "") {
        processed[j + 1] = "\n" + TIGHT_TRANSITION_MARKER + afterNl;
      }
    }
  }

  return processed.join("");
}

/**
 * シリアライズされたマークダウンから ZWSP マーカーを除去し、
 * 元の空行を復元する。
 */
export function restoreBlankLines(md: string): string {
  const tight = TIGHT_TRANSITION_MARKER;
  // tight transition（強調末尾）: *|_ + space + マーカー + \n\n → *|_ + \n
  md = md.replaceAll(new RegExp(`([*_]) ${tight}\n\n`, "g"), "$1\n");
  // tight transition（通常）: マーカー + \n\n → \n
  md = md.replaceAll(`${tight}\n\n`, "\n");
  // tight transition（コードフェンス後）: \n\n + マーカー → \n
  md = md.replaceAll(`\n\n${tight}`, "\n");
  // 残ったマーカーを除去
  md = md.replaceAll(tight, "");
  // 空行マーカーの段落を除去して元の空行を復元し、段落に残ったマーカーも除去する
  return md.replaceAll(`${BLANK_LINE_MARKER}\n`, "").replaceAll(BLANK_LINE_MARKER, "");
}

/**
 * 1行内のインラインコードスパンのバッククォート区切りを最小限に正規化する。
 * tiptap-markdown シリアライザはテーブルセル内でコンテンツ内のバッククォートを見て
 * 区切り数を増やすが、CommonMark 仕様では同数のバッククォートのみが
 * 閉じ区切りとなるため、より少ない区切りで安全にデリミットできる場合がある。
 */
/** content 内のバッククォート連続長の集合を返す */
function collectTickRuns(content: string): Set<number> {
  const runs = new Set<number>();
  let r = 0;
  for (const ch of content) {
    if (ch === "`") {
      r++;
    } else {
      if (r > 0) { runs.add(r); }
      r = 0;
    }
  }
  if (r > 0) runs.add(r);
  return runs;
}

export function normalizeCodeSpanDelimitersInLine(line: string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") { out += line[i]; i++; continue; }
    const tickStart = i;
    while (i < line.length && line[i] === "`") i++;
    const tickCount = i - tickStart;
    const openTicks = "`".repeat(tickCount);
    const closePos = findClosingTicks(line, openTicks, tickCount, i);
    if (closePos === -1) { out += openTicks; continue; }
    const content = line.slice(i, closePos);
    const runs = collectTickRuns(content);
    let minTicks = 1;
    while (runs.has(minTicks)) minTicks++;
    out += "`".repeat(minTicks) + content + "`".repeat(minTicks);
    i = closePos + tickCount;
  }
  return out;
}
