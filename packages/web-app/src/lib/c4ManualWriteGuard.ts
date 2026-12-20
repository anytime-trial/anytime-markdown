import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { checkBasicAuth } from './basicAuth';

/**
 * C4 手動編集 API の書き込み前に呼ぶ。拒否するときは応答を、通すときは null を返す。
 *
 * NEXT_PUBLIC_SHOW_UNLIMITED は UI の出し分け用の公開フラグで、認可には使えない
 * （service role で RLS を迂回して書き込むため、サーバー側で認証する）。
 * 認証は CMS の書き込みと同じ Basic 認証を使う。OAuth のサインインは誰でも通れて、
 * 編集者を区別できないため採らない。
 */
export function guardC4ManualWrite(request: NextRequest): NextResponse | null {
  if (process.env.NEXT_PUBLIC_SHOW_UNLIMITED !== '1') {
    return new NextResponse('Forbidden', { status: 403 });
  }
  return checkBasicAuth(request);
}
