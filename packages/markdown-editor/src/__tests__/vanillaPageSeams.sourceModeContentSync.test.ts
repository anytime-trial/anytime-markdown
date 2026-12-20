/**
 * installVSCodeContentSync × ソースモード
 *
 * 指摘 10: ソースモード中の外部変更で、本文だけを textarea へ渡していたため
 * フロントマターとコメントのデータブロックが消えていた。ソースモードの textarea は
 * フロントマター込みの全文を持つ（sourceModeController の enterMode と同じ形）。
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

import { installVSCodeContentSync } from "../host/vanillaPageSeams";
import { createTestEditor } from "../testUtils/createTestEditor";

function dispatchSetContent(content: string): void {
  globalThis.dispatchEvent(new CustomEvent("vscode-set-content", { detail: content }));
}

describe("installVSCodeContentSync in source mode", () => {
  let editor: Editor;
  let dispose: () => void;
  let setSourceText: jest.Mock;
  let setFrontmatter: jest.Mock;

  beforeEach(() => {
    editor = createTestEditor({ content: "before", withMarkdown: true });
    setSourceText = jest.fn();
    setFrontmatter = jest.fn();
    dispose = installVSCodeContentSync(editor, {
      getSourceMode: () => true,
      setSourceText,
      setFrontmatter,
    });
  });

  afterEach(() => {
    dispose();
    editor.destroy();
  });

  it("passes the whole document including frontmatter and comment data to the textarea", () => {
    const content = [
      "---",
      "title: External",
      "---",
      "",
      "# Heading",
      "",
      "text",
      "",
      "<!-- comments",
      '{"c1":{"text":"note"}}',
      "-->",
      "",
    ].join("\n");

    dispatchSetContent(content);

    expect(setSourceText).toHaveBeenCalledWith(content);
  });

  it("keeps the frontmatter state in step with the external content", () => {
    dispatchSetContent("---\ntitle: External\n---\n\nbody\n");

    expect(setFrontmatter).toHaveBeenCalledWith("title: External");
  });
});
