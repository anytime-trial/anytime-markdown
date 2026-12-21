function decodeOrOriginal(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseLinkHref(rawHref: string): { path: string; line: number | null; anchor: string | null } {
  // %23 を区切りと誤認しないよう、デコードより先に分離する。
  const hashIndex = rawHref.indexOf('#');
  const path = decodeOrOriginal(hashIndex < 0 ? rawHref : rawHref.slice(0, hashIndex));
  const anchor = hashIndex < 0 ? null : decodeOrOriginal(rawHref.slice(hashIndex + 1));
  const lineMatch = anchor === null ? null : /^L(\d+)$/.exec(anchor);
  if (lineMatch) {
    return { path, line: Math.max(0, Number.parseInt(lineMatch[1], 10) - 1), anchor: null };
  }
  return { path, line: null, anchor };
}
