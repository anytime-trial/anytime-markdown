import { NextResponse } from 'next/server';

import { DOCS_BUCKET, DOCS_PREFIX, s3Client } from '../../../lib/s3Client';
import { listAllObjects } from '../../../lib/s3List';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!DOCS_BUCKET) {
    return NextResponse.json(
      { error: 'S3_DOCS_BUCKET is not configured' },
      { status: 500 },
    );
  }

  try {
    const objects = await listAllObjects(s3Client, DOCS_BUCKET, DOCS_PREFIX);

    const files = objects
      .filter((obj) => obj.Key && obj.Key !== DOCS_PREFIX && !obj.Key.endsWith('/') && !obj.Key.endsWith('.json'))
      .map((obj) => ({
        key: obj.Key ?? "",
        name: (obj.Key ?? "").slice(DOCS_PREFIX.length),
        lastModified: obj.LastModified?.toISOString() ?? '',
        size: obj.Size ?? 0,
      }));

    return NextResponse.json({ files }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (e) {
    console.error('Failed to list S3 objects:', e);
    return NextResponse.json(
      { error: 'Failed to list documents' },
      { status: 500 },
    );
  }
}
