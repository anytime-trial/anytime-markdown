/**
 * CRLF と単独の CR を LF にそろえる。
 *
 * 行単位の解析（"\n" での分割、行頭・行末の判定）は LF だけを前提にしている。
 * 行ごとに "\r" を許す形にしないのは、判定が散らばる箇所すべてに手当てが要り、
 * 足し忘れた 1 か所から同じ不具合が戻るため。入口で 1 度そろえる。
 */
export function normalizeLineEndings(text: string): string {
  if (!text.includes("\r")) return text;
  return text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}
