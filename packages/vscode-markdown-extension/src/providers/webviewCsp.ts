import { EMBED_FRAME_ORIGINS } from '@anytime-markdown/markdown-editor/embed-frame-origins';

export interface WebviewCspInput {
  /** `webview.cspSource`。拡張に同梱したファイルの配信元 */
  readonly cspSource: string;
  /** スクリプトに付ける nonce（16 進） */
  readonly nonce: string;
}

const NONCE_PATTERN = /^[0-9a-f]{16,}$/;

/**
 * エディタの webview の Content-Security-Policy を組み立てる。
 *
 * `default-src 'none'` から、webview が実際に読み込むものだけを足す。
 * - `font-src`: 数式（KaTeX）のフォント。拡張に同梱したファイルだけ
 * - `frame-src`: 埋め込みカードの iframe。`https:` 全体にはしない。文書の内容で任意のサイトを
 *   枠内に読み込めるようになるため、iframe を作る埋め込み先（`EMBED_FRAME_ORIGINS`）に絞る
 * - `img-src` の `blob:`: GIF の録画結果のプレビュー。blob: の URL は webview 自身のスクリプトしか作れない
 *
 * `connect-src` は足さない。外部への通信は拡張ホスト側が受け持つ。
 */
export function buildWebviewCsp({ cspSource, nonce }: WebviewCspInput): string {
  if (!NONCE_PATTERN.test(nonce)) {
    throw new Error('webview の nonce は 16 桁以上の 16 進文字列でなければならない');
  }
  return [
    "default-src 'none'",
    `base-uri ${cspSource}`,
    `style-src ${cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
    `img-src ${cspSource} https: data: blob:`,
    `font-src ${cspSource}`,
    `frame-src ${EMBED_FRAME_ORIGINS.join(' ')}`,
    'worker-src blob:',
  ].join('; ') + ';';
}
