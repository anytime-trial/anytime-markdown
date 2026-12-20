import { createClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { guardC4ManualWrite } from '../../../../../lib/c4ManualWriteGuard';
import { resolveSupabaseServiceEnv } from '../../../../../lib/supabase-env';
import { resolveRepoId } from '../../../../../lib/api-helpers';

export const dynamic = 'force-dynamic';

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

  const { error } = await supabase
    .from('trail_c4_manual_relationships')
    .delete()
    .eq('repo_id', repoId)
    .eq('rel_id', id);
  if (error) return new NextResponse(error.message, { status: 500 });

  return new NextResponse(null, { status: 204 });
}
