import type { Ignore } from 'ignore';

/** ファイル名パターンではなく __tests__/ ディレクトリそのものの除外を判定する。 */
export function isTestDirectoryExcluded(exclude: Ignore): boolean {
  return exclude.ignores('__tests__/');
}
