/**
 * CodeBlockBlockContent.ts — content-only native NodeView のテスト（S2a 骨格）。
 * 編集 chrome は codeBlockChrome / CodeDialogHost 側で検証する。
 */
const mockEmbedRender = jest.fn();
const mockEmbedDestroy = jest.fn();
const mockMountEmbedPreview = jest.fn(() => ({ render: mockEmbedRender, destroy: mockEmbedDestroy }));
// 純粋ヘルパーは previewContracts へ分離済み（マウント実装は vanilla を直接 import）。
jest.mock("../components/codeblock/previewContracts", () => ({
  ...jest.requireActual("../components/codeblock/previewContracts"),
  isEmbedResizable: jest.fn(() => true),
  getEmbedStoredWidth: jest.fn(() => null),
  buildEmbedWidthLanguage: jest.fn((_lang: string, w: string) => `embed card ${w}`),
  buildEmbedBaselineLanguage: jest.fn((lang: string) => lang),
}));

const mockGraphRender = jest.fn();
const mockGraphDestroy = jest.fn();
const mockMountGraphPreview = jest.fn(() => ({ render: mockGraphRender, destroy: mockGraphDestroy }));

// vanilla プレビュー実装（直接 import）をスタブへ差し替えて NodeView の配線を検証する。
jest.mock("@anytime-markdown/markdown-editor/internal/components-vanilla/embed/createEmbedPreview", () => ({
  createEmbedPreview: (...args: unknown[]) => mockMountEmbedPreview(...(args as [])),
}));
jest.mock("../vanilla/createGraphPreview", () => ({
  createGraphPreview: (...args: unknown[]) => mockMountGraphPreview(...(args as [])),
}));

import {
  classifyCodeBlock,
  createCodeBlockNodeView,
  defaultPreviewWidth,
  FULL_WIDTH_PREVIEW_LANGUAGES,
  CODE_BLOCK_EDIT_INTENT_EVENT,
} from "../components/codeblock/CodeBlockBlockContent";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeView(
  attrs: Record<string, unknown>,
  opts: { pos?: number; isEditable?: boolean; onSetWidth?: (cmd: unknown) => void } = {},
): any {
  const setNodeAttribute = jest.fn();
  const updateListeners = new Set<() => void>();
  const chain = () => ({
    command: (fn: (ctx: { tr: { setNodeAttribute: typeof setNodeAttribute } }) => boolean) => {
      fn({ tr: { setNodeAttribute } });
      return { run: jest.fn() };
    },
  });
  const editor = {
    isEditable: opts.isEditable ?? true,
    commands: { setTextSelection: jest.fn() },
    chain,
    on: (_event: string, listener: () => void) => { updateListeners.add(listener); },
    off: (_event: string, listener: () => void) => { updateListeners.delete(listener); },
  } as any;
  const node = { attrs, type: { name: "codeBlock" }, textContent: attrs.text ?? "" } as any;
  const view = createCodeBlockNodeView({ node, editor, getPos: () => opts.pos ?? 3 });
  view.__setNodeAttribute = setNodeAttribute;
  view.__updateListeners = updateListeners;
  view.__setEditable = (value: boolean) => {
    editor.isEditable = value;
    updateListeners.forEach((listener) => listener());
  };
  return view;
}

describe("classifyCodeBlock", () => {
  it("language から種別を判定する", () => {
    expect(classifyCodeBlock("math")).toBe("math");
    expect(classifyCodeBlock("html")).toBe("html");
    expect(classifyCodeBlock("markdown")).toBe("markdown");
    expect(classifyCodeBlock("mermaid")).toBe("diagram");
    expect(classifyCodeBlock("plantuml")).toBe("diagram");
    expect(classifyCodeBlock("embed")).toBe("embed");
    expect(classifyCodeBlock("embed card")).toBe("embed");
    expect(classifyCodeBlock("typescript")).toBe("regular");
    expect(classifyCodeBlock(null)).toBe("regular");
  });
});

