import { normalizeLineEndings } from "./lineEndings";

interface FenceOpener {
  readonly char: "`" | "~";
  readonly length: number;
}

const FENCE_OPENER_RE = /^(`{3,}|~{3,})([^\n]*)$/;
const MAX_CLOSER_INDENT = 3;

/**
 * 行がコードフェンスの始まりなら、その文字種と長さを返す。
 *
 * 字下げのあるフェンスは始まりとみなさない。リスト項目の中のフェンスは、項目が終わると
 * markdown-it の側で閉じる。こちらが閉じたことに気づかずコードとして素通しすると、
 * 後ろの HTML がサニタイズされずに残るため。
 */
function parseFenceOpener(line: string): FenceOpener | null {
  const m = FENCE_OPENER_RE.exec(line);
  if (!m) return null;
  const char = m[1].startsWith("`") ? "`" : "~";
  // バッククォートのフェンスは、情報文字列にバッククォートを含められない（CommonMark）
  if (char === "`" && m[2].includes("`")) return null;
  return { char, length: m[1].length };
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
