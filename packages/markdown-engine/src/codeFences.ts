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

/**
 * opener の次の行から探し、コードの終わり（閉じフェンスの行末。無ければ文書の終わり）を返す。
 *
 * 字下げした開始フェンスは、それより字下げの浅い行の手前でもコードを終える。
 * リスト項目の中のフェンスは、項目が終わると markdown-it の側で閉じる。こちらだけがコードを
 * 続けると、後ろの HTML がサニタイズされずに残る。項目の外のフェンスでは中身の一部を
 * 本文として扱うことになるが、サニタイズされる側へ倒す。
 */
function findCodeEnd(md: string, openerLineEnd: number, opener: FenceOpener): number {
  const openerIndent = opener.indent ?? 0;
  let pos = openerLineEnd + 1;
  while (pos < md.length) {
    const eol = lineEndFrom(md, pos);
    const line = md.slice(pos, eol);
    if (isFenceCloser(line, opener)) return eol;
    if (indentWidth(line) < openerIndent) return pos - 1;
    pos = eol + 1;
  }
  return md.length;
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
  let length = 3;
  for (const run of content.matchAll(/`+/g)) {
    length = Math.max(length, run[0].length + 1);
  }
  return "`".repeat(length);
}
