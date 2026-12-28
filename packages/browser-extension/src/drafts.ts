/**
 * 取り込んだ文書（Web ページ・Drive）の下書き。
 *
 * ツールバーから開くエディタの自動保存（1 件だけの共有領域）とは分け、文書ごとの ID で保存する。
 * 共有領域へ書くと、前回まで書いていた原稿が取り込んだ文書で置き換わる。
 */
import { getItems, removeItems, setItems, type StorageArea } from "./storage";

const DRAFT_KEY_PREFIX = "anytime-markdown:draft:";
const DRAFT_PARAM = "draft";
/** 残す下書きの件数。 */
export const MAX_DRAFTS = 20;
/** 残す下書きの合計（バイト）。chrome.storage.local の 10MB のうち、残りを原稿の自動保存に空ける。 */
export const MAX_DRAFT_BYTES = 5 * 1024 * 1024;

/** chrome.storage.local の容量（chrome.storage.local.QUOTA_BYTES と同じ値）。 */
const QUOTA_BYTES = 10 * 1024 * 1024;

/** 書き戻し先の Drive ファイル。 */
export interface DriveTarget {
  readonly name: string;
  readonly fileId: string;
  readonly headRevisionId: string;
}

export interface Draft {
  readonly value: string;
  readonly updatedAt: number;
  readonly drive?: DriveTarget;
}

export function draftKey(id: string): string {
  return `${DRAFT_KEY_PREFIX}${id}`;
}

export function createDraft(value: string, drive?: DriveTarget, now = Date.now()): Draft {
  return { value, updatedAt: now, ...(drive ? { drive } : {}) };
}

function isDriveTarget(raw: unknown): raw is DriveTarget {
  if (typeof raw !== "object" || raw === null) return false;
  const v = raw as Record<string, unknown>;
  return typeof v.name === "string" && typeof v.fileId === "string" && typeof v.headRevisionId === "string";
}

/** storage 由来の値を下書きとして読む。下書きでなければ null。 */
export function readDraft(raw: unknown): Draft | null {
  if (typeof raw !== "object" || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.value !== "string") return null;
  return {
    value: v.value,
    updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
    ...(isDriveTarget(v.drive) ? { drive: v.drive } : {}),
  };
}

/** 新しい順に件数と合計サイズの上限まで残し、溢れた下書きのキーを返す。開いている下書きは含めない。 */
export function staleDraftKeys(
  items: Record<string, unknown>,
  inUse: ReadonlySet<string>,
): string[] {
  const drafts = Object.entries(items)
    .filter(([key]) => key.startsWith(DRAFT_KEY_PREFIX))
    .map(([key, raw]) => ({
      key,
      updatedAt: readDraft(raw)?.updatedAt ?? 0,
      bytes: byteLength(raw),
    }));
  const opened = drafts.filter(({ key }) => inUse.has(key));
  const closed = drafts.filter(({ key }) => !inUse.has(key)).sort((a, b) => b.updatedAt - a.updatedAt);

  // 大きな文書を開いているだけで、ほかの下書きを消さないよう、サイズは閉じたものだけで数える
  let count = opened.length;
  let bytes = 0;
  const stale: string[] = [];
  for (const draft of closed) {
    count += 1;
    bytes += draft.bytes;
    if (count > MAX_DRAFTS || bytes > MAX_DRAFT_BYTES) stale.push(draft.key);
  }
  return stale;
}

/**
 * 下書きを開いている間、ほかのタブに消されないようロックを持ち続ける。タブを閉じると外れる。
 * ロックを取ってから読むこと。先に読むと、読んだ後に消されうる。
 */
export function holdDraft(id: string): Promise<void> {
  const { locks } = navigator;
  if (!locks) return Promise.resolve();
  return new Promise((resolve) => {
    locks.request(draftKey(id), { mode: "shared" }, () => {
      resolve();
      return new Promise(() => undefined);
    }).catch((error: unknown) => {
      console.warn(`[anytime-markdown] 下書き(${id}) を使用中にできません`, error);
      resolve();
    });
  });
}

