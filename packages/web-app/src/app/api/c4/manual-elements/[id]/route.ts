import { createClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { guardC4ManualWrite } from '../../../../../lib/c4ManualWriteGuard';
import { resolveSupabaseServiceEnv } from '../../../../../lib/supabase-env';
import { resolveRepoId } from '../../../../../lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const denied = guardC4ManualWrite(request);
  if (denied) return denied;
  const { id } = await context.params;
  const repoName = request.nextUrl.searchParams.get('repoName');
  if (!repoName) return new NextResponse('repoName required', { status: 400 });

  const body = await request.json() as Record<string, unknown>;
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.name !== undefined) updates.name = body.name;
  if (body.description !== undefined) updates.description = body.description;
  if (body.external !== undefined) updates.external = body.external;

  const env = resolveSupabaseServiceEnv();
  if (!env) return new NextResponse('Supabase not configured', { status: 503 });
  const supabase = createClient(env.url, env.serviceRoleKey);
  const repoId = await resolveRepoId(supabase, repoName);
  if (repoId == null) return new NextResponse('unknown repo', { status: 404 });

  const { data, error } = await supabase
    .from('trail_c4_manual_elements')
    .update(updates)
    .eq('repo_id', repoId)
    .eq('element_id', id)
    .select()
    .single();
  if (error) return new NextResponse(error.message, { status: 404 });

  return NextResponse.json({
    element: {
      id: data.element_id, type: data.type, name: data.name,
      description: data.description ?? undefined, external: data.external,
      parentId: data.parent_id ?? null, updatedAt: data.updated_at,
    },
  });
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const denied = guardC4ManualWrite(request);
  if (denied) return denied;
  const { id } = await context.params;
  const repoName = request.nextUrl.searchParams.get('repoName');
  if (!repoName) return new NextResponse('repoName required', { status: 400 });

  const env = resolveSupabaseServiceEnv();
  if (!env) return new NextResponse('Supabase not configured', { status: 503 });
  const supabase = createClient(env.url, env.serviceRoleKey);
  const repoId = await resolveRepoId(supabase, repoName);
  if (repoId == null) return new NextResponse('unknown repo', { status: 404 });

  // id は URL 由来なので .or() のフィルタ文字列へ埋め込まない（カンマや括弧で条件を足せてしまう）
  for (const column of ['from_id', 'to_id'] as const) {
    const { error: relError } = await supabase
      .from('trail_c4_manual_relationships')
      .delete()
      .eq('repo_id', repoId)
      .eq(column, id);
    if (relError) return new NextResponse(relError.message, { status: 500 });
  }
  const { error } = await supabase
    .from('trail_c4_manual_elements')
    .delete()
    .eq('repo_id', repoId)
    .eq('element_id', id);
  if (error) return new NextResponse(error.message, { status: 500 });

  return new NextResponse(null, { status: 204 });
}
