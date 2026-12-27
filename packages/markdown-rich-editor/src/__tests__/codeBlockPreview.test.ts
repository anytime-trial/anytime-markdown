/**
 * codeBlockPreview.ts — native codeblock NodeView の language 別プレビュー
 * オーケストレータのテスト。描画 seam（mermaid/katex/plantuml）はモックする。
 */

jest.mock("../hooks/useKatexRender", () => ({
  MATH_SANITIZE_CONFIG: { ALLOWED_TAGS: ["span"], ALLOWED_ATTR: [] },
  renderKatexHtml: jest.fn(),
}));
jest.mock("../hooks/useMermaidRender", () => ({
  getCachedMermaidSvg: jest.fn(() => ""),
  requestMermaidRender: jest.fn(),
  detectMermaidType: jest.fn(() => "diagramGeneric"),
  SVG_SANITIZE_CONFIG: { USE_PROFILES: { svg: true, svgFilters: true, html: true } },
}));
jest.mock("../hooks/usePlantUmlRender", () => ({
  resolvePlantUmlImageUrl: jest.fn(async () => "https://plantuml.example/svg/X"),
  getPlantUmlConsent: jest.fn(() => "accepted"),
  isPlantUmlExternal: jest.fn(() => true),
  PLANTUML_LOCAL_DEBOUNCE_MS: 400,
}));
jest.mock("@anytime-markdown/markdown-editor", () => ({
  PLANTUML_CONSENT_KEY: "plantuml-external-consent",
}));

import { renderCodeBlockPreview } from "../components/codeblock/codeBlockPreview";
import { renderKatexHtml } from "../hooks/useKatexRender";
import { getCachedMermaidSvg, requestMermaidRender } from "../hooks/useMermaidRender";
import { getPlantUmlConsent, isPlantUmlExternal, resolvePlantUmlImageUrl } from "../hooks/usePlantUmlRender";

const ctx = { isDark: false, fontSize: 16, t: (k: string) => k };
const flush = () => new Promise((r) => setTimeout(r, 0));
const PLANTUML_LOCAL_DEBOUNCE_MS = 400;
const waitDebounce = () => new Promise((r) => setTimeout(r, PLANTUML_LOCAL_DEBOUNCE_MS + 20));

function inner(): HTMLElement {
  return document.createElement("div");
}

