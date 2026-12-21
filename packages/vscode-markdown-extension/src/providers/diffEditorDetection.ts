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
