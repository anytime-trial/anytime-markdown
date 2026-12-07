export interface SourceSearchSegment {
  text: string;
  kind: "plain" | "match" | "current";
}

/** Search results are sorted, non-overlapping UTF-16 ranges, including newline offsets. */
export function sourceSearchHighlight(
  lines: readonly string[],
  results: readonly { from: number; to: number }[],
  currentIndex: number,
): SourceSearchSegment[][] {
  let offset = 0;
  let firstResult = 0;
  return lines.map((line) => {
    const end = offset + line.length;
    const segments: SourceSearchSegment[] = [];
    let cursor = 0;
    while (firstResult < results.length && results[firstResult].to <= offset) firstResult++;
    for (let i = firstResult; i < results.length && results[i].from < end; i++) {
      const from = Math.max(offset, results[i].from) - offset;
      const to = Math.min(end, results[i].to) - offset;
      if (to <= from) continue;
      if (from > cursor) segments.push({ text: line.slice(cursor, from), kind: "plain" });
      segments.push({ text: line.slice(from, to), kind: i === currentIndex ? "current" : "match" });
      cursor = to;
    }
    if (cursor < line.length || segments.length === 0) {
      segments.push({ text: line.slice(cursor), kind: "plain" });
    }
    offset = end + 1;
    return segments;
  });
}