describe("defaultPreviewWidth", () => {
  // markdown は本文と同じ文章なので、本文幅（--am-editor-measure）いっぱいまで伸ばす。
  // fit-content だと本文幅を「全て」にしてもプレビューだけ内容幅で止まってしまう。
  it("markdown は本文幅いっぱいに広げる", () => {
    expect(defaultPreviewWidth("markdown")).toBe("100%");
  });

  // anytime-diagram のビューアは百分率と flex で自分の枠を埋める作り。fit-content の器に置くと
  // 百分率が効かず、題名の文字幅（実測 70px 程度）まで潰れて図が見えなくなる。
  it("anytime-diagram は枠いっぱいに広げる", () => {
    expect(defaultPreviewWidth("anytime-diagram")).toBe("100%");
  });

  it("実寸で描く言語は内容幅に縮める", () => {
    expect(defaultPreviewWidth("mermaid")).toBe("fit-content");
    expect(defaultPreviewWidth("plantuml")).toBe("fit-content");
    expect(defaultPreviewWidth("anytime-thinking-model")).toBe("fit-content");
    expect(defaultPreviewWidth("anytime-chart")).toBe("fit-content");
    expect(defaultPreviewWidth("math")).toBe("fit-content");
    expect(defaultPreviewWidth("html")).toBe("fit-content");
    expect(defaultPreviewWidth("embed")).toBe("fit-content");
    expect(defaultPreviewWidth("typescript")).toBe("fit-content");
    expect(defaultPreviewWidth(null)).toBe("fit-content");
  });

  // 言語名を集合と classifyCodeBlock の 2 か所で別々に並べているので、改名・誤字で片方だけが
  // 取り残されると図が潰れる形で静かに戻る。既知の言語であることだけは機械に見張らせる。
  it("枠いっぱいに広げる言語はすべて既知の language である", () => {
    for (const language of FULL_WIDTH_PREVIEW_LANGUAGES) {
      expect(classifyCodeBlock(language)).not.toBe("regular");
    }
  });
});

