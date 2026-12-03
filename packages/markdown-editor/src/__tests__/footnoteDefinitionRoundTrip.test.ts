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
import { FootnoteRef } from "../extensions/footnoteExtension";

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
});
