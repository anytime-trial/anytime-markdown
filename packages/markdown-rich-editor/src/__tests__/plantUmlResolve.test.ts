/**
 * PlantUML 画像 URL の非同期取得（Web 描画 / ローカル描画の切替）の契約。
 *
 * - レンダラ未登録: 従来の Web サーバー URL を返し、外部送信扱い（同意が要る）。
 * - レンダラ登録時: SVG をサニタイズした data URL を返し、外部送信しない。
 * - 失敗はキャッシュせず、そのまま reject する（Web へ切り替えない）。
 */
import { setPlantUmlRenderer } from "@anytime-markdown/markdown-editor";

import {
  decodeSvgDataUrl,
  isPlantUmlExternal,
  resolvePlantUmlImageUrl,
  resolvePlantUmlLightUrl,
} from "../hooks/usePlantUmlRender";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';

function decode(url: string): string {
  const prefix = "data:image/svg+xml;charset=utf-8,";
  expect(url.startsWith(prefix)).toBe(true);
  return decodeURIComponent(url.slice(prefix.length));
}

describe("resolvePlantUmlImageUrl", () => {
  afterEach(() => setPlantUmlRenderer(null));

  it("レンダラ未登録なら Web サーバーの SVG URL を返し、外部送信扱いになる", async () => {
    const url = await resolvePlantUmlImageUrl("A -> B", false);
    expect(url).toMatch(/^https:\/\/www\.plantuml\.com\/plantuml\/svg\//);
    expect(isPlantUmlExternal()).toBe(true);
  });

  it("空のコードは空文字を返す", async () => {
    expect(await resolvePlantUmlImageUrl("  ", false)).toBe("");
  });

  it("レンダラ登録時は skinparam 適用済みソースを渡し、data URL を返す", async () => {
    const render = jest.fn().mockResolvedValue(SVG);
    setPlantUmlRenderer({ render });
    expect(isPlantUmlExternal()).toBe(false);

    const url = await resolvePlantUmlImageUrl("A -> B : local-1", true);

    expect(render).toHaveBeenCalledTimes(1);
    const source: string = render.mock.calls[0][0];
    expect(source).toMatch(/^@startuml\n/);
    expect(source).toContain("skinparam backgroundColor transparent");
    expect(source).toContain("A -> B : local-1");
    expect(decode(url)).toContain("<rect");
  });

  it("SVG 内のスクリプトとイベントハンドラを除去する", async () => {
    setPlantUmlRenderer({
      render: async () =>
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="1" height="1"/></svg>',
    });
    const svg = decode(await resolvePlantUmlImageUrl("A -> B : xss", false));
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("onload");
    expect(svg).toContain("<rect");
  });

  it("NBSP を含む SVG も XML として解析できる形で返す（&nbsp; にしない）", async () => {
    setPlantUmlRenderer({
      render: async () => '<svg xmlns="http://www.w3.org/2000/svg"><text>a&#160;b</text></svg>',
    });
    const svg = decode(await resolvePlantUmlImageUrl("A -> B : nbsp", false));
    expect(svg).not.toContain("&nbsp;");
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(doc.documentElement.textContent).toBe("a\u00a0b");
  });

  it("decodeSvgDataUrl はローカル描画の data URL から SVG 本文を取り出し、それ以外は null", async () => {
    setPlantUmlRenderer({ render: async () => SVG });
    const url = await resolvePlantUmlImageUrl("A -> B : decode", false);
    expect(decodeSvgDataUrl(url)).toContain("<rect");
    expect(decodeSvgDataUrl("https://www.plantuml.com/plantuml/svg/x")).toBeNull();
  });

  it("同じコード・テーマの結果はキャッシュし、同時要求も 1 回にまとめる", async () => {
    const render = jest.fn().mockResolvedValue(SVG);
    setPlantUmlRenderer({ render });
    const [a, b] = await Promise.all([
      resolvePlantUmlImageUrl("A -> B : cache", false),
      resolvePlantUmlImageUrl("A -> B : cache", false),
    ]);
    const c = await resolvePlantUmlImageUrl("A -> B : cache", false);
    expect(render).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(c).toBe(a);
  });

  it("レンダラを差し替えるとキャッシュを使わず描画し直す", async () => {
    const first = jest.fn().mockResolvedValue(SVG);
    setPlantUmlRenderer({ render: first });
    await resolvePlantUmlImageUrl("A -> B : swap", false);
    const second = jest.fn().mockResolvedValue(SVG);
    setPlantUmlRenderer({ render: second });
    await resolvePlantUmlImageUrl("A -> B : swap", false);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("失敗はそのまま reject し、Web URL へ切り替えず、キャッシュもしない", async () => {
    const render = jest.fn()
      .mockRejectedValueOnce(new Error("plantuml.jar が見つかりません"))
      .mockResolvedValueOnce(SVG);
    setPlantUmlRenderer({ render });
    await expect(resolvePlantUmlImageUrl("A -> B : fail", false)).rejects.toThrow("plantuml.jar が見つかりません");
    const url = await resolvePlantUmlImageUrl("A -> B : fail", false);
    expect(url.startsWith("data:image/svg+xml")).toBe(true);
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe("resolvePlantUmlLightUrl", () => {
  afterEach(() => setPlantUmlRenderer(null));

  it("レンダラ未登録なら skinparam なしの Web URL を返す", async () => {
    expect(await resolvePlantUmlLightUrl("A -> B")).toMatch(/^https:\/\/www\.plantuml\.com\/plantuml\/svg\//);
  });

  it("レンダラ登録時はダーク用 skinparam を含めずにローカル描画する", async () => {
    const render = jest.fn().mockResolvedValue(SVG);
    setPlantUmlRenderer({ render });
    const url = await resolvePlantUmlLightUrl("A -> B : light");
    const source: string = render.mock.calls[0][0];
    expect(source).toBe("@startuml\nA -> B : light\n@enduml");
    expect(url.startsWith("data:image/svg+xml")).toBe(true);
  });
});
