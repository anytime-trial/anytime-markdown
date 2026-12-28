import { createDraft, draftIdFromSearch, draftKey, draftSearch, MAX_DRAFTS, readDraftValue, staleDraftKeys } from "../drafts";

it("下書きの ID を URL へ書いて読み戻せる", () => {
  expect(draftIdFromSearch(draftSearch("a b&c"))).toBe("a b&c");
  expect(draftIdFromSearch("?import=1")).toBeNull();
});

it("下書きでない値からは本文を取り出さない", () => {
  expect(readDraftValue(createDraft("本文"))).toBe("本文");
  expect(readDraftValue(createDraft(""))).toBe("");
  for (const raw of [undefined, null, "本文", { value: 1 }]) expect(readDraftValue(raw)).toBeNull();
});

it("上限を超えた古い下書きだけを選び、開いている下書きと別のキーは残す", () => {
  const items: Record<string, unknown> = { "anytime-markdown:last-document": "原稿" };
  for (let i = 0; i <= MAX_DRAFTS; i++) items[draftKey(String(i))] = createDraft("", i);
  // 開いている下書き（最も古い 0 番）を除く 20 件のうち、残せるのは 19 件
  expect(staleDraftKeys(items, draftKey("0"))).toEqual([draftKey("1")]);
});
