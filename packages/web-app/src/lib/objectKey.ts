/**
 * S3 オブジェクトキーが許可した prefix の配下にあり、`.`・`..`・空のセグメントを含まないかを判定する。
 *
 * 部分文字列の `..` で拒否すると `a..b.png` のような正当なファイル名まで落ちるため、
 * セグメント単位で判定する。
 */
export function isKeyUnderPrefixes(key: string, prefixes: readonly string[]): boolean {
  if (key.includes('\0') || key.includes('\\')) return false;
  const prefix = prefixes.find((p) => p !== '' && key.startsWith(p));
  if (prefix === undefined) return false;
  const rest = key.slice(prefix.length);
  if (rest === '') return false;
  return rest.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}
