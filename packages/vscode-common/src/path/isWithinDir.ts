import path from 'node:path';

/**
 * child が parent と同一か、その配下のパスか。
 *
 * win32 では `/` と `\` を同一視し、大文字小文字を区別しない。VS Code の `fsPath` は
 * ドライブ文字を小文字（`c:\`）で返し、Codex や realpath は大文字（`C:\`）で返すため、
 * 文字列の前方一致では同じディレクトリを別物と判定してしまう。
 * 区切り境界で判定するので `C:\repo` は `C:\repo-other` を含まない。
 * `platform` を引数で受けるのは、ホスト OS に関係なく win32 の判定を試せるようにするため。
 */
export function isWithinDir(child: string, parent: string, platform: NodeJS.Platform = process.platform): boolean {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const normalize = (value: string): string => {
    const normalized = pathApi.normalize(value);
    const rootLength = pathApi.parse(normalized).root.length;
    let end = normalized.length;
    while (end > rootLength && (normalized[end - 1] === '/' || (platform === 'win32' && normalized[end - 1] === '\\'))) {
      end--;
    }
    const trimmed = normalized.slice(0, end);
    return platform === 'win32' ? trimmed.toLowerCase() : trimmed;
  };
  const normalizedChild = normalize(child);
  const normalizedParent = normalize(parent);
  const separator = pathApi.sep;
  return normalizedChild === normalizedParent ||
    normalizedChild.startsWith(normalizedParent.endsWith(separator) ? normalizedParent : `${normalizedParent}${separator}`);
}
