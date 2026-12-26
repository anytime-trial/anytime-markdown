import matter from 'gray-matter';

// gray-matter は `---js` / `---javascript` の frontmatter を eval する。読み込む文書は
// 信頼できない入力（他人のリポジトリの .md）を含むため、JavaScript エンジンは必ず無効にする。
function rejectJavaScript(): never {
  throw new Error('JavaScript frontmatter is not allowed');
}

const SAFE_OPTIONS = {
  engines: { javascript: { parse: rejectJavaScript, stringify: rejectJavaScript } },
};

/**
 * frontmatter を解析する。本リポジトリでは gray-matter を直接呼ばず、必ず本関数を使う。
 *
 * options を渡すと gray-matter の内部キャッシュも使われなくなる。キャッシュは解析前に登録されるため、
 * 壊れた frontmatter の 2 回目の解析が「空の data」で成功してしまう。
 *
 * @throws JavaScript の frontmatter、または構文エラーの場合
 */
export function parseMatter(content: string): matter.GrayMatterFile<string> {
  return matter(content, SAFE_OPTIONS);
}

/**
 * 本文の先頭へ frontmatter を付けた文書を返す。
 *
 * 本文を文字列で渡すと gray-matter が本文自体も frontmatter として解析する（`---js` なら eval する）ため、
 * 解析済みの形で渡す。
 */
export function stringifyMatter(body: string, data: Record<string, unknown>): string {
  return matter.stringify({ content: body }, data);
}
