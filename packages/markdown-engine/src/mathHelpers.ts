/**
 * Math (KaTeX) の Markdown 前処理・後処理ユーティリティ
 *
 * - preprocessMathBlock:  $$...$$ → ```math ... ``` (読み込み前処理)
 * - postprocessMathBlock: ```math ... ``` → $$...$$ (出力後処理)
 *
 * コードの内外は、サニタイズと同じ splitByCodeBlocks で判定する。独自に ``` の行を数えると、
 * `~~~` や長いフェンスの中で判定がずれ、コードの中身や後ろの数式を書き換える。
 */
import { isClosedFencedCodePart, isFencedCodePart, splitByCodeBlocks } from "./codeFences";

const MATH_FENCE_OPEN = "```math";
const MATH_FENCE_CLOSE = "```";
const MATH_DELIMITER = "$$";

/** コードの外の本文で、$$ の行の対を ```math のフェンスへ変える */
function convertMathDelimiters(text: string): string {
  if (!text.includes(MATH_DELIMITER)) return text;
  const result: string[] = [];
  let inMathBlock = false;
  for (const line of text.split("\n")) {
    // $$ 行の検出（前後の空白は許容）
    if (line.trim() !== MATH_DELIMITER) {
      result.push(line);
      continue;
    }
    result.push(inMathBlock ? MATH_FENCE_CLOSE : MATH_FENCE_OPEN);
    inMathBlock = !inMathBlock;
  }
  // $$ が閉じられていない（入力途中など）場合、開いた ```math フェンスを閉じる。
  // 閉じないと sanitizeMarkdown が数式本文を非コードとして扱い < > & が破損する。
  if (inMathBlock) {
    // 本文が改行で終わるときは、その改行の手前に置く。後ろに置くと、続くフェンスと 1 行につながる
    const at = result.at(-1) === "" ? result.length - 1 : result.length;
    result.splice(at, 0, MATH_FENCE_CLOSE);
  }
  return result.join("\n");
}

/**
 * $$...$$ ブロックを ```math コードフェンスに変換（読み込み前処理）
 *
 * - コードフェンス内の $$ はスキップ
 * - $$ だけの行をブロックの始まりと終わりとして認識
 */
export function preprocessMathBlock(md: string): string {
  if (!md.includes(MATH_DELIMITER)) return md;
  return splitByCodeBlocks(md)
    .map((part) => (isFencedCodePart(part) ? part : convertMathDelimiters(part)))
    .join("");
}

/** 行頭の ```math で始まるコードの部分を、$$ で囲んだ形へ変える */
function convertMathFence(part: string): string {
  const lines = part.split("\n");
  if (!/^```math\s*$/.test(lines[0])) return part;
  lines[0] = MATH_DELIMITER;
  if (isClosedFencedCodePart(part)) {
    lines[lines.length - 1] = MATH_DELIMITER;
  } else {
    // フェンスが閉じられていない場合、開いた $$ を閉じてラウンドトリップを保つ
    lines.push(MATH_DELIMITER);
  }
  return lines.join("\n");
}

/**
 * ```math コードフェンスを $$...$$ に変換（出力後処理）。
 * ほかのフェンスの中にある ```math は変えない。
 */
export function postprocessMathBlock(md: string): string {
  if (!md.includes(MATH_FENCE_OPEN)) return md;
  return splitByCodeBlocks(md)
    .map((part) => (isFencedCodePart(part) ? convertMathFence(part) : part))
    .join("");
}
