import { createCmsConfig, createS3Client } from '@anytime-markdown/cms-core';
import { GetObjectCommand } from '@aws-sdk/client-s3';

import type { LayoutData } from '../types/layout';

const cmsConfig = createCmsConfig();

export const s3Client = createS3Client(cmsConfig);
export const DOCS_BUCKET = cmsConfig.bucket;
export const DOCS_PREFIX = cmsConfig.docsPrefix;
export const CLOUDFRONT_URL = process.env.CLOUDFRONT_DOCS_URL ?? '';

const LAYOUT_KEY = DOCS_PREFIX + '_layout.json';

/**
 * CloudFront 経由でオブジェクトを取得する。
 * CLOUDFRONT_DOCS_URL が未設定の場合は null を返し、呼び出し元で S3 SDK にフォールバックする。
 */
export async function fetchFromCdn(key: string): Promise<string | null> {
  if (!CLOUDFRONT_URL) return null;

  // SSRF 対策: パストラバーサル・プロトコル注入を防止
  if (key.includes('..') || key.includes('://') || key.includes('\0')) return null;

  const base = new URL(CLOUDFRONT_URL);
  const target = new URL(`${CLOUDFRONT_URL}/${key}`);
  if (target.origin !== base.origin) return null;
  // パス正規化後もプレフィックス内に収まることを検証
  if (!target.pathname.startsWith(base.pathname)) return null;

  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), 10_000);
  // バリデーション済みのオリジンとパスから URL を再構築（SSRF 対策）
  const safeUrl = `${base.origin}${target.pathname}`;
  try {
    const res = await fetch(safeUrl, { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return null;
    return await res.text();
  } catch (e: unknown) {
    // CDN の障害は S3 で代替できるので、例外で文書の取得全体を失敗させない
    console.warn(`[${new Date().toISOString()}] [WARN] CDN fetch failed, falling back to S3 (key=${key}):`, e);
    return null;
  } finally {
    clearTimeout(timerId);
  }
}

export async function fetchLayoutData(): Promise<LayoutData> {
  if (!DOCS_BUCKET && !CLOUDFRONT_URL) {
    return { categories: [] };
  }

  try {
    // _layout.json は頻繁に更新されるため CDN キャッシュをスキップし S3 から直接取得
    if (!DOCS_BUCKET) return { categories: [] };
    const response = await s3Client.send(
      new GetObjectCommand({ Bucket: DOCS_BUCKET, Key: LAYOUT_KEY }),
    );
    const body = await response.Body?.transformToString('utf-8');
    if (!body) return { categories: [] };

    const data = JSON.parse(body) as LayoutData;
    return {
      categories: (data.categories ?? []).sort((a, b) => a.order - b.order),
      siteDescription: data.siteDescription,
    };
  } catch (e: unknown) {
    if (e instanceof Error && e.name === 'NoSuchKey') {
      return { categories: [] };
    }
    throw e;
  }
}