describe("createCodeBlockNodeView (native content NodeView)", () => {
  it("dom と contentDOM(code) を構築する", () => {
    const view = makeView({ language: "typescript" });
    expect(view.dom).toBeInstanceOf(HTMLElement);
    expect(view.contentDOM).toBeInstanceOf(HTMLElement);
    expect((view.contentDOM as HTMLElement).tagName).toBe("CODE");
    expect((view.dom as HTMLElement).querySelector("pre")?.contains(view.contentDOM)).toBe(true);
    expect((view.contentDOM as HTMLElement).className).toBe("language-typescript");
  });

  it("contentDOM(code) は display:block（空ブロックでも幅を持ち可視になる）", () => {
    // 旧 React 版同等の可視性: inline のままだと空 codeBlock（中身が trailingBreak のみ）で
    // 幅 0 になり、Playwright の toBeVisible / クリック対象として不可視扱いになる退行があった。
    const view = makeView({ language: "typescript" });
    expect((view.contentDOM as HTMLElement).style.display).toBe("block");
  });

  it("regular はコード常時表示・プレビュー非表示・maxHeight 400", () => {
    const view = makeView({ language: "typescript", codeCollapsed: true });
    const dom = view.dom as HTMLElement;
    const preWrap = dom.querySelector("pre")!.parentElement as HTMLElement;
    const preview = dom.querySelector(".rich-codeblock-preview") as HTMLElement;
    expect(preWrap.style.display).toBe(""); // collapsed でも regular は表示
    expect(preview.style.display).toBe("none");
    expect((dom.querySelector("pre") as HTMLElement).style.maxHeight).toBe("400px");
  });

  it("markdown はプレビュー枠を本文幅いっぱいに広げる", () => {
    const view = makeView({ language: "markdown", text: "# 見出し" });
    const preview = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview") as HTMLElement;
    expect(preview.style.width).toBe("100%");
  });

  it("anytime-diagram はプレビュー枠を枠いっぱいに広げる", () => {
    // ビューアは百分率と flex で自分の枠を埋めるので、fit-content の器では題名の文字幅まで潰れる。
    const view = makeView({ language: "anytime-diagram", text: "{}" });
    const preview = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview") as HTMLElement;
    expect(preview.style.width).toBe("100%");
  });

  it("markdown でも手動リサイズ幅があればそちらを優先する", () => {
    const view = makeView({ language: "markdown", text: "# 見出し", width: "320px" });
    const preview = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview") as HTMLElement;
    expect(preview.style.width).toBe("320px");
  });

  it("図のプレビュー枠は内容幅のままにする", () => {
    const view = makeView({ language: "mermaid", text: "graph TD; A-->B" });
    const preview = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview") as HTMLElement;
    expect(preview.style.width).toBe("fit-content");
  });

  it("preview 種別 collapsed=true でコードを隠しプレビューを出す・枠線なし", () => {
    const view = makeView({ language: "math", codeCollapsed: true });
    const dom = view.dom as HTMLElement;
    const preWrap = dom.querySelector("pre")!.parentElement as HTMLElement;
    const frame = dom.querySelector(".rich-codeblock-frame") as HTMLElement;
    expect(preWrap.style.display).toBe("none");
    expect((dom.querySelector(".rich-codeblock-preview") as HTMLElement).style.display).toBe("");
    expect((dom.querySelector("pre") as HTMLElement).style.maxHeight).toBe("200px");
    expect(frame.style.borderColor).toBe("transparent");
  });

  it("preview 種別 collapsed=false でコード表示・枠線あり", () => {
    const view = makeView({ language: "mermaid", codeCollapsed: false });
    const dom = view.dom as HTMLElement;
    const preWrap = dom.querySelector("pre")!.parentElement as HTMLElement;
    const frame = dom.querySelector(".rich-codeblock-frame") as HTMLElement;
    expect(preWrap.style.display).toBe("");
    expect(frame.style.borderColor).toContain("--am-color-divider");
  });

  it("diagram 種別は previewEl の縦上限を解除し全高表示にする", () => {
    // mermaid / plantuml / anytime-thinking-model は図が縦に長くても全体を表示する
    // （縦スクロールさせない）。横方向の保険として overflow:auto は残す。
    for (const language of ["mermaid", "plantuml", "anytime-thinking-model"]) {
      const view = makeView({ language, codeCollapsed: false });
      const preview = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview") as HTMLElement;
      expect(preview.style.maxHeight).toBe("none");
    }
  });

  it("diagram 以外の preview 種別は previewEl の縦上限 400px を維持する", () => {
    for (const language of ["math", "html"]) {
      const view = makeView({ language, codeCollapsed: false });
      const preview = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview") as HTMLElement;
      expect(preview.style.maxHeight).toBe("400px");
    }
  });

  it("update() で regular→diagram に変わると previewEl の縦上限を解除する", () => {
    const view = makeView({ language: "typescript" });
    const preview = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview") as HTMLElement;
    expect(preview.style.maxHeight).toBe("400px");
    view.update({ type: { name: "codeBlock" }, attrs: { language: "mermaid", codeCollapsed: false }, textContent: "" } as never);
    expect(preview.style.maxHeight).toBe("none");
  });

  it("update() で language 変更時に種別と code class を更新する", () => {
    const view = makeView({ language: "typescript" });
    const handled = view.update(
      { type: { name: "codeBlock" }, attrs: { language: "math", codeCollapsed: true }, textContent: "" } as any,
    );
    expect(handled).toBe(true);
    expect((view.contentDOM as HTMLElement).className).toBe("language-math");
    // math は preview 種別になり collapsed でコードが隠れる
    const preWrap = (view.dom as HTMLElement).querySelector("pre")!.parentElement as HTMLElement;
    expect(preWrap.style.display).toBe("none");
  });

  it("update() は異なる node type で false を返す", () => {
    const view = makeView({ language: "typescript" });
    expect(view.update({ type: { name: "paragraph" }, attrs: {}, textContent: "" } as any)).toBe(false);
  });

  it("preview 種別の dblclick で編集インテントを pos 付きで発火する", () => {
    const view = makeView({ language: "mermaid" }, { pos: 11 });
    const dom = view.dom as HTMLElement;
    let detailPos: number | null = null;
    dom.addEventListener(CODE_BLOCK_EDIT_INTENT_EVENT, (e) => {
      detailPos = (e as CustomEvent).detail.pos;
    });
    dom.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(detailPos).toBe(11);
  });

  it("regular の dblclick では編集インテントを発火しない", () => {
    const view = makeView({ language: "typescript" });
    const dom = view.dom as HTMLElement;
    const spy = jest.fn();
    dom.addEventListener(CODE_BLOCK_EDIT_INTENT_EVENT, spy);
    dom.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(spy).not.toHaveBeenCalled();
  });

  it("ignoreMutation: selection は false / preview 内は true / code 内は false", () => {
    const view = makeView({ language: "math", codeCollapsed: false });
    const dom = view.dom as HTMLElement;
    const preview = dom.querySelector(".rich-codeblock-preview") as HTMLElement;
    expect(view.ignoreMutation({ type: "selection", target: dom } as any)).toBe(false);
    expect(view.ignoreMutation({ type: "childList", target: preview } as any)).toBe(true);
    expect(view.ignoreMutation({ type: "characterData", target: view.contentDOM } as any)).toBe(false);
  });

  it("プレビュークリックでブロックへ選択を移す", () => {
    const editorSpy = jest.fn();
    const node = { attrs: { language: "math", codeCollapsed: true }, type: { name: "codeBlock" }, textContent: "" } as any;
    const view = createCodeBlockNodeView({
      node,
      editor: { commands: { setTextSelection: editorSpy }, on: jest.fn(), off: jest.fn() } as any,
      getPos: () => 5,
    });
    const preview = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview") as HTMLElement;
    preview.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(editorSpy).toHaveBeenCalledWith(6); // pos + 1
  });

  it("html プレビューを sanitize して描画する", () => {
    const view = makeView({ language: "html", codeCollapsed: false, text: "<b>hi</b><script>alert(1)</script>" });
    const inner = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview > div") as HTMLElement;
    expect(inner.innerHTML).toContain("<b>hi</b>");
    expect(inner.innerHTML).not.toContain("<script>");
  });

  it("regular はプレビュー inner を空にする", () => {
    const view = makeView({ language: "typescript", text: "const x = 1" });
    const inner = (view.dom as HTMLElement).querySelector(".rich-codeblock-preview > div") as HTMLElement;
    expect(inner.childNodes.length).toBe(0);
  });

  // previewEl 直下の div: [0]=previewInner [1]=resizeGrip [2]=sizeBadge
  const gripOf = (view: { dom: HTMLElement }): HTMLElement =>
    (view.dom.querySelectorAll(".rich-codeblock-preview > div")[1]) as HTMLElement;

  it("展開中かつ編集可能でリサイズグリップを表示する", () => {
    const expanded = makeView({ language: "mermaid", codeCollapsed: false }, { isEditable: true });
    expect(gripOf(expanded).style.display).toBe("block");

    const collapsed = makeView({ language: "mermaid", codeCollapsed: true }, { isEditable: true });
    expect(gripOf(collapsed).style.display).toBe("none");

    const readOnly = makeView({ language: "mermaid", codeCollapsed: false }, { isEditable: false });
    expect(gripOf(readOnly).style.display).toBe("none");
  });

  it("リサイズドラッグで width を editor へコミットする", () => {
    // jsdom には PointerEvent が無いため MouseEvent（type=pointer*）で代用する。
    const view = makeView({ language: "mermaid", codeCollapsed: false }, { isEditable: true, pos: 4 });
    const grip = gripOf(view);
    grip.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0 }));
    grip.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 120 }));
    grip.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    expect(view.__setNodeAttribute).toHaveBeenCalledWith(4, "width", "120px");
  });

  describe("embed", () => {
    beforeEach(() => {
      mockEmbedRender.mockClear();
      mockEmbedDestroy.mockClear();
      mockMountEmbedPreview.mockClear();
    });

    it("EmbedNodeView をマウントして描画する", () => {
      makeView({ language: "embed card", codeCollapsed: false, text: "https://x" });
      expect(mockMountEmbedPreview).toHaveBeenCalledTimes(1);
      expect(mockEmbedRender).toHaveBeenCalledTimes(1);
      const [lang, body, width, onWrite] = mockEmbedRender.mock.calls[0];
      expect(lang).toBe("embed card");
      expect(body).toBe("https://x");
      expect(width).toBeUndefined();
      expect(typeof onWrite).toBe("function");
    });

    it("リサイズは language へ width を書き戻す", () => {
      const view = makeView({ language: "embed card", codeCollapsed: false, text: "https://x" }, { isEditable: true, pos: 7 });
      const grip = gripOf(view);
      grip.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0 }));
      grip.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 90 }));
      grip.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      expect(view.__setNodeAttribute).toHaveBeenCalledWith(7, "language", "embed card 90px");
    });

    it("destroy で embed root を解放する", () => {
      const view = makeView({ language: "embed card", codeCollapsed: false, text: "https://x" });
      view.destroy();
      expect(mockEmbedDestroy).toHaveBeenCalled();
    });
  });

  describe("math graph", () => {
    beforeEach(() => {
      mockGraphRender.mockClear();
      mockGraphDestroy.mockClear();
      mockMountGraphPreview.mockClear();
    });

    it("graphEnabled=true で GraphView をマウントして描画する", () => {
      makeView({ language: "math", codeCollapsed: false, graphEnabled: true, text: "y=x^2" });
      expect(mockMountGraphPreview).toHaveBeenCalledTimes(1);
      expect(mockGraphRender).toHaveBeenCalledWith("y=x^2", true, false);
    });

    it("graphEnabled=false ではマウントしない", () => {
      makeView({ language: "math", codeCollapsed: false, graphEnabled: false, text: "y=x^2" });
      expect(mockMountGraphPreview).not.toHaveBeenCalled();
    });

    it("update で graphEnabled が false になると graph root を解放する", () => {
      const view = makeView({ language: "math", codeCollapsed: false, graphEnabled: true, text: "y=x^2" });
      expect(mockMountGraphPreview).toHaveBeenCalledTimes(1);
      view.update({ type: { name: "codeBlock" }, attrs: { language: "math", codeCollapsed: false, graphEnabled: false }, textContent: "y=x^2" } as never);
      expect(mockGraphDestroy).toHaveBeenCalled();
    });
  });
});

