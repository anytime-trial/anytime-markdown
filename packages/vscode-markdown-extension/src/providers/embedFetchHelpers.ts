import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

// Inlined OGP/SSRF helpers for VS Code extension host.
// Kept intentionally in sync with markdown-core/src/utils/{ogpParser, ssrfGuard}.
// See /Shared/anytime-markdown-docs/plan/20260424-embed-block-design.ja.md §6.

export interface OgpData {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  favicon: string | null;
  rawHtml?: string | null;
}

// 内部ネットワーク・予約済みの IPv4 範囲。web-app の ssrfGuard.ts と同じ範囲にそろえる。
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const BLOCKED_V6: ReadonlyArray<readonly [string, number]> = [
  ['::', 96], // 未指定・ループバック・IPv4 互換（廃止済み）
  ['::ffff:0:0:0', 96], // IPv4 変換（SIIT）
  ['64:ff9b:1::', 48], // ローカル用 NAT64
  ['2002::', 16], // 6to4（廃止済み）
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10], // サイトローカル（廃止済み）
  ['ff00::', 8],
];

// IPv4 を埋め込む IPv6 の接頭辞（射影・NAT64）。埋め込まれた IPv4 と同じホストへ届く。
const V4_EMBEDDING_PREFIXES = ['::ffff:', '64:ff9b::'];

const blockedAddresses = new BlockList();
for (const [network, prefix] of BLOCKED_V4) {
  blockedAddresses.addSubnet(network, prefix, 'ipv4');
  for (const embedding of V4_EMBEDDING_PREFIXES) {
    blockedAddresses.addSubnet(`${embedding}${network}`, 96 + prefix, 'ipv6');
  }
}
for (const [network, prefix] of BLOCKED_V6) {
  blockedAddresses.addSubnet(network, prefix, 'ipv6');
}

/** 内部ネットワークのアドレスか。IP アドレスとして解釈できない値も、拒否側に倒して true を返す。 */
export function isPrivateAddress(ip: string): boolean {
  const address = ip.replace(/%.*$/, ''); // リンクローカルのゾーン ID（fe80::1%eth0）
  const version = isIP(address);
  if (version === 0) return true;
  return blockedAddresses.check(address, version === 4 ? 'ipv4' : 'ipv6');
}

export async function assertSafeUrl(url: string): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error('scheme-not-allowed');
  }
  // URL.hostname は IPv6 リテラルを角括弧つきで返し、そのままでは lookup が失敗する
  const records = await lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true });
  for (const r of records) {
    if (isPrivateAddress(r.address)) throw new Error('private-address');
  }
}

/**
 * SSRF ガード付き fetch。リダイレクトを手動追従し、各ホップの URL を assertSafeUrl で再検証する。
 * `redirect: 'follow'` のままだとリダイレクト先（例: 127.0.0.1 や 169.254.169.254）が
 * 検証されずにガードを迂回されるため、必ず本関数を経由する。
 *
 * 既知の残存リスク（DNS リバインディング TOCTOU）:
 * assertSafeUrl の dns.lookup と実際の TCP 接続の間に DNS レコードが差し替わると、
 * 検証時はパブリック IP・接続時はプライベート IP という rebinding 攻撃を完全には防げない。
 * 完全な対策には「検証した IP で接続を固定する」カスタム undici dispatcher が必要で、
 * 専用対応として別途実施する（本関数のリダイレクト再検証は緩和の一部）。
 */
export async function safeFetch(
  url: string,
  init: Readonly<RequestInit> = {},
  maxRedirects = 5,
): Promise<Response> {
  let currentUrl = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeUrl(currentUrl);
    const res = await fetch(currentUrl, { ...init, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      // 相対 Location を絶対化し、次ループで再検証する
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('too-many-redirects');
}

function extractMeta(html: string, attr: 'property' | 'name', key: string): string | null {
  const escapedKey = key.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `<meta\\s+[^>]*${attr}\\s*=\\s*["']${escapedKey}["'][^>]*content\\s*=\\s*["']([^"']*)["']`,
    'i',
  );
  const m1 = re.exec(html);
  if (m1) return m1[1];
  const re2 = new RegExp(
    `<meta\\s+[^>]*content\\s*=\\s*["']([^"']*)["'][^>]*${attr}\\s*=\\s*["']${escapedKey}["']`,
    'i',
  );
  const m2 = re2.exec(html);
  return m2 ? m2[1] : null;
}

function extractTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? m[1].trim() : null;
}

