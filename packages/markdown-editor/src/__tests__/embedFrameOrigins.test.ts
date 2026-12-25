/**
 * 埋め込みカードの iframe の読み込み先が EMBED_FRAME_ORIGINS に載っていることを確かめる。
 * VS Code 拡張の webview は、この一覧を CSP の frame-src に使う。一覧に無い先は遮断されて表示されない。
 */
import {
  createDrawioView,
  createFigmaView,
  createSpotifyView,
  createYouTubeView,
} from "../components-vanilla/embed/embedViews";
import {
  EMBED_FRAME_ORIGINS,
  EMBED_FRAME_REDIRECT_ORIGINS,
  EMBED_IFRAME_SRC_ORIGINS,
} from "../embedFrameOrigins";

function iframeOrigin(el: HTMLElement): string {
  const iframe = el.querySelector("iframe");
  if (!iframe) throw new Error("iframe が作られていない");
  return new URL(iframe.src).origin;
}

// 一覧に無いオリジンで iframe を作る変更は、makeIframe の引数の型（EmbedIframeSrcOrigin）が止める。
// ここでは、一覧に余分な先が残っていないことと、値の形を確かめる。
describe("EMBED_FRAME_ORIGINS", () => {
  const cases: ReadonlyArray<readonly [string, () => HTMLElement]> = [
    ["YouTube", () => createYouTubeView("dQw4w9WgXcQ", "card", undefined, false).el],
    ["Spotify", () => createSpotifyView("track", "abc123", "card", undefined, false).el],
    ["Figma", () => createFigmaView("/file/abc/Name", "card", undefined, false).el],
    ["draw.io", () => createDrawioView("https://example.com/a.drawio", "card", undefined, false).el],
  ];

  it.each(cases)("%s の iframe の読み込み先を含む", (_name, create) => {
    expect(EMBED_FRAME_ORIGINS).toContain(iframeOrigin(create()));
  });

  it("オリジンだけを持つ（パス・ワイルドカード・https 以外を含まない）", () => {
    for (const origin of EMBED_FRAME_ORIGINS) {
      expect(new URL(origin).origin).toBe(origin);
      expect(origin.startsWith("https://")).toBe(true);
    }
  });

  it("src に使う一覧は、iframe を作る埋め込みと過不足なく一致する（余分な許可を残さない）", () => {
    const used = new Set(cases.map(([, create]) => iframeOrigin(create())));
    expect([...EMBED_IFRAME_SRC_ORIGINS].sort()).toEqual([...used].sort());
  });

  it("frame-src の一覧は、src に使う先と遷移しうる先だけを持つ", () => {
    expect([...EMBED_FRAME_ORIGINS].sort()).toEqual(
      [...EMBED_IFRAME_SRC_ORIGINS, ...EMBED_FRAME_REDIRECT_ORIGINS].sort(),
    );
    expect(EMBED_FRAME_REDIRECT_ORIGINS).toEqual(["https://embed.figma.com"]);
  });
});
