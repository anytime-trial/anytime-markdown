/** Anytime Trail の公開サイト（anytime-trail リポジトリの trail-web）への URL。 */

export const TRAIL_SITE_ORIGIN = 'https://trail.anytime-trial.com';

/**
 * 紙面で紹介する画面と、trail-web のクエリの対応。
 * `tab` は trail-viewer の歴史的な採番で、並び順ではない（1 はメッセージのポップアップ、4 は C4 モデル）。
 */
const TRAIL_VIEW_QUERIES = {
  activity: { tab: '0' },
  message: { tab: '1' },
  model: { tab: '4', c4level: '2' },
} as const;

export type TrailView = keyof typeof TRAIL_VIEW_QUERIES;

/** 別タブで開くビューアの URL。日本語は `/`、英語は `/en` に置かれている */
export function trailViewerUrl(view: TrailView, locale: string): string {
  const url = new URL(locale === 'en' ? '/en' : '/', TRAIL_SITE_ORIGIN);
  url.search = new URLSearchParams(TRAIL_VIEW_QUERIES[view]).toString();
  return url.href;
}

/** iframe に入れる埋め込み専用画面の URL。ほかの画面は trail-web が iframe を拒否する */
export function trailEmbedUrl(view: TrailView, locale: string, theme: 'light' | 'dark'): string {
  const url = new URL('/embed', TRAIL_SITE_ORIGIN);
  url.search = new URLSearchParams({
    ...TRAIL_VIEW_QUERIES[view],
    lang: locale === 'en' ? 'en' : 'ja',
    theme,
  }).toString();
  return url.href;
}

/** 移設前の URL（/trail・/en/trail）からの転送。クエリは Next が引き継ぐ */
export const TRAIL_REDIRECTS = [
  { source: '/trail', destination: `${TRAIL_SITE_ORIGIN}/`, permanent: false },
  { source: '/en/trail', destination: `${TRAIL_SITE_ORIGIN}/en`, permanent: false },
];
