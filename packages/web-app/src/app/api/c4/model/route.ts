import type { CommunityRow } from "@anytime-markdown/trail-activity/c4";
import { buildFeatureMatrixFromCommunities, fetchC4Model } from "@anytime-markdown/trail-activity/c4";
import { createClient } from '@supabase/supabase-js';
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { createC4ModelStore,NO_STORE_HEADERS, resolveRepoId } from "../../../../lib/api-helpers";
import { resolveSupabaseEnv } from "../../../../lib/supabase-env";

export const dynamic = 'force-dynamic';

/** unknown 値を安全に文字列化する。オブジェクトは [object Object] ではなく JSON 化する (S6551)。 */
function asText(v: unknown): string {
  return typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
}

/**
 * GET /api/c4/model?release=...&repo=...
 *
 * 拡張機能の TrailDataServer の /api/c4/model と互換のエンドポイント。
 * 返却形状: { model, boundaries, featureMatrix?, commitId? } | 204 No Content
 *
 * Supabase 専用エンドポイント。
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const release = request.nextUrl.searchParams.get("release") ?? "current";
  const repo = request.nextUrl.searchParams.get("repo") ?? undefined;

  const store = createC4ModelStore();
  if (!store) return new NextResponse(null, { status: 204 });

  try {
    const payload = await fetchC4Model(store, release, repo);
    if (!payload) return new NextResponse(null, { status: 204 });

    if (repo && release === 'current') {
      const env = resolveSupabaseEnv();
      if (env) {
        const supabase = createClient(env.url, env.anonKey);
        // コミュニティ表は repo_id キー。repo_name → repo_id を解決する (未登録なら featureMatrix を付けず base を返す)。
        const repoId = await resolveRepoId(supabase, repo);
        if (repoId == null) return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
        const { data: communities } = await supabase
          .from('trail_current_code_graph_communities')
          .select('community_id,name,label,mappings_json')
          .eq('repo_id', repoId);
        const communityRows: CommunityRow[] = (communities ?? []).map((c: Record<string, unknown>) => ({
          community_id: Number(c.community_id ?? 0),
          name: asText(c.name ?? ''),
          label: asText(c.label ?? ''),
          mappings_json: c.mappings_json == null ? null : asText(c.mappings_json),
        }));
        const featureMatrix = buildFeatureMatrixFromCommunities(communityRows);
        const responsePayload: Record<string, unknown> = { ...payload };
        if (featureMatrix) responsePayload.featureMatrix = featureMatrix;
        return NextResponse.json(responsePayload, { headers: NO_STORE_HEADERS });
      }
    }

    return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
  } catch (e) {
    console.error('[/api/c4/model] error', e);
    return new NextResponse(null, { status: 204 });
  }
}
