/**
 * 初回の読み込みで、本文の外に持つデータ（画像注釈・GIF 設定）をノードへ戻すことの回帰テスト。
 *
 * 初回の読み込みはコメントだけを戻していた。画像注釈と GIF 設定は読み捨てられ、
 * 次の保存でファイルからも失われる。
 */

import { Markdown } from "@anytime-markdown/markdown-md";
import { undoDepth } from "@anytime-markdown/markdown-pm/history";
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
import { IMAGE_COMMENTS_BLOCK_END, IMAGE_COMMENTS_BLOCK_START } from "../types/imageAnnotation";
import { getMarkdownFromEditor } from "../utils/markdownSerializer";

const t = (key: string): string => key;
const RECT = '[{"id":"r1","type":"rect","x1":1,"y1":2,"x2":3,"y2":4,"color":"#ef4444"}]';

beforeAll(() => {
  const emptyRects = (): DOMRectList =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  Element.prototype.getClientRects = Element.prototype.getClientRects ?? emptyRects;
  Range.prototype.getClientRects = Range.prototype.getClientRects ?? emptyRects;
  Range.prototype.getBoundingClientRect =
    Range.prototype.getBoundingClientRect ?? (() => new DOMRect());
});

describe("初回の読み込みでのデータの復元", () => {
  let container: HTMLElement;

  beforeEach(() => {
    localStorage.clear();
    jest.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    jest.useRealTimers();
    container.remove();
    document.body.replaceChildren();
  });

  it("画像注釈を画像ノードへ戻し、書き出しに残す", () => {
    const doc = `# T\n\n![a](a.png)\n\nbody${IMAGE_COMMENTS_BLOCK_START}img0:a.png=${RECT}${IMAGE_COMMENTS_BLOCK_END}`;
    const handle = mountVanillaMarkdownEditor(container, { t, initialContent: doc });

    expect(getMarkdownFromEditor(handle.editor)).toBe(doc);
    handle.destroy();
  });

  it("GIF 設定を gifBlock ノードへ戻し、書き出しに残す", () => {
    const doc = '![g](a.gif)\n<!-- gif-settings: {"fps":10} -->\n\nbody';
    const handle = mountVanillaMarkdownEditor(container, { t, initialContent: doc });

    expect(getMarkdownFromEditor(handle.editor)).toBe(doc);
    handle.destroy();
  });

  it("復元を、ユーザーの編集として扱わない（変更の通知も、元に戻す履歴も作らない）", () => {
    const doc = `![a](a.png)\n\nbody${IMAGE_COMMENTS_BLOCK_START}img0:a.png=${RECT}${IMAGE_COMMENTS_BLOCK_END}`;
    const onContentChange = jest.fn();
    const handle = mountVanillaMarkdownEditor(container, { t, initialContent: doc, onContentChange });
    jest.runAllTimers();

    expect(onContentChange).not.toHaveBeenCalled();
    expect(undoDepth(handle.editor.state)).toBe(0);
    handle.destroy();
  });
});
