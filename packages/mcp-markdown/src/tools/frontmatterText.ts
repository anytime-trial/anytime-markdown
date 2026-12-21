/**
 * frontmatter の YAML テキストを行単位で編集する（update_frontmatter の書式保持経路）。
 *
 * 全体を解析して直列化し直すと、触らないキーまで書式が変わる（引用符なしの日付が ISO 時刻になる、
 * コメント・空行・フロー配列が消える）。set・removeKeys の対象キーの行範囲だけを置き換え、
 * それ以外の行はバイト単位で保つ。判定できない形なら null を返し、呼び出し元が全体の再生成へ戻る。
 */
import { stringifyMatter } from '@anytime-markdown/markdown-catalog';

/**
 * 対象キーの行だけを書き換えた文書を返す。frontmatter が無い・キーの範囲を判定できない場合は null。
 * 値の直列化は gray-matter と同じにするため stringifyMatter を使う。
 */
export function applyFrontmatterEdits(
  content: string,
  edits: { set: Record<string, unknown>; removeKeys: string[] },
): string | null {
  const lines = content.match(/(?:[^\n]*\n)|(?:[^\n]+$)/g) ?? [];
  const opening = lines[0];
  if (opening !== '---\n' && opening !== '---\r\n') return null;
  const newline = opening.slice(3);
  const closing = lines.findIndex((line, index) => index > 0 && /^---(?:\r?\n)?$/.test(line));
  if (closing < 0) return null;

  const ranges: { key: string; start: number; end: number }[] = [];
  const seen = new Set<string>();
  for (let index = 1; index < closing; index++) {
    const line = lines[index].replace(/\r?\n$/, '');
    if (/^(?:\s|#|$)/.test(line) || /^-(?:\s|$)/.test(line)) continue;
    const match = /^("[^"\\]*"|'(?:[^']|'')*'|[^\s"'#:][^:]*):(?:[ \t]|$)/.exec(line);
    if (!match) return null;
    const token = match[1];
    const key = token.startsWith('"') ? token.slice(1, -1)
      : token.startsWith("'") ? token.slice(1, -1).replace(/''/g, "'") : token.trimEnd();
    if (key.includes(':') || seen.has(key)) return null;
    seen.add(key);
    ranges.push({ key, start: index, end: closing });
  }

  for (let index = 0; index < ranges.length; index++) {
    const range = ranges[index];
    range.end = ranges[index + 1]?.start ?? closing;
    while (range.end > range.start + 1 && /^(?:[ \t]*|#[^\r\n]*)(?:\r?\n)?$/.test(lines[range.end - 1])) {
      range.end--;
    }
  }

  const removed = new Set(edits.removeKeys);
  const replacements = new Map<string, string>();
  for (const [key, value] of Object.entries(edits.set)) {
    if (removed.has(key)) continue;
    if (key.includes(':') || /[\r\n]/.test(key)) return null;
    const serialized = stringifyMatter('', { [key]: value });
    const yaml = /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(serialized)?.[1];
    if (yaml === undefined) return null;
    replacements.set(key, yaml.replace(/\r?\n/g, newline));
  }

  const output: string[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (!removed.has(range.key) && !replacements.has(range.key)) continue;
    output.push(...lines.slice(cursor, range.start));
    if (!removed.has(range.key)) output.push(replacements.get(range.key) ?? '');
    cursor = range.end;
  }
  output.push(...lines.slice(cursor, closing));
  for (const [key, yaml] of replacements) {
    if (!seen.has(key)) output.push(yaml);
  }
  output.push(...lines.slice(closing));
  return output.join('');
}
