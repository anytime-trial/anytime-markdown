declare function acquireVsCodeApi(): { postMessage: (msg: unknown) => void };

let _api: ReturnType<typeof acquireVsCodeApi> | null = null;

export function getVscodeApi() {
  if (!_api) {
    _api = acquireVsCodeApi();
  }
  return _api;
}

let _revision = 0;

/** 拡張から受け取った本文の世代を覚える。 */
export function setDocumentRevision(revision: number): void {
  _revision = revision;
}

/** 編集を拡張へ送る。どの世代の本文を編集したかを添え、古い画面の編集を拡張側で見分けられるようにする。 */
export function postEdit(edit: { workbook: unknown } | { snapshot: unknown } | { text: string }): void {
  getVscodeApi().postMessage({ type: 'edit', revision: _revision, ...edit });
}
