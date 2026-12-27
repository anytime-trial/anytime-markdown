/**
 * installVSCodeContentSync × 本文の外に持つデータ（コメント・画像注釈・GIF 設定・末尾改行）
 *
 * WYSIWYG の外部変更の反映は、本文を差し替えるだけで、これらを読み直していなかった。
 * コメントは古い内容が残り、画像注釈と GIF 設定は消え、次の保存でファイルからも失われる。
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
import { undoDepth } from "@anytime-markdown/markdown-pm/history";

import { CommentDataPlugin, CommentHighlight, CommentPoint } from "../extensions/commentExtension";
import { GifBlock } from "../extensions/gifExtension";
import { ReviewModeExtension, reviewModeStorage } from "../extensions/reviewModeExtension";
import { installVSCodeContentSync } from "../host/vanillaPageSeams";
import { createTestEditor } from "../testUtils/createTestEditor";
import { IMAGE_COMMENTS_BLOCK_END, IMAGE_COMMENTS_BLOCK_START } from "../types/imageAnnotation";
import { appendCommentData } from "../utils/commentHelpers";
import { applyMarkdownToEditor } from "../utils/editorContentLoader";
import { getMarkdownFromEditor } from "../utils/markdownSerializer";

function dispatchSetContent(content: string): void {
  globalThis.dispatchEvent(new CustomEvent("vscode-set-content", { detail: content }));
}

const comment = (id: string, text: string) =>
  new Map([[id, { id, text, resolved: false, createdAt: "2026-12-27T00:00:00.000Z" }]]);

const RECT = '[{"id":"r1","type":"rect","x1":1,"y1":2,"x2":3,"y2":4,"color":"#ef4444"}]';
const annotated = (body: string): string =>
  `${body}${IMAGE_COMMENTS_BLOCK_START}img0:a.png=${RECT}${IMAGE_COMMENTS_BLOCK_END}`;

describe("installVSCodeContentSync restores data kept outside the body", () => {
  let editor: Editor;
  let dispose: () => void;
  let onUpdate: jest.Mock;

  beforeEach(() => {
    editor = createTestEditor({
      withMarkdown: true,
      extraExtensions: [CommentHighlight, CommentPoint, CommentDataPlugin, GifBlock, ReviewModeExtension],
    });
    onUpdate = jest.fn();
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

  it("replaces the comments with the ones in the external content", () => {
    applyMarkdownToEditor(editor, appendCommentData("# T\n\nbody", comment("c1", "old")));
    const external = appendCommentData("# T\n\nbody changed", comment("c1", "new"));

    dispatchSetContent(external);

    expect(getMarkdownFromEditor(editor)).toBe(external);
  });

  it("drops the comments when the external content has none", () => {
    applyMarkdownToEditor(editor, appendCommentData("# T\n\nbody", comment("c1", "old")));

    dispatchSetContent("# T\n\nbody changed");

    expect(getMarkdownFromEditor(editor)).toBe("# T\n\nbody changed");
  });

  it("keeps image annotations across an external change of the body", () => {
    applyMarkdownToEditor(editor, annotated("# T\n\n![a](a.png)\n\nbody"));
    const external = annotated("# T\n\n![a](a.png)\n\nbody changed");

    dispatchSetContent(external);

    expect(getMarkdownFromEditor(editor)).toBe(external);
  });

  it("keeps GIF settings across an external change of the body", () => {
    const gif = (body: string): string => `![g](a.gif)\n<!-- gif-settings: {"fps":10} -->\n\n${body}`;
    applyMarkdownToEditor(editor, gif("body"));
    expect(getMarkdownFromEditor(editor)).toBe(gif("body"));

    dispatchSetContent(gif("body changed"));

    expect(getMarkdownFromEditor(editor)).toBe(gif("body changed"));
  });

  it("follows the trailing newline of the external content", () => {
    applyMarkdownToEditor(editor, "# T\n\nbody\n");

    dispatchSetContent("# T\n\nbody changed");

    expect(getMarkdownFromEditor(editor)).toBe("# T\n\nbody changed");
  });

  // 注釈のキーの通し番号は、設定付きの GIF を数えない（保存時と同じ）。
  it("restores the annotation of an image that follows a GIF with settings", () => {
    const mixed = (body: string): string =>
      annotated(`![g](a.gif)\n<!-- gif-settings: {"fps":10} -->\n\n![a](a.png)\n\n${body}`);
    applyMarkdownToEditor(editor, mixed("body"));
    expect(getMarkdownFromEditor(editor)).toBe(mixed("body"));

    dispatchSetContent(mixed("body changed"));

    expect(getMarkdownFromEditor(editor)).toBe(mixed("body changed"));
  });

  // 履歴は時刻の近さでまとまる。大きな文書では、本文の差し替えと復元の間が空く。
  it("keeps the restore in the same undo step as the body even when it takes long", () => {
    applyMarkdownToEditor(editor, annotated("# T\n\n![a](a.png)\n\nbody"));
    const before = undoDepth(editor.state);
    let now = Date.now();
    const clock = jest.spyOn(Date, "now").mockImplementation(() => (now += 1000));

    dispatchSetContent(annotated("# T\n\n![a](a.png)\n\nbody changed"));
    clock.mockRestore();

    expect(undoDepth(editor.state) - before).toBe(1);
  });

  // 履歴は変更範囲が離れても分かれる。GIF と注釈を別々に戻すと 2 つになる。
  it("keeps GIF settings and annotations in the same undo step as the body", () => {
    const mixed = (body: string): string =>
      annotated(`![g](a.gif)\n<!-- gif-settings: {"fps":10} -->\n\ntext\n\n![a](a.png)\n\n${body}`);
    applyMarkdownToEditor(editor, mixed("body"));
    const before = undoDepth(editor.state);
    // 初回の読み込みと同じ履歴にまとまらないよう、時刻を離す。
    const clock = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 10_000);

    dispatchSetContent(mixed("body changed"));
    clock.mockRestore();

    expect(getMarkdownFromEditor(editor)).toBe(mixed("body changed"));
    expect(undoDepth(editor.state) - before).toBe(1);
  });

  it("does not emit update for the restore", () => {
    applyMarkdownToEditor(editor, annotated("# T\n\n![a](a.png)\n\nbody"));
    editor.on("update", onUpdate);

    dispatchSetContent(annotated("# T\n\n![a](a.png)\n\nbody changed"));

    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("restores the data in review mode too", () => {
    applyMarkdownToEditor(editor, annotated("# T\n\n![a](a.png)\n\nbody"));
    reviewModeStorage(editor).enabled = true;
    const external = annotated("# T\n\n![a](a.png)\n\nbody changed");

    dispatchSetContent(external);

    expect(getMarkdownFromEditor(editor)).toBe(external);
  });
});
