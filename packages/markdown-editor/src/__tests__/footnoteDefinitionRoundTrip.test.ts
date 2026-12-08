/**
 * 脚注定義行のラウンドトリップ（読込 → 保存）回帰テスト
 *
 * 連続する脚注定義行 `[^n]: ...` を開いて保存すると、
 * `\[^1\]: ...\` のように [ ] がエスケープされ行末にハードブレイクが付く不具合があった。
 */
import { Editor } from "@anytime-markdown/markdown-core";
import { createTestEditor } from "../testUtils/createTestEditor";
import { applyMarkdownToEditor } from "../utils/editorContentLoader";
import { getMarkdownFromEditor } from "../types";
import { FootnoteRef, findFootnoteDefinition, extractUrlFromText } from "../extensions/footnoteExtension";

describe("脚注定義行のラウンドトリップ", () => {
  let editor: Editor;
  afterEach(() => editor?.destroy());

  function roundTrip(md: string): string {
    editor = createTestEditor({ withMarkdown: true, extraExtensions: [FootnoteRef] });
    applyMarkdownToEditor(editor, md);
    return getMarkdownFromEditor(editor);
  }

  test("連続する脚注定義行がそのまま保存される", () => {
    const md = [
      "本文[^1]と[^2]。",
      "",
      "[^1]: <https://example.com/a>（参照日: 2026-12-03）",
      "[^2]: 「タイトル」 <https://example.com/b>（参照日: 2026-12-03）",
      "[^3]: 三つ目の定義",
      "",
    ].join("\n");
    expect(roundTrip(md)).toBe(md);
  });

  test("単独の脚注定義行がそのまま保存される", () => {
    const md = "本文[^a]。\n\n[^a]: 定義\n";
    expect(roundTrip(md)).toBe(md);
  });

  test("2 回往復しても変化しない", () => {
    const md = "本文[^1]。\n\n[^1]: 定義1\n[^2]: 定義2\n";
    const once = roundTrip(md);
    editor.destroy();
    expect(roundTrip(once)).toBe(md);
  });
  test("URL だけの定義行が連続しても、定義文と URL に不可視マーカーが混ざらない", () => {
    const md = "本文[^1][^2]。\n\n[^1]: https://example.com/a\n[^2]: https://example.com/b\n";
    editor = createTestEditor({ withMarkdown: true, extraExtensions: [FootnoteRef] });
    applyMarkdownToEditor(editor, md);
    const def1 = findFootnoteDefinition(editor.state.doc, "1");
    const def2 = findFootnoteDefinition(editor.state.doc, "2");
    expect(def1).toBe("https://example.com/a");
    expect(def2).toBe("https://example.com/b");
    expect(extractUrlFromText(def1 ?? "")).toBe("https://example.com/a");
  });

  test("意図的にエスケープした行頭の \\[^id]: は保存後に定義行へ戻る（既知の制約）", () => {
    expect(roundTrip("\\[^1]: literal\n")).toBe("[^1]: literal\n");
  });
});
