import { createClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { guardC4ManualWrite } from '../../../../lib/c4ManualWriteGuard';
import { resolveSupabaseServiceEnv } from '../../../../lib/supabase-env';
import { resolveRepoId } from '../../../../lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const denied = guardC4ManualWrite(request);
  if (denied) return denied;
  const repoName = request.nextUrl.searchParams.get('repoName');
  if (!repoName) return new NextResponse('repoName required', { status: 400 });

  const body = await request.json() as Record<string, unknown>;
  if (!body.fromId || !body.toId) {
    return new NextResponse('fromId and toId required', { status: 400 });
  }

  const env = resolveSupabaseServiceEnv();
  if (!env) return new NextResponse('Supabase not configured', { status: 503 });
  const supabase = createClient(env.url, env.serviceRoleKey);
  const repoId = await resolveRepoId(supabase, repoName);
  if (repoId == null) return new NextResponse('unknown repo', { status: 404 });

  const { data: existing } = await supabase
    .from('trail_c4_manual_relationships')
    .select('rel_id')
    .eq('repo_id', repoId)
    .like('rel_id', 'rel_manual_%');
  const maxN = (existing ?? []).reduce((m: number, row: { rel_id: string }) => {
    const n = Number.parseInt(row.rel_id.substring('rel_manual_'.length), 10);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  const id = `rel_manual_${maxN + 1}`;
  const now = new Date().toISOString();

  const { error } = await supabase
    .from('trail_c4_manual_relationships')
    .insert({
      repo_id: repoId, rel_id: id,
      from_id: body.fromId, to_id: body.toId,
      label: body.label ?? null, technology: body.technology ?? null,
      updated_at: now,
    });
  if (error) return new NextResponse(error.message, { status: 500 });

  return NextResponse.json({
    relationship: {
      id, fromId: body.fromId, toId: body.toId,
      label: body.label, technology: body.technology, updatedAt: now,
    },
  }, { status: 201 });
}
