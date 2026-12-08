/**
 * installVSCodeContentSync × レビューモード
 *
 * レビューモードが止めるのはユーザー起点の編集であり、ホスト起点の外部変更
 * （Claude 等による書換・Undo/Redo・Git History）の反映は止めない。
 */
jest.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
jest.mock("lowlight", () => ({
  createLowlight: () => ({ register: jest.fn() }),
  common: {},
}));

import type { Editor } from "@anytime-markdown/markdown-core";

import { ReviewModeExtension, reviewModeStorage } from "../extensions/reviewModeExtension";
import { installVSCodeContentSync } from "../host/vanillaPageSeams";
import { createTestEditor } from "../testUtils/createTestEditor";

function dispatchSetContent(content: string): void {
  globalThis.dispatchEvent(new CustomEvent("vscode-set-content", { detail: content }));
}

describe("installVSCodeContentSync in review mode", () => {
  let editor: Editor;
  let dispose: () => void;

  beforeEach(() => {
    editor = createTestEditor({
      content: "before",
      withMarkdown: true,
      extraExtensions: [ReviewModeExtension],
    });
    dispose = installVSCodeContentSync(editor, {
      getSourceMode: () => false,
      setSourceText: jest.fn(),
      setFrontmatter: jest.fn(),
    });
  });

  afterEach(() => {
    dispose();
    editor.destroy();
  });

  it("applies host-origin content while review mode is enabled", () => {
    reviewModeStorage(editor).enabled = true;

    dispatchSetContent("after external edit");

    expect(editor.getText()).toContain("after external edit");
    expect(editor.getText()).not.toContain("before");
  });

  it("keeps review mode enabled after applying host-origin content", () => {
    reviewModeStorage(editor).enabled = true;

    dispatchSetContent("after external edit");

    expect(reviewModeStorage(editor).enabled).toBe(true);
    const snapshot = editor.getHTML();
    editor.commands.setContent("<p>user edit</p>");
    expect(editor.getHTML()).toBe(snapshot);
  });
});
