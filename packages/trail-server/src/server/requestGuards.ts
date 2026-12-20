import type * as http from 'node:http';

/** リクエストの内容が原因のエラー。HTTP の入口で 400 へ写像する。message は応答に載る。 */
export class BadRequestError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BadRequestError';
  }
}

const LOCALHOST_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

/** 状態を変えないメソッド。これ以外は送信元を検証する。 */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isLocalhostOrigin(origin: string): boolean {
  return LOCALHOST_ORIGIN.test(origin);
}

/**
 * 変更系リクエストを外部の Web ページが送ったものとして拒否すべきか。
 *
 * localhost バインドも CORS ヘッダも、他オリジンからの**送信と実行**は防げない（CORS が防ぐのは
 * 応答の読み取りだけ）。ブラウザは変更系リクエストに必ず Origin を付けるため、Origin があり
 * localhost でないものを拒否する。sandbox iframe 等の `Origin: null` も拒否側に入る。
 * Origin の無いリクエスト（フックの curl・拡張・MCP・CLI）はブラウザ由来でないため通す。
 */
export function isForbiddenMutation(method: string, origin: string | undefined): boolean {
  if (SAFE_METHODS.has(method)) return false;
  return origin !== undefined && origin !== '' && !isLocalhostOrigin(origin);
}

/** URL を解析する。`//` のような解析不能な値は BadRequestError にする。 */
export function parseRequestUrl(req: http.IncomingMessage, base: string): URL {
  try {
    return new URL(req.url ?? '', base);
  } catch (err) {
    throw new BadRequestError('invalid URL', { cause: err });
  }
}

/**
 * ハンドラから漏れたエラーが、リクエストの内容に起因するなら 400 用の文言を返す。
 * URIError は `decodeURIComponent` が不正な percent-encoding に対して投げる。
 */
export function badRequestMessage(err: unknown): string | null {
  if (err instanceof BadRequestError) return err.message;
  if (err instanceof URIError) return 'invalid percent-encoding in URL';
  return null;
}
