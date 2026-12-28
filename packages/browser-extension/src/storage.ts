/** chrome.storage.local を Promise で扱う薄いラッパー（@types/chrome 非依存）。 */

export interface StorageArea {
  /** `null` は全件を返す。 */
  get(
    keys: string | string[] | null,
    callback: (items: Record<string, unknown>) => void,
  ): void;
  set(items: Record<string, unknown>, callback?: () => void): void;
  remove(keys: string | string[], callback?: () => void): void;
}

/** chrome.runtime.lastError（コールバックの中でだけ読める。拡張コンテキスト外では undefined）。 */
export function getRuntimeError(): { message?: string } | undefined {
  return (globalThis as { chrome?: { runtime?: { lastError?: { message?: string } } } })
    .chrome?.runtime?.lastError;
}

export function getItems(
  storage: StorageArea,
  keys: string | string[] | null,
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    storage.get(keys, (items) => {
      const err = getRuntimeError();
      if (err) console.warn(`[anytime-markdown] 保存領域の読み込みに失敗しました: ${err.message ?? "unknown error"}`);
      resolve(items ?? {});
    });
  });
}

/** 書き込めたら true。失敗（容量超過など）は理由をログに出して false を返す。 */
export function setItems(storage: StorageArea, items: Record<string, unknown>): Promise<boolean> {
  return new Promise((resolve) => {
    storage.set(items, () => {
      const err = getRuntimeError();
      if (err) console.warn(`[anytime-markdown] 保存に失敗しました: ${err.message ?? "unknown error"}`);
      resolve(!err);
    });
  });
}

export function removeItems(storage: StorageArea, keys: string[]): Promise<void> {
  if (keys.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    storage.remove(keys, () => {
      const err = getRuntimeError();
      if (err) console.warn(`[anytime-markdown] 古い下書きの削除に失敗しました: ${err.message ?? "unknown error"}`);
      resolve();
    });
  });
}