function extractIconHref(html: string): string | null {
  const re = /<link\s+[^>]*rel\s*=\s*["'](?:shortcut\s+)?icon["'][^>]*href\s*=\s*["']([^"']*)["']/i;
  const m = re.exec(html);
  if (m) return m[1];
  const re2 = /<link\s+[^>]*href\s*=\s*["']([^"']*)["'][^>]*rel\s*=\s*["'](?:shortcut\s+)?icon["']/i;
  const m2 = re2.exec(html);
  return m2 ? m2[1] : null;
}

function absolutize(maybeUrl: string | null, base: string): string | null {
  if (!maybeUrl) return null;
  try {
    return new URL(maybeUrl, base).toString();
  } catch {
    return null;
  }
}

export function parseOgpHtml(html: string, baseUrl: string): OgpData {
  const title =
    extractMeta(html, 'property', 'og:title') ??
    extractMeta(html, 'name', 'twitter:title') ??
    extractTitle(html);
  const description =
    extractMeta(html, 'property', 'og:description') ??
    extractMeta(html, 'name', 'twitter:description') ??
    extractMeta(html, 'name', 'description');
  const rawImage =
    extractMeta(html, 'property', 'og:image') ??
    extractMeta(html, 'name', 'twitter:image');
  const siteName = extractMeta(html, 'property', 'og:site_name');
  const rawIcon = extractIconHref(html) ?? '/favicon.ico';

  return {
    url: baseUrl,
    title,
    description,
    image: absolutize(rawImage, baseUrl),
    siteName,
    favicon: absolutize(rawIcon, baseUrl),
    rawHtml: html,
  };
}

/** 応答本文を上限つきで読む。上限を超えたら null。 */
async function readBodyWithin(res: Response, maxBytes: number): Promise<Buffer | null> {
  // ファストパス: Content-Length で全読み込み前に弾く（無い・偽の場合は読み込み後に確かめる）
  const declaredLength = Number(res.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) return null;
  const body = Buffer.from(await res.arrayBuffer());
  return body.byteLength > maxBytes ? null : body;
}

const OGP_TIMEOUT_MS = 5_000;
const OGP_MAX_BYTES = 2 * 1024 * 1024;

/** 埋め込みカード用に OGP を取得する。取得できなければ理由コードの例外を投げる。 */
export async function fetchOgp(url: string): Promise<OgpData> {
  const res = await safeFetch(url, {
    signal: AbortSignal.timeout(OGP_TIMEOUT_MS),
    headers: { 'User-Agent': 'anytime-markdown-ogp/1.0' },
  });
  if (!res.ok) throw new Error(`upstream-${res.status}`);
  if (!(res.headers.get('content-type') ?? '').includes('html')) throw new Error('unsupported-content');
  const body = await readBodyWithin(res, OGP_MAX_BYTES);
  if (!body) throw new Error('too-large');
  return parseOgpHtml(new TextDecoder().decode(body), url);
}

const IMAGE_TIMEOUT_MS = 10_000;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
};

/** 外部画像を取得する。応答がエラー・画像以外・10MB 超なら null、宛先の拒否と通信失敗は例外。 */
export async function fetchRemoteImage(url: string): Promise<{ data: Buffer; ext: string } | null> {
  const res = await safeFetch(url, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
  if (!res.ok) return null;
  const ext = IMAGE_EXTENSIONS[(res.headers.get('content-type') ?? '').split(';')[0].trim()];
  if (!ext) return null;
  const data = await readBodyWithin(res, IMAGE_MAX_BYTES);
  return data ? { data, ext } : null;
}
