import { trimEndChar } from './trimChars';

/**
 * md ファイルの key から画像パス解決用の baseDir を算出する。
 * 例: "docs/guide/index.md" → "docs/guide/"
 *     "docs/flat-file.md"   → "docs/"
 */
export function getBaseDir(key: string): string {
  const lastSlash = key.lastIndexOf('/');
  return lastSlash >= 0 ? key.slice(0, lastSlash + 1) : '';
}

/** `.` と `..` を畳んだキーを返す。最上位より上へ出る場合は null。 */
function normalizeKey(path: string): string | null {
  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(segment);
  }
  return out.join('/');
}

/**
 * 単一の画像URLを解決する。
 * - 絶対URL / data URL / アンカー / ルート相対・プロトコル相対 → そのまま返す
 * - 相対パス + CloudFront設定あり → CDN URL
 * - 相対パス + CloudFront未設定 → /api/docs/image?key=... URL
 * - 文書の置き場より上へ出る相対パス → そのまま返す
 */
export function resolveImageUrl(
  src: string,
  baseDir: string,
  cloudfrontUrl: string,
): string {
  // ルート相対（/a.png）はブラウザと同じくサイトのパスとして扱い、バケットのキーにしない
  if (/^(https?:\/\/|data:|#|\/)/.test(src)) return src;

  const imageKey = normalizeKey(baseDir + src);
  if (imageKey === null || imageKey === '') return src;

  if (cloudfrontUrl) {
    const base = trimEndChar(cloudfrontUrl, '/');
    return `${base}/${imageKey}`;
  }

  return `/api/docs/image?key=${encodeURIComponent(imageKey)}`;
}

/** `![alt](dest "title")` の括弧内を宛先と残り（title）に分ける。 */
function splitDestination(inner: string): { dest: string; rest: string; angled: boolean } {
  if (inner.startsWith('<')) {
    const close = inner.indexOf('>');
    if (close > 0) return { dest: inner.slice(1, close), rest: inner.slice(close + 1), angled: true };
  }
  const match = /^(\S+)([\s\S]*)$/.exec(inner);
  if (!match) return { dest: inner, rest: '', angled: false };
  return { dest: match[1], rest: match[2], angled: false };
}

/**
 * Markdown テキスト内の画像相対パスを絶対URLに一括変換する。
 * 対象: ![alt](src "title") と <img src="src">
 */
export function transformMarkdownImageUrls(
  markdown: string,
  baseDir: string,
  cloudfrontUrl: string,
): string {
  // Markdown: ![alt](dest "title") — 宛先だけを置換し、title は残す
  let result = markdown.replaceAll(
    /(!\[[^\]]*\]\()([^)]+)(\))/g,
    (_match, prefix: string, inner: string, suffix: string) => {
      const { dest, rest, angled } = splitDestination(inner);
      const resolved = resolveImageUrl(dest, baseDir, cloudfrontUrl);
      return prefix + (angled ? `<${resolved}>` : resolved) + rest + suffix;
    },
  );

  // HTML: <img src="src"> — src 属性のみ置換（ダブルクオート・シングルクオート両対応）
  result = result.replaceAll(
    /(<img\s[^>]*src=)(["'])([^"']+)\2/g,
    (_match, prefix, quote, src) =>
      prefix + quote + resolveImageUrl(src, baseDir, cloudfrontUrl) + quote,
  );

  return result;
}
