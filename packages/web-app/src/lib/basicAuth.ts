import { timingSafeEqual } from 'node:crypto';

import { NextRequest, NextResponse } from 'next/server';

const CMS_USER = process.env.CMS_BASIC_USER ?? '';
const CMS_PASSWORD = process.env.CMS_BASIC_PASSWORD ?? '';

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // 長さが異なっても一定時間の比較を行う
    timingSafeEqual(bufA, Buffer.alloc(bufA.length));
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Basic 認証を検証する。
 * 認証失敗時は 401 レスポンスを返す。成功時は null を返す。
 */
export function checkBasicAuth(request: NextRequest): NextResponse | null {
  if (!CMS_USER || !CMS_PASSWORD) {
    return NextResponse.json(
      { error: 'CMS authentication is not configured' },
      { status: 500 },
    );
  }

  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Basic ')) return unauthorized('Authentication required');

  // RFC 7617: user-id にコロンは入らず、password には入り得る。最初のコロンで分ける
  const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf-8');
  const separator = decoded.indexOf(':');
  if (separator < 0) return unauthorized('Invalid credentials');
  const user = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);

  // 片方が一致しなくても両方を比較し、どちらが違ったかを応答時間から読ませない
  const userOk = safeEqual(user, CMS_USER);
  const passwordOk = safeEqual(password, CMS_PASSWORD);
  if (!userOk || !passwordOk) return unauthorized('Invalid credentials');

  return null;
}

function unauthorized(message: string): NextResponse {
  return new NextResponse(JSON.stringify({ error: message }), {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="CMS"',
      'Content-Type': 'application/json',
    },
  });
}
