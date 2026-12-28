import { createDraft, draftIdFromSearch, draftKey, draftSearch, MAX_DRAFT_BYTES, MAX_DRAFTS, readDraft, staleDraftKeys } from "../drafts";

it("下書きの ID を URL へ書いて読み戻せる", () => {
  expect(draftIdFromSearch(draftSearch("a b&c"))).toBe("a b&c");
  expect(draftIdFromSearch("?import=1")).toBeNull();
});

it("下書きでない値は読まない。Drive の書き戻し先は形が合うときだけ引き継ぐ", () => {
  const drive = { name: "d.md", fileId: "f", headRevisionId: "r" };
  expect(readDraft(createDraft("本文", drive, 1))).toEqual({ value: "本文", updatedAt: 1, drive });
  expect(readDraft({ value: "", updatedAt: 1, drive: { fileId: "f" } })).toEqual({ value: "", updatedAt: 1 });
  for (const raw of [undefined, null, "本文", { value: 1 }]) expect(readDraft(raw)).toBeNull();
});

it("件数を超えた古い下書きを選び、開いている下書きと別のキーは残す", () => {
  const items: Record<string, unknown> = { "anytime-markdown:last-document": "原稿" };
  for (let i = 0; i <= MAX_DRAFTS; i++) items[draftKey(String(i))] = createDraft("", undefined, i);
  // 最も古い 0 番は別のタブで開いているので、次に古い 1 番を消す
  expect(staleDraftKeys(items, new Set([draftKey("0")]))).toEqual([draftKey("1")]);
});

it("件数に届かなくても、閉じた下書きの合計サイズを超えた古いものを選ぶ", () => {
  const half = "x".repeat(MAX_DRAFT_BYTES / 2);
  const items = { [draftKey("old")]: createDraft(half, undefined, 1), [draftKey("new")]: createDraft(half, undefined, 2) };
  expect(staleDraftKeys(items, new Set())).toEqual([draftKey("old")]);
  // 開いている文書が大きいだけでは、閉じた下書きを消さない
  expect(staleDraftKeys(items, new Set([draftKey("new")]))).toEqual([]);
});
