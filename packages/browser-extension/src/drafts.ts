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
  incomingBytes = 0,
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

  // これから書く 1 件の分を空けておく
  let count = opened.length + 1;
  let bytes = opened.reduce((sum, draft) => sum + draft.bytes, incomingBytes);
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

/** 下書きを消す。使用状況を調べた後に別のタブが開いたものは、排他ロックを取れないので残る。 */
async function removeClosedDraft(storage: StorageArea, key: string): Promise<void> {
  await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    if (lock) await removeItems(storage, [key]);
  });
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/** 溢れた古い下書きを消し、これから書く `draft` の場所を空ける。 */
export async function makeRoomFor(storage: StorageArea, draft: Draft): Promise<void> {
  const inUse = await draftKeysInUse();
  if (!inUse) return;
  for (const key of staleDraftKeys(await getItems(storage, null), inUse, byteLength(draft))) {
    await removeClosedDraft(storage, key);
  }
}

/**
 * 保存する。容量超過のときだけ、開いていない下書きを古い順に 1 件ずつ消してやり直す。
 * すべて消しても入らない大きさなら、何も消さずに諦める。
 */
export async function saveMakingRoom(
  storage: StorageArea,
  items: Record<string, unknown>,
): Promise<boolean> {
  let result = await setItems(storage, items);
  if (result !== "quota-exceeded") return result === "saved";
  const inUse = await draftKeysInUse();
  if (!inUse) return false;

  const stored = { ...(await getItems(storage, null)), ...items };
  const closed = Object.keys(stored)
    .filter((key) => key.startsWith(DRAFT_KEY_PREFIX) && !inUse.has(key) && !(key in items))
    .sort((a, b) => (readDraft(stored[a])?.updatedAt ?? 0) - (readDraft(stored[b])?.updatedAt ?? 0));
  const kept = Object.entries(stored).filter(([key]) => !closed.includes(key));
  if (kept.reduce((sum, [key, value]) => sum + key.length + byteLength(value), 0) > QUOTA_BYTES) return false;

  for (const key of closed) {
    await removeClosedDraft(storage, key);
    result = await setItems(storage, items);
    if (result !== "quota-exceeded") break;
  }
  return result === "saved";
}

/** URL が指す下書きの ID。無ければ null。 */
export function draftIdFromSearch(search: string): string | null {
  return new URLSearchParams(search).get(DRAFT_PARAM) || null;
}

/** 下書きを指す検索文字列。再読み込みで同じ下書きへ戻れるよう、取り込み後の URL に使う。 */
export function draftSearch(id: string): string {
  return `?${new URLSearchParams({ [DRAFT_PARAM]: id }).toString()}`;
}
