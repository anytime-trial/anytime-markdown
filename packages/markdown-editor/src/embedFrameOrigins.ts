/**
 * 埋め込みカードが `iframe` で読み込む先のオリジン。
 *
 * `iframe` を作る側（`components-vanilla/embed/embedViews.ts`）と、`frame-src` で許可する側
 * （VS Code 拡張の webview の CSP）の両方がここを読む。片方だけに足すと、埋め込みが CSP に
 * 遮断されて何も表示されない。DOM にも他のモジュールにも依存させない（拡張ホスト側が読むため）。
 */
export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
export const SPOTIFY_EMBED_ORIGIN = "https://open.spotify.com";
export const FIGMA_EMBED_ORIGIN = "https://www.figma.com";
export const DRAWIO_EMBED_ORIGIN = "https://viewer.diagrams.net";

export const EMBED_FRAME_ORIGINS: readonly string[] = [
  YOUTUBE_EMBED_ORIGIN,
  SPOTIFY_EMBED_ORIGIN,
  FIGMA_EMBED_ORIGIN,
  DRAWIO_EMBED_ORIGIN,
];
