const UNSAFE_IN_SCRIPT: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/**
 * `<script type="application/ld+json">` の中身として埋め込める JSON 文字列を返す。
 *
 * JSON.stringify は `<` をエスケープしないため、値に `</script>` があると要素が閉じて
 * 後ろが HTML として解釈される。JSON 文字列内の `\u003c` は同じ文字として読み戻せるので、
 * 意味を変えずに脱出だけを塞げる。
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (ch) => UNSAFE_IN_SCRIPT[ch] ?? ch);
}