/** どこかのタブが開いている下書きのキー。確かめられない環境では null（何も消さない）。 */
async function draftKeysInUse(): Promise<Set<string> | null> {
  if (!navigator.locks) return null;
  const { held = [] } = await navigator.locks.query();
  return new Set(held.map((lock) => lock.name ?? ""));
}

/** 開いていない下書きのロックを取り、外す関数を返す。どこかのタブが開いていれば null。 */
function lockClosedDraft(key: string): Promise<(() => void) | null> {
  return new Promise((resolve, reject) => {
    navigator.locks.request(key, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(null);
        return undefined;
      }
      return new Promise<void>((release) => { resolve(release); });
    }).catch(reject);
  });
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/**
 * 上限から溢れた古い下書きを消す。新しい下書きを保存できた後に呼ぶ。
 * 先に消すと、保存に失敗したときに前の下書きだけが失われる。
 */
export async function pruneDrafts(storage: StorageArea): Promise<void> {
  const inUse = await draftKeysInUse();
  if (!inUse) return;
  for (const key of staleDraftKeys(await getItems(storage, null), inUse)) {
    // 使用状況を調べた後に別のタブが開いたものは、ロックを取れないので残る
    const release = await lockClosedDraft(key);
    if (!release) continue;
    await removeItems(storage, [key]);
    release();
  }
}

/** 保存をタブの間で 1 件ずつにするロックの名前。 */
const SAVE_LOCK = "anytime-markdown:save";

/**
 * 保存する。空きを調べてから書くまでの間に別のタブが書き込むと、下書きを消しても入らなくなるので、
 * 保存はタブの間で 1 件ずつ行う。
 */
export async function saveMakingRoom(
  storage: StorageArea,
  items: Record<string, unknown>,
): Promise<boolean> {
  if (!navigator.locks) return (await setItems(storage, items)) === "saved";
  return navigator.locks.request(SAVE_LOCK, () => saveLocked(storage, items));
}

/**
 * 保存する。容量超過のときだけ、開いていない下書きを古い順に 1 件ずつ消してやり直す。
 * 消せる下書きを先に確保し、すべて消しても入らないなら何も消さずに諦める。
 */
async function saveLocked(
  storage: StorageArea,
  items: Record<string, unknown>,
): Promise<boolean> {
  let result = await setItems(storage, items);
  if (result !== "quota-exceeded") return result === "saved";

  const stored = { ...(await getItems(storage, null)), ...items };
  const candidates = Object.keys(stored)
    .filter((key) => key.startsWith(DRAFT_KEY_PREFIX) && !(key in items))
    .sort((a, b) => (readDraft(stored[a])?.updatedAt ?? 0) - (readDraft(stored[b])?.updatedAt ?? 0));
  const removable = new Map<string, () => void>();
  try {
    for (const key of candidates) {
      const release = await lockClosedDraft(key);
      if (release) removable.set(key, release);
    }
    const keptBytes = Object.entries(stored)
      .filter(([key]) => !removable.has(key))
      .reduce((sum, [key, value]) => sum + key.length + byteLength(value), 0);
    if (keptBytes > QUOTA_BYTES) return false;

    for (const key of removable.keys()) {
      await removeItems(storage, [key]);
      result = await setItems(storage, items);
      if (result !== "quota-exceeded") break;
    }
    return result === "saved";
  } finally {
    for (const release of removable.values()) release();
  }
}

/** URL が指す下書きの ID。無ければ null。 */
export function draftIdFromSearch(search: string): string | null {
  return new URLSearchParams(search).get(DRAFT_PARAM) || null;
}

/** 下書きを指す検索文字列。再読み込みで同じ下書きへ戻れるよう、取り込み後の URL に使う。 */
export function draftSearch(id: string): string {
  return `?${new URLSearchParams({ [DRAFT_PARAM]: id }).toString()}`;
}
