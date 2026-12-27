/**
 * ホスト（VS Code 拡張）が、整形による差分と編集を見分けるために使う通知と全文取得のテスト。
 */

import { Markdown } from "@anytime-markdown/markdown-md";
import { StarterKit } from "@anytime-markdown/markdown-starter-kit";

import { CommentDataPlugin, CommentHighlight, CommentPoint } from "../extensions/commentExtension";
import { GifBlock } from "../extensions/gifExtension";
import { CustomImage } from "../imageExtension";
import { ImageRow } from "../imageRowExtension";

// buildEditorExtensions は lowlight（ESM）を引き込むため、必要最小の実拡張へ差し替える。
jest.mock("../buildEditorExtensions", () => ({
  buildEditorExtensions: () => [
    StarterKit,
    Markdown.configure({ html: true }),
    ImageRow,
    CustomImage.configure({ inline: false, allowBase64: true }),
    GifBlock,
    CommentHighlight,
    CommentPoint,
    CommentDataPlugin,
  ],
}));
jest.mock("../constants/templates", () => ({ getBuiltinTemplates: () => [] }));
jest.mock("@floating-ui/dom", () => ({
  computePosition: () => Promise.resolve({ x: 0, y: 0, placement: "bottom", middlewareData: {} }),
  autoUpdate: () => () => {},
  offset: () => ({}),
  flip: () => ({}),
  shift: () => ({}),
  arrow: () => ({}),
}));

import { mountVanillaMarkdownEditor } from "../host/vanillaMarkdownEditor";

const t = (key: string): string => key;

beforeAll(() => {
  const emptyRects = (): DOMRectList =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  Element.prototype.getClientRects = Element.prototype.getClientRects ?? emptyRects;
  Range.prototype.getClientRects = Range.prototype.getClientRects ?? emptyRects;
  Range.prototype.getBoundingClientRect =
    Range.prototype.getBoundingClientRect ?? (() => new DOMRect());
});

describe("整形の基準の取得", () => {
  let container: HTMLElement;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it("getMarkdown は、読み込み直後の書き出し結果をフロントマター込みで返す", () => {
    const handle = mountVanillaMarkdownEditor(container, { t, initialContent: "---\ntitle: x\n---\n\n* a\n* b\n" });
    expect(handle.getMarkdown()).toBe("---\ntitle: x\n---\n\n- a\n- b\n");
    handle.destroy();
  });

  it("ソースモード中の getMarkdown は、届いた本文を整形せずに返す", () => {
    const handle = mountVanillaMarkdownEditor(container, { t, initialContent: "a\n", defaultSourceMode: true });
    globalThis.dispatchEvent(new CustomEvent("vscode-set-content", { detail: "* a\n" }));
    expect(handle.getMarkdown()).toBe("* a\n");
    handle.destroy();
  });

  it("ソースモードを抜けると、元の本文と読み込み後の書き出し結果を通知する", () => {
    const onSourceSynced = jest.fn();
    const handle = mountVanillaMarkdownEditor(container, {
      t, initialContent: "a\n", defaultSourceMode: true, onSourceSynced,
    });
    globalThis.dispatchEvent(new CustomEvent("vscode-set-content", { detail: "---\ntitle: x\n---\n\n* a\n" }));
    globalThis.dispatchEvent(new CustomEvent("vscode-set-mode", { detail: "wysiwyg" }));
    expect(onSourceSynced).toHaveBeenCalledTimes(1);
    expect(onSourceSynced).toHaveBeenCalledWith("---\ntitle: x\n---\n\n- a\n", "---\ntitle: x\n---\n\n* a\n");
    handle.destroy();
  });
});
