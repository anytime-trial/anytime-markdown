/**
 * HTML サニタイザへ渡す前に、マークダウンの平文を退避する。
 *
 * サニタイザは HTML パーサなので、平文の `a<b` を閉じないタグとして読み、後ろの文章を捨てる。
 * また `&lt;` を文字へ戻して返すため、返ってきた文字列の実体参照を一律に戻すと、
 * 文字として書かれたタグが本物のタグになる。
 * そこで、タグとして完結している `<…>` だけをサニタイザへ渡し、それ以外の `<` `>` `&` を
 * 目印へ置き換える。サニタイザが返した実体参照は戻さない。
 */

const MARK = "\uE000";
const LT = `${MARK}L${MARK}`;
const GT = `${MARK}G${MARK}`;
const AMP = `${MARK}A${MARK}`;
const NBSP = `${MARK}N${MARK}`;

/**
 * サニタイザが中身ごと捨てる要素（DOMPurify の既定の FORBID_CONTENTS）のうち、中身を文字として
 * 読む要素。最初の閉じタグで必ず閉じるので、後ろに閉じタグがあればサニタイザへ渡し、
 * 中身ごと取り除かせる。閉じタグが無ければ文書の終わりまでを取り込むので、渡さない。
 */
const RAW_TEXT_TAGS = new Set(["iframe", "noembed", "noframes", "script", "style", "title", "xmp"]);
/**
 * 同じく中身ごと捨てられる要素のうち、入れ子やコメントを持てる要素と、閉じタグを持てない
 * plaintext。閉じタグとの対応を取り違えると後ろの文章が消えるので、開始タグをサニタイザへ
 * 渡さず、常に文字として残す（`<` は `&lt;` になり、タグとしては働かない）。
 */
const ALWAYS_LITERAL_TAGS = new Set([
  "annotation-xml", "audio", "colgroup", "desc", "foreignobject", "head", "math", "mi", "mn",
  "mo", "ms", "mtext", "noscript", "plaintext", "selectedcontent", "svg", "template", "thead",
  "video",
]);

const isAsciiLetter = (c: string | undefined) => c !== undefined && /[A-Za-z]/.test(c);
const isTagNameChar = (c: string | undefined) => c !== undefined && /[A-Za-z0-9-]/.test(c);
const isAttrNameStart = (c: string | undefined) => c !== undefined && /[A-Za-z_:]/.test(c);
const isAttrNameChar = (c: string | undefined) => c !== undefined && /[A-Za-z0-9_.:-]/.test(c);
const isHtmlSpace = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\f" || c === "\r";
const isUnquotedValueChar = (c: string | undefined) => c !== undefined && !isHtmlSpace(c) && !"\"'=<>`".includes(c);

interface SearchMemo {
  from: number;
  at: number;
}

/** 完結したタグ（CommonMark のインライン HTML の文法）を探す。走査は全体で線形に収まる */
class TagScanner {
  private readonly searches = new Map<string, SearchMemo>();
  private readonly lastCloseTag = new Map<string, number>();

  constructor(private readonly text: string) {}

  /** i 位置の `<` から始まる完結したタグの終わり（排他的）を返す。タグでなければ -1 */
  matchTagEnd(i: number): number {
    const next = this.text[i + 1];
    if (next === "!" || next === "?") return this.matchDeclarationEnd(i);
    if (next === "/") return this.matchCloseTagEnd(i);
    if (isAsciiLetter(next)) return this.matchOpenTagEnd(i);
    return -1;
  }

  /** 前に探した結果を使い回し、同じ範囲を繰り返し走査しない */
  private find(needle: string, from: number): number {
    const memo = this.searches.get(needle);
    if (memo && from >= memo.from && (memo.at === -1 || memo.at >= from)) return memo.at;
    const at = this.text.indexOf(needle, from);
    this.searches.set(needle, { from, at });
    return at;
  }

  private matchDeclarationEnd(i: number): number {
    const t = this.text;
    if (t.startsWith("<!--", i)) {
      // HTML パーサは `<!-->` と `<!--->` を空のコメントとして閉じる
      if (t.startsWith("<!-->", i)) return i + 5;
      if (t.startsWith("<!--->", i)) return i + 6;
      const close = this.find("-->", i + 4);
      return close === -1 ? -1 : close + 3;
    }
    const close = this.find(">", i + 2);
    return close === -1 ? -1 : close + 1;
  }

  private skipSpaces(p: number): number {
    while (isHtmlSpace(this.text[p])) p++;
    return p;
  }

  private skipTagName(p: number): number {
    while (isTagNameChar(this.text[p])) p++;
    return p;
  }