describe("はみ出したプレビューのキーボード操作", () => {
  const original = globalThis.ResizeObserver;
  let notify: () => void = () => {};
  const disconnect = jest.fn();

  beforeEach(() => {
    disconnect.mockClear();
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) { notify = callback; }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void { disconnect(); }
    } as unknown as typeof ResizeObserver;
  });
  afterEach(() => { globalThis.ResizeObserver = original; });

  function resize(view: { dom: HTMLElement }, scrollWidth: number, clientWidth: number): HTMLElement {
    const preview = view.dom.querySelector(".rich-codeblock-preview") as HTMLElement;
    Object.defineProperty(preview, "scrollWidth", { value: scrollWidth, configurable: true });
    Object.defineProperty(preview, "clientWidth", { value: clientWidth, configurable: true });
    notify();
    return preview;
  }

  it("閲覧専用では、はみ出している間だけフォーカスできる", () => {
    const view = makeView({ language: "html", text: "<b>x</b>" }, { isEditable: false });
    expect(resize(view, 300, 100).getAttribute("tabindex")).toBe("0");
    expect(resize(view, 100, 100).hasAttribute("tabindex")).toBe(false);
  });

  // 編集中にフォーカスを受けると、クリックでカーソルを置けなくなる。
  it("編集中は、はみ出してもフォーカスを受けない", () => {
    const view = makeView({ language: "html", text: "<b>x</b>" }, { isEditable: true });
    expect(resize(view, 300, 100).hasAttribute("tabindex")).toBe(false);
  });

  it("編集と閲覧専用を切り替えると、大きさが変わらなくても追従する", () => {
    const view = makeView({ language: "html", text: "<b>x</b>" }, { isEditable: true });
    const preview = resize(view, 300, 100);
    view.__setEditable(false);
    expect(preview.getAttribute("tabindex")).toBe("0");
    view.__setEditable(true);
    expect(preview.hasAttribute("tabindex")).toBe(false);
  });

  it("破棄すると監視をやめる", () => {
    const view = makeView({ language: "html", text: "<b>x</b>" }, { isEditable: false });
    view.destroy();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(view.__updateListeners.size).toBe(0);
  });

  it("数式から embed へ変えると、数式の役割と名前を外す", () => {
    const view = makeView({ language: "math", text: "x^2" });
    const inner = view.dom.querySelector(".rich-codeblock-preview > div") as HTMLElement;
    expect(inner.getAttribute("role")).toBe("math");
    view.update({ attrs: { language: "embed" }, type: { name: "codeBlock" }, textContent: "https://e.com" });
    expect(inner.hasAttribute("role")).toBe(false);
    expect(inner.hasAttribute("aria-label")).toBe(false);
  });
});
