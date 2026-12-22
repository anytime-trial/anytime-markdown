/** git ルートの一覧から前後の空白・空の要素・重複を除く。先頭は主リポジトリとして扱われるため、順序を保つ。 */
export function normalizeGitRoots(roots: readonly string[]): string[] {
  return [...new Set(roots.map((root) => root.trim()).filter((root) => root !== ''))];
}