  private matchCloseTagEnd(i: number): number {
    if (!isAsciiLetter(this.text[i + 2])) return -1;
    const p = this.skipSpaces(this.skipTagName(i + 2));
    return this.text[p] === ">" ? p + 1 : -1;
  }

  private matchOpenTagEnd(i: number): number {
    const nameEnd = this.skipTagName(i + 1);
    const end = this.matchAttributesEnd(nameEnd);
    if (end === -1) return -1;
    const name = this.text.slice(i + 1, nameEnd).toLowerCase();
    if (ALWAYS_LITERAL_TAGS.has(name)) return -1;
    if (RAW_TEXT_TAGS.has(name) && !this.hasCloseTagAfter(name, end)) return -1;
    return end;
  }

  /** タグ名の直後から属性を読み進め、タグの終わり（排他的）を返す。文法に合わなければ -1 */
  private matchAttributesEnd(p: number): number {
    const t = this.text;
    for (;;) {
      const afterSpaces = this.skipSpaces(p);
      if (t[afterSpaces] === ">") return afterSpaces + 1;
      if (t[afterSpaces] === "/" && t[afterSpaces + 1] === ">") return afterSpaces + 2;
      // 属性の前には空白が要る
      if (afterSpaces === p || !isAttrNameStart(t[afterSpaces])) return -1;
      p = afterSpaces + 1;
      while (isAttrNameChar(t[p])) p++;
      const equals = this.skipSpaces(p);
      if (t[equals] !== "=") continue;
      p = this.matchAttributeValueEnd(this.skipSpaces(equals + 1));
      if (p === -1) return -1;
    }
  }

  private matchAttributeValueEnd(p: number): number {
    const quote = this.text[p];
    if (quote === '"' || quote === "'") {
      const close = this.find(quote, p + 1);
      return close === -1 ? -1 : close + 1;
    }
    const start = p;
    while (isUnquotedValueChar(this.text[p])) p++;
    return p === start ? -1 : p;
  }

  private hasCloseTagAfter(name: string, from: number): boolean {
    let last = this.lastCloseTag.get(name);
    if (last === undefined) {
      last = -1;
      // name は RAW_TEXT_TAGS の固定値で、利用者の入力から正規表現を作らない。
      // HTML パーサは、名前の直後が空白・`/`・`>` のときだけ閉じタグとして読む
      for (const m of this.text.matchAll(new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, "gi"))) last = m.index;
      this.lastCloseTag.set(name, last);
    }
    return last >= from && this.find(">", last) !== -1;
  }
}

/**
 * 完結したタグ以外の `<` `>` `&` と NBSP を目印へ置き換える。
 * 閉じないタグ、文法に合わないタグ、サニタイザが後ろの文章ごと捨て得る要素の `<` も目印になる。
 */
export function protectLiteralText(text: string): string {
  if (!/[<>&\u00A0]/.test(text)) return text;
  const scanner = new TagScanner(text);
  let out = "";
  let i = 0;
  let copiedTo = 0;
  const flush = (to: number, replacement: string) => {
    out += text.slice(copiedTo, to) + replacement;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "<") {
      const end = scanner.matchTagEnd(i);
      if (end !== -1) {
        i = end;
        continue;
      }
      flush(i, LT);
    } else if (c === ">") {
      flush(i, GT);
    } else if (c === "&") {
      flush(i, AMP);
    } else if (c === "\u00A0") {
      flush(i, NBSP);
    } else {
      i++;
      continue;
    }
    i++;
    copiedTo = i;
  }
  return out + text.slice(copiedTo);
}

const SIMPLE_MARKS: Readonly<Record<string, string>> = { G: ">", A: "&", N: "\u00A0" };
const SIMPLE_MARK_RE = new RegExp(`${MARK}([GAN])${MARK}`, "g");
/** 後ろにタグの始まりになり得る文字が続く `<` */
const TAG_LIKE_LT_RE = new RegExp(`${LT}(?=[A-Za-z/!?])`, "g");

/**
 * {@link protectLiteralText} の目印を元の文字へ戻す。ほかの退避をすべて戻した後、最後に呼ぶ。
 *
 * `<` は、後ろに英字・`/`・`!`・`?` が続く場合だけ `&lt;` で戻す。
 * サニタイザがタグを取り除いた結果、`<` と後ろの文字がつながってタグになるのを防ぐため。
 * 例: `<<b>img src=x onerror=…>` は、`<b>` が消えると `<img …>` になる。
 */
export function restoreLiteralText(text: string): string {
  if (!text.includes(MARK)) return text;
  return text
    .replaceAll(SIMPLE_MARK_RE, (_, kind: string) => SIMPLE_MARKS[kind])
    .replaceAll(TAG_LIKE_LT_RE, "&lt;")
    .replaceAll(LT, "<");
}
