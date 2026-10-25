import path from 'node:path';

/**
 * 末尾の区切りを除く。ルート（`/`・`C:\`・`\\server\share\`）は残す。
 * win32 では `/` と `\` の両方を区切りとみなす。
 */
export function trimTrailingSeparators(value: string, platform: NodeJS.Platform = process.platform): string {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const rootLength = pathApi.parse(value).root.length;
  let end = value.length;
  while (end > rootLength && (value[end - 1] === '/' || (platform === 'win32' && value[end - 1] === '\\'))) {
    end--;
  }
  return value.slice(0, end);
}

/**
 * child が parent と同一か、その配下のパスか。
 *
 * win32 では `/` と `\` を同一視し、大文字小文字を区別しない。VS Code の `fsPath` は
 * ドライブ文字を小文字（`c:\`）で返し、Codex や realpath は大文字（`C:\`）で返すため、
 * 文字列の前方一致では同じディレクトリを別物と判定してしまう。
 * 区切り境界で判定するので `C:\repo` は `C:\repo-other` を含まない。
 * Git Bash 形式（`/c/repo`）は Windows 形式（`C:\repo`）と同一視しない。変換は呼び出し側の責務。
 * `platform` を引数で受けるのは、ホスト OS に関係なく win32 の判定を試せるようにするため。
 */
export function isWithinDir(child: string, parent: string, platform: NodeJS.Platform = process.platform): boolean {
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const normalize = (value: string): string => {
    const trimmed = trimTrailingSeparators(pathApi.normalize(value), platform);
    return platform === 'win32' ? trimmed.toLowerCase() : trimmed;
  };
  const normalizedChild = normalize(child);
  const normalizedParent = normalize(parent);
  const separator = pathApi.sep;
  return normalizedChild === normalizedParent ||
    normalizedChild.startsWith(normalizedParent.endsWith(separator) ? normalizedParent : `${normalizedParent}${separator}`);
}
