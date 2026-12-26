import { trailEmbedUrl, trailRedirectUrl, trailViewerUrl } from "../lib/trailSite";

describe("trailSite", () => {
  it("ビューアは日本語を /、英語を /en で開き、画面をクエリで選ぶ", () => {
    expect(trailViewerUrl("message", "ja")).toBe("https://trail.anytime-trial.com/?tab=1");
    expect(trailViewerUrl("model", "en")).toBe("https://trail.anytime-trial.com/en?tab=4&c4level=2");
  });

  it("埋め込みは /embed を使い、言語とテーマを渡す", () => {
    expect(trailEmbedUrl("activity", "ja", "light")).toBe(
      "https://trail.anytime-trial.com/embed?tab=0&lang=ja&theme=light",
    );
    expect(trailEmbedUrl("model", "en", "dark")).toBe(
      "https://trail.anytime-trial.com/embed?tab=4&c4level=2&lang=en&theme=dark",
    );
  });

  it("移設前の URL を同じ言語の画面へ転送する", () => {
    expect(trailRedirectUrl("", "")).toBe("https://trail.anytime-trial.com/");
    expect(trailRedirectUrl("en", "?tab=1")).toBe("https://trail.anytime-trial.com/en?tab=1");
  });
});
