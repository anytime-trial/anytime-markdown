/**
 * diagramCapture のユニットテスト
 * jsdom で Canvas / mermaid 実レンダリングは不可能なため seam を mock する。
 */

jest.mock("@anytime-markdown/markdown-editor", () => ({
  CAPTURE_BG: "#ffffff",
  FETCH_TIMEOUT: 5000,
  saveBlob: jest.fn(),
  buildPlantUmlUrl: (encoded: string) => `https://plantuml.example.com/svg/${encoded}`,
}));

jest.mock("../hooks/useMermaidRender", () => ({
  enqueueRender: jest.fn((fn: () => unknown) => fn()),
}));

jest.mock("../hooks/usePlantUmlRender", () => ({
  buildPlantUmlImageUrl: jest.fn((code: string, isDark: boolean) => `https://plantuml.example.com/svg/enc?dark=${isDark}`),
  resolvePlantUmlLightUrl: jest.fn(async () => "https://plantuml.example.com/svg/light"),
  decodeSvgDataUrl: (url: string) =>
    url.startsWith("data:image/svg+xml;charset=utf-8,") ? decodeURIComponent(url.slice("data:image/svg+xml;charset=utf-8,".length)) : null,
}));

jest.mock("../utils/diagramAltText", () => ({
  extractDiagramAltText: (_code: string, type: string) => `${type} diagram`,
}));

import { captureDiagramPng, exportDiagramSource } from "../vanilla/diagramCapture";
import { saveBlob } from "@anytime-markdown/markdown-editor";

describe("exportDiagramSource", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("Mermaid ソースを .mmd として保存する", async () => {
    await exportDiagramSource("graph LR\nA-->B", true);
    expect(saveBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      "mermaid.mmd",
    );
  });

  it("PlantUML ソースを .puml として保存する", async () => {
    await exportDiagramSource("@startuml\nA->B\n@enduml", false);
    expect(saveBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      "plantuml.puml",
    );
  });
});

describe("captureDiagramPng", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("isMermaid=false, isPlantUml=false では何もしない", async () => {
    await captureDiagramPng({ isMermaid: false, isPlantUml: false, svg: undefined, plantUmlUrl: undefined, code: "", isDark: false });
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it("mermaid + svg なし では何もしない", async () => {
    await captureDiagramPng({ isMermaid: true, isPlantUml: false, svg: undefined, plantUmlUrl: undefined, code: "graph", isDark: false });
    expect(saveBlob).not.toHaveBeenCalled();
  });

  // webview の CSP（connect-src 未指定）は fetch("data:...") を拒否する。ローカル描画の data URL は
  // fetch せずに SVG 本文を取り出して画像化へ渡すことを固定する。
  it("ローカル描画の data URL は fetch せずに SVG 本文から PNG 化する", async () => {
    const fetchSpy = jest.fn();
    (globalThis as { fetch?: unknown }).fetch = fetchSpy;
    const loaded: string[] = [];
    const orig = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true,
      get() { return orig.get!.call(this); },
      set(v: string) {
        loaded.push(v);
        Promise.resolve().then(() => this.onerror?.call(this, new Event("error")));
      },
    });
    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="1" height="1"/></svg>';
      await captureDiagramPng({
        isMermaid: false, isPlantUml: true, svg: undefined,
        plantUmlUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, code: "A -> B", isDark: false,
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(loaded).toHaveLength(1);
      expect(decodeURIComponent(loaded[0])).toContain("<rect");
    } finally {
      Object.defineProperty(HTMLImageElement.prototype, "src", orig);
      errSpy.mockRestore();
    }
  });
});
