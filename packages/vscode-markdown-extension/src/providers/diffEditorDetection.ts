export type TabInfo =
  | { kind: 'custom'; uri: string; viewType: string }
  | { kind: 'other' };

export function isDiffEditorSide(
  tabs: readonly TabInfo[],
  documentUri: string,
  viewType: string,
): boolean {
  // 差分の左右は独立したタブを持たないため、開いた時刻ではなく通常タブの有無で判定する。
  return !tabs.some(tab => tab.kind === 'custom'
    && tab.uri === documentUri && tab.viewType === viewType);
}

/**
 * 差分判定の省略の指定。文書ごとに 1 回だけ効く。
 *
 * provider で 1 つの真偽値を持つと、既に開いているタブへ比較を始めた時に消費されずに残り、
 * 次に開いた別の文書の差分判定を飛ばす。
 */
export class DiffDetectionSkips {
  private readonly documents = new Set<string>();

  request(documentUri: string): void {
    this.documents.add(documentUri);
  }

  /** 指定があれば取り消して true を返す。 */
  consume(documentUri: string): boolean {
    return this.documents.delete(documentUri);
  }

  cancel(documentUri: string): void {
    this.documents.delete(documentUri);
  }
}

/**
 * スクロールを配る相手。差分の左右（同じファイルを指す、差分の片側同士）だけに配る。
 * @param diffSidePaths 差分の片側と判定したパネルの URI から、ファイルのパスへの対応
 */
export function scrollSyncTargets(
  senderUri: string,
  diffSidePaths: ReadonlyMap<string, string>,
): string[] {
  const senderPath = diffSidePaths.get(senderUri);
  if (senderPath === undefined) { return []; }
  return [...diffSidePaths]
    .filter(([uri, filePath]) => uri !== senderUri && filePath === senderPath)
    .map(([uri]) => uri);
}
