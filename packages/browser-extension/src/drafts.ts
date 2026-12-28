/**
 * 取り込んだ文書（Web ページ・Drive）の下書き。
 *
 * ツールバーから開くエディタの自動保存（1 件だけの共有領域）とは分け、文書ごとの ID で保存する。
 * 共有領域へ書くと、前回まで書いていた原稿が取り込んだ文書で置き換わる。
 */

/** 使用する chrome.storage.local の口だけを構造的に表す（@types/chrome 非依存）。 */
export interface StorageArea {
  /** `null` は全件を返す。 */
  get(
    keys: string | string[] | null,
    callback: (items: Record<string, unknown>) => void,
  ): void;
  set(items: Record<string, unknown>, callback?: () => void): void;
  remove(keys: string | string[], callback?: () => void): void;
}

const DRAFT_KEY_PREFIX = "anytime-markdown:draft:";
const DRAFT_PARAM = "draft";
/** 残す下書きの件数。chrome.storage.local の容量（10MB）を使い切らないため。 */
export const MAX_DRAFTS = 20;

interface Draft {
  readonly value: string;
  readonly updatedAt: number;
}

export function draftKey(id: string): string {
  return `${DRAFT_KEY_PREFIX}${id}`;
}

export function createDraft(value: string, now = Date.now()): Draft {
  return { value, updatedAt: now };
}

/** storage 由来の値から本文を取り出す。下書きでなければ null。 */
export function readDraftValue(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { value } = raw as Record<string, unknown>;
  return typeof value === "string" ? value : null;
}

/** 件数の上限を超えた古い下書きのキーを返す。`keepKey` は対象にしない。 */
export function staleDraftKeys(items: Record<string, unknown>, keepKey: string): string[] {
  const updatedAt = (raw: unknown): number => {
    const at = (raw as Partial<Draft> | null)?.updatedAt;
    return typeof at === "number" ? at : 0;
  };
  return Object.keys(items)
    .filter((key) => key.startsWith(DRAFT_KEY_PREFIX) && key !== keepKey)
    .sort((a, b) => updatedAt(items[b]) - updatedAt(items[a]))
    .slice(MAX_DRAFTS - 1);
}

/** URL が指す下書きの ID。無ければ null。 */
export function draftIdFromSearch(search: string): string | null {
  return new URLSearchParams(search).get(DRAFT_PARAM) || null;
}

/** 下書きを指す検索文字列。再読み込みで同じ下書きへ戻れるよう、取り込み後の URL に使う。 */
export function draftSearch(id: string): string {
  return `?${new URLSearchParams({ [DRAFT_PARAM]: id }).toString()}`;
}