describe("renderCodeBlockPreview", () => {
  beforeEach(() => jest.clearAllMocks());

  it("空コードは inner をクリアする", () => {
    const el = inner();
    el.innerHTML = "stale";
    renderCodeBlockPreview(el, "mermaid", "   ", ctx, () => {});
    expect(el.childNodes.length).toBe(0);
  });

  it("html は sanitize して innerHTML へ反映する", () => {
    const el = inner();
    renderCodeBlockPreview(el, "html", "<b>x</b><script>bad()</script>", ctx, () => {});
    expect(el.innerHTML).toContain("<b>x</b>");
    expect(el.innerHTML).not.toContain("<script>");
  });

  it("markdown はレンダリング済み HTML を反映する", () => {
    const el = inner();
    renderCodeBlockPreview(el, "markdown", "# 見出し\n\n- 項目", ctx, () => {});
    expect(el.innerHTML).toContain("<h1>見出し</h1>");
    expect(el.innerHTML).toContain("<li>項目</li>");
    expect(el.getAttribute("aria-label")).toBe("Markdown preview");
    expect(el.classList.contains("rich-codeblock-markdown-preview")).toBe(true);
  });

  it("markdown から他言語へ切替えるとスタイルフックのクラスを外す", () => {
    const el = inner();
    renderCodeBlockPreview(el, "markdown", "# x", ctx, () => {});
    renderCodeBlockPreview(el, "html", "<b>x</b>", ctx, () => {});
    expect(el.classList.contains("rich-codeblock-markdown-preview")).toBe(false);
  });

  // 図（role="img"）から構造化コンテンツへ切替えたとき role が残ると、スクリーンリーダーが
  // 見出し・表を単一の画像として読み上げてしまう。
  it("図から markdown へ切替えると role=img を外す", () => {
    const el = inner();
    renderCodeBlockPreview(el, "mermaid", "graph TD; A-->B", ctx, () => {});
    expect(el.getAttribute("role")).toBe("img");
    renderCodeBlockPreview(el, "markdown", "# 見出し", ctx, () => {});
    expect(el.getAttribute("role")).toBeNull();
  });

  it("図から html へ切替えると role=img を外す", () => {
    const el = inner();
    renderCodeBlockPreview(el, "mermaid", "graph TD; A-->B", ctx, () => {});
    renderCodeBlockPreview(el, "html", "<b>x</b>", ctx, () => {});
    expect(el.getAttribute("role")).toBeNull();
  });

  it("図からプレビュー非対象の言語へ切替えると role と aria-label を外す", () => {
    const el = inner();
    renderCodeBlockPreview(el, "mermaid", "graph TD; A-->B", ctx, () => {});
    renderCodeBlockPreview(el, "typescript", "const x = 1", ctx, () => {});
    expect(el.getAttribute("role")).toBeNull();
    expect(el.getAttribute("aria-label")).toBeNull();
  });

  it("math は renderKatexHtml の結果を反映する", async () => {
    (renderKatexHtml as jest.Mock).mockResolvedValue({ html: "<span>M</span>", error: "" });
    const el = inner();
    renderCodeBlockPreview(el, "math", "x^2", ctx, () => {});
    await flush();
    expect(el.innerHTML).toContain("M");
  });

  // 役割の無い div の aria-label は支援技術に無視される。
  it("math は role=math を付け、数式のソースを名前にする", () => {
    (renderKatexHtml as jest.Mock).mockResolvedValue({ html: "<span>M</span>", error: "" });
    const el = inner();
    renderCodeBlockPreview(el, "math", "x^2", ctx, () => {});
    expect(el.getAttribute("role")).toBe("math");
    expect(el.getAttribute("aria-label")).toBe("Math: x^2");
    renderCodeBlockPreview(el, "markdown", "# x", ctx, () => {});
    expect(el.getAttribute("role")).toBeNull();
  });

  it("math エラーは textContent に表示する", async () => {
    (renderKatexHtml as jest.Mock).mockResolvedValue({ html: "", error: "KaTeX: bad" });
    const el = inner();
    renderCodeBlockPreview(el, "math", "x^", ctx, () => {});
    await flush();
    expect(el.textContent).toBe("KaTeX: bad");
  });

  it("math のキャンセル関数で結果反映を抑止する", async () => {
    let resolveFn: (v: { html: string; error: string }) => void = () => {};
    (renderKatexHtml as jest.Mock).mockReturnValue(new Promise((r) => { resolveFn = r; }));
    const el = inner();
    const cancel = renderCodeBlockPreview(el, "math", "x", ctx, () => {});
    cancel();
    resolveFn({ html: "<span>late</span>", error: "" });
    await flush();
    expect(el.innerHTML).not.toContain("late");
  });

  it("mermaid はキャッシュ初期値＋requestMermaidRender の結果を反映する", () => {
    (getCachedMermaidSvg as jest.Mock).mockReturnValue('<svg viewBox="0 0 100 100" width="100%">cached</svg>');
    (requestMermaidRender as jest.Mock).mockImplementation((_c, _d, cb) => {
      cb('<svg viewBox="0 0 200 100" width="100%">fresh</svg>', "");
      return () => {};
    });
    const el = inner();
    renderCodeBlockPreview(el, "mermaid", "graph TD; A-->B", ctx, () => {});
    expect(el.innerHTML).toContain("fresh");
    expect(requestMermaidRender).toHaveBeenCalled();
  });

  it("mermaid エラーは textContent に表示する", () => {
    (requestMermaidRender as jest.Mock).mockImplementation((_c, _d, cb) => { cb("", "Mermaid: syntax"); return () => {}; });
    const el = inner();
    renderCodeBlockPreview(el, "mermaid", "bad", ctx, () => {});
    expect(el.textContent).toBe("Mermaid: syntax");
  });

  it("plantuml accepted は img を描画する", async () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValue("accepted");
    const el = inner();
    renderCodeBlockPreview(el, "plantuml", "@startuml\nA->B\n@enduml", ctx, () => {});
    await flush();
    const img = el.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://plantuml.example/svg/X");
    expect(img?.dataset.diagram).toBe("plantuml");
    expect(img?.getAttribute("alt")).toBeTruthy();
    expect(el.getAttribute("role")).toBeNull();
    expect(resolvePlantUmlImageUrl).toHaveBeenCalled();
  });

  it("plantuml ローカル描画では同意なしで img を描画する", async () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValue("pending");
    (isPlantUmlExternal as jest.Mock).mockReturnValueOnce(false);
    (resolvePlantUmlImageUrl as jest.Mock).mockResolvedValueOnce("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E");
    const el = inner();
    renderCodeBlockPreview(el, "plantuml", "@startuml\nA->B\n@enduml", ctx, () => {});
    await waitDebounce();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  });

  it("plantuml ローカル描画の失敗はメッセージを表示する", async () => {
    (isPlantUmlExternal as jest.Mock).mockReturnValue(false);
    (resolvePlantUmlImageUrl as jest.Mock).mockRejectedValueOnce(new Error("plantuml.jar が見つかりません"));
    const el = inner();
    renderCodeBlockPreview(el, "plantuml", "@startuml\nA->B\n@enduml", ctx, () => {});
    await waitDebounce();
    (isPlantUmlExternal as jest.Mock).mockReturnValue(true);
    expect(el.textContent).toBe("PlantUML: plantuml.jar が見つかりません");
    expect(el.querySelector("img")).toBeNull();
  });

  it("plantuml ローカル描画は連続入力を待ってから最後のソースだけを描画する", async () => {
    (isPlantUmlExternal as jest.Mock).mockReturnValue(false);
    (resolvePlantUmlImageUrl as jest.Mock).mockClear();
    try {
      const el = inner();
      let cancel = renderCodeBlockPreview(el, "plantuml", "A", ctx, () => {});
      cancel();
      cancel = renderCodeBlockPreview(el, "plantuml", "A -", ctx, () => {});
      cancel();
      renderCodeBlockPreview(el, "plantuml", "A -> B", ctx, () => {});
      await waitDebounce();
      expect(resolvePlantUmlImageUrl).toHaveBeenCalledTimes(1);
      expect((resolvePlantUmlImageUrl as jest.Mock).mock.calls[0][0]).toBe("A -> B");
    } finally {
      (isPlantUmlExternal as jest.Mock).mockReturnValue(true);
    }
  });

  it("plantuml の古い描画結果は後発の描画を上書きしない", async () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValue("accepted");
    let resolveOld: (v: string) => void = () => {};
    (resolvePlantUmlImageUrl as jest.Mock)
      .mockReturnValueOnce(new Promise<string>((r) => { resolveOld = r; }))
      .mockResolvedValueOnce("https://plantuml.example/svg/NEW");
    const el = inner();
    renderCodeBlockPreview(el, "plantuml", "old", ctx, () => {});
    renderCodeBlockPreview(el, "plantuml", "new", ctx, () => {});
    await flush();
    resolveOld("https://plantuml.example/svg/OLD");
    await flush();
    expect(el.querySelector("img")?.getAttribute("src")).toBe("https://plantuml.example/svg/NEW");
  });

  it("plantuml pending は同意 UI を描画し、accept で requestRerender を呼ぶ", () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValue("pending");
    const el = inner();
    const rerender = jest.fn();
    renderCodeBlockPreview(el, "plantuml", "@startuml\nA->B\n@enduml", ctx, rerender);
    const alert = el.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    const buttons = el.querySelectorAll("button");
    expect(buttons.length).toBe(2);
    (buttons[1] as HTMLButtonElement).click(); // accept
    expect(rerender).toHaveBeenCalled();
    expect(sessionStorage.getItem("plantuml-external-consent")).toBe("accepted");
  });

  // role=img の子孫は支援技術に伝わらず、同意ボタンを操作できなくなる。
  it("plantuml の同意 UI は role=img で囲まない", () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValue("pending");
    const el = inner();
    renderCodeBlockPreview(el, "plantuml", "@startuml\nA->B\n@enduml", ctx, () => {});
    expect(el.querySelector("button")?.closest('[role="img"]')).toBeNull();
  });

  it("plantuml の描画中に別言語へ切り替えたら、遅れて届いた結果を反映しない", async () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValue("accepted");
    let resolveOld: (v: string) => void = () => {};
    (resolvePlantUmlImageUrl as jest.Mock).mockReturnValueOnce(new Promise<string>((r) => { resolveOld = r; }));
    const el = inner();
    renderCodeBlockPreview(el, "plantuml", "A -> B", ctx, () => {});
    renderCodeBlockPreview(el, "markdown", "# title", ctx, () => {});
    resolveOld("https://plantuml.example/svg/OLD");
    await flush();
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector("h1")?.textContent).toBe("title");
  });

  it("plantuml の描画中にコードを空にしたら、遅れて届いた結果を反映しない", async () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValue("accepted");
    let resolveOld: (v: string) => void = () => {};
    (resolvePlantUmlImageUrl as jest.Mock).mockReturnValueOnce(new Promise<string>((r) => { resolveOld = r; }));
    const el = inner();
    renderCodeBlockPreview(el, "plantuml", "A -> B", ctx, () => {});
    renderCodeBlockPreview(el, "plantuml", "  ", ctx, () => {});
    resolveOld("https://plantuml.example/svg/OLD");
    await flush();
    expect(el.childNodes.length).toBe(0);
  });

  it("plantuml の cancel を呼ぶと、遅れて届いた結果を反映しない", async () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValue("accepted");
    let resolveOld: (v: string) => void = () => {};
    (resolvePlantUmlImageUrl as jest.Mock).mockReturnValueOnce(new Promise<string>((r) => { resolveOld = r; }));
    const el = inner();
    const cancel = renderCodeBlockPreview(el, "plantuml", "A -> B", ctx, () => {});
    cancel();
    resolveOld("https://plantuml.example/svg/OLD");
    await flush();
    expect(el.querySelector("img")).toBeNull();
  });

  it("regular は inner をクリアする", () => {
    const el = inner();
    el.innerHTML = "old";
    renderCodeBlockPreview(el, "typescript", "const x = 1", ctx, () => {});
    expect(el.childNodes.length).toBe(0);
  });

  it("anytime-thinking-model は SVG を描画し role=img を付ける", () => {
    const el = inner();
    renderCodeBlockPreview(el, "anytime-thinking-model", "type: pyramid\n- 理念\n- 戦略", ctx, () => {});
    expect(el.getAttribute("role")).toBe("img");
    expect(el.querySelector("svg")).not.toBeNull();
    expect(el.innerHTML).toContain("理念");
  });

  it("anytime-thinking-model の不正 DSL はエラーメッセージを表示する（silent でない）", () => {
    const el = inner();
    renderCodeBlockPreview(el, "anytime-thinking-model", "type: fishbone", ctx, () => {});
    const pre = el.querySelector("pre.anytime-graph-error");
    expect(pre).not.toBeNull();
    expect(pre!.textContent).toContain("anytime-graph");
    expect(el.querySelector("svg")).toBeNull();
  });
});
