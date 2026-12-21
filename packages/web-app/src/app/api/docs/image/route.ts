import { GetObjectCommand } from '@aws-sdk/client-s3';
import { NextRequest, NextResponse } from 'next/server';

import { isKeyUnderPrefixes } from '../../../../lib/objectKey';
import { REPORTS_PREFIX } from '../../../../lib/reportClient';
import { DOCS_BUCKET, DOCS_PREFIX, s3Client } from '../../../../lib/s3Client';

export const dynamic = 'force-dynamic';

const ALLOWED_EXTENSIONS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/**
 * 画像はアプリと同じ origin から返るため、SVG を直接開かれてもスクリプトを動かさない。
 * proxy の matcher は /api を除外しており、サイト全体の CSP はここに掛からない。
 * SVG を受け付けない案は、既存文書の図を壊すため採らない。
 */
const IMAGE_SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  'X-Content-Type-Options': 'nosniff',
};

export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get('key');

  if (!key) {
    return NextResponse.json({ error: 'key parameter is required' }, { status: 400 });
  }

  // 文書（docs/）とレポート（reports/）の画像だけを返す。パストラバーサルもここで止める
  if (!isKeyUnderPrefixes(key, [DOCS_PREFIX, REPORTS_PREFIX])) {
    return NextResponse.json({ error: 'Invalid key' }, { status: 400 });
  }

  const ext = key.slice(key.lastIndexOf('.')).toLowerCase();
  const contentType = ALLOWED_EXTENSIONS[ext];
  if (!contentType) {
    return NextResponse.json({ error: 'Unsupported image format' }, { status: 400 });
  }

  if (!DOCS_BUCKET) {
    return NextResponse.json(
      { error: 'S3_DOCS_BUCKET is not configured' },
      { status: 500 },
    );
  }

  try {
    const command = new GetObjectCommand({
      Bucket: DOCS_BUCKET,
      Key: key,
    });
    const response = await s3Client.send(command);
    const bodyBytes = await response.Body?.transformToByteArray();

    if (!bodyBytes) {
      return NextResponse.json({ error: 'Image not found' }, { status: 404 });
    }

    return new NextResponse(Buffer.from(bodyBytes), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        'CDN-Cache-Control': 'public, max-age=86400',
        ...IMAGE_SECURITY_HEADERS,
      },
    });
  } catch (e: unknown) {
    if (e instanceof Error && e.name === 'NoSuchKey') {
      return NextResponse.json({ error: 'Image not found' }, { status: 404 });
    }
    console.error('Failed to get S3 image:', e);
    return NextResponse.json(
      { error: 'Failed to load image' },
      { status: 500 },
    );
  }
}
