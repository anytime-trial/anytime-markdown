/**
 * 埋め込みカードが `iframe` で読み込む先のオリジン。
 *
 * `iframe` を作る側（`components-vanilla/embed/embedViews.ts` の `makeIframe`）は、ここに載っている
 * オリジンしか受け取らない。VS Code 拡張の webview は、この一覧を CSP の `frame-src` に使う。
 * 片方だけに足すと、埋め込みが CSP に遮断されて何も表示されない。
 * DOM にも他のモジュールにも依存させない（拡張ホスト側が読むため）。
 *
 * web-app の CSP（`packages/web-app/src/proxy.ts` の `frame-src`）は同じ埋め込み先を別に持つ。
 * ここを変えたら、そちらも合わせる。
 */
export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
export const SPOTIFY_EMBED_ORIGIN = "https://open.spotify.com";
export const FIGMA_EMBED_ORIGIN = "https://www.figma.com";
export const DRAWIO_EMBED_ORIGIN = "https://viewer.diagrams.net";

/** `iframe` の `src` に使うオリジン */
export const EMBED_IFRAME_SRC_ORIGINS = [
  YOUTUBE_EMBED_ORIGIN,
  SPOTIFY_EMBED_ORIGIN,
  FIGMA_EMBED_ORIGIN,
  DRAWIO_EMBED_ORIGIN,
] as const;

export type EmbedIframeSrcOrigin = (typeof EMBED_IFRAME_SRC_ORIGINS)[number];

/**
 * `src` には使わないが、枠の中で遷移しうる先。`frame-src` はリダイレクト先にも効く。
 *
 * - `https://embed.figma.com`: Figma の新しい埋め込みの配信元。`www.figma.com/embed` からの
 *   リダイレクトは実在のファイルで確かめられていない。web-app の CSP が同じ先を許可しているのに合わせる
 */
export const EMBED_FRAME_REDIRECT_ORIGINS = ["https://embed.figma.com"] as const;

/** CSP の `frame-src` で許可するオリジン */
export const EMBED_FRAME_ORIGINS: readonly string[] = [
  ...EMBED_IFRAME_SRC_ORIGINS,
  ...EMBED_FRAME_REDIRECT_ORIGINS,
];
