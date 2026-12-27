import { KEYBOARD_SHORTCUTS, modKey } from "../constants/shortcuts";
import en from "../i18n/en.json";
import ja from "../i18n/ja.json";

describe("KEYBOARD_SHORTCUTS", () => {
  const items = KEYBOARD_SHORTCUTS.flatMap(({ items }) => items);

  it("無効化された書式・リストのキーを表示しない", () => {
    const keys = items.map((item) => item.keys);
    for (const suffix of ["B", "I", "U", "E", "Shift+X", "Shift+H", "Shift+7", "Shift+8", "Shift+9"]) {
      expect(keys).not.toContain(`${modKey}+${suffix}`);
    }
    expect(keys).toContain(`${modKey}+K`);
  });

  it.each([ja.MarkdownEditor, en.MarkdownEditor])("i18n に全カテゴリと説明がある", (messages) => {
    for (const { categoryKey, items } of KEYBOARD_SHORTCUTS) {
      expect(items.length).toBeGreaterThan(0);
      expect(messages).toHaveProperty(categoryKey, expect.any(String));
      for (const { descKey } of items) {
        expect(messages).toHaveProperty(descKey, expect.any(String));
      }
    }
  });
});
