import { type NextRequest, NextResponse } from "next/server";

import { fetchWithRetry, validateGitHubRepo } from "../../../../lib/fetchWithRetry";
import { getGitHubToken } from "../../../../lib/githubAuth";

/**
 * Contents API の URL を組み立てる。path に `.`・`..`・空のセグメントがあれば null。
 *
 * セグメントごとの encodeURIComponent は `..` をそのまま残し、URL の正規化で
 * /contents の外（collaborators 等）へ遡らせてしまうため、セグメント単位で拒否する。
 * ref は文字列連結でなく searchParams で渡し、別のクエリパラメータを足させない。
 */
function buildContentsUrl(repo: string, path: string, ref?: string): URL | null {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  const segments = trimmed === "" ? [] : trimmed.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) return null;
  const url = new URL(`https://api.github.com/repos/${repo}/contents/`);
  url.pathname += segments.map((seg) => encodeURIComponent(seg)).join("/");
  if (ref) url.searchParams.set("ref", ref);
  return url;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = await getGitHubToken();
  if (!token) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  const { searchParams } = request.nextUrl;
  const repo = searchParams.get("repo");
  const path = searchParams.get("path");
  const ref = searchParams.get("ref");
  if (!repo || !validateGitHubRepo(repo) || path === null || !ref) {
    return NextResponse.json({ error: "Invalid or missing params" }, { status: 400 });
  }
  const contentsUrl = buildContentsUrl(repo, path, ref);
  if (!contentsUrl) {
    return NextResponse.json({ error: "Invalid or missing params" }, { status: 400 });
  }
  const res = await fetchWithRetry(
    contentsUrl.toString(),
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.v3+json",
      },
    },
  );
  if (!res.ok) {
    return NextResponse.json(
      { error: "GitHub API error" },
      { status: res.status },
    );
  }
  const data = await res.json();
  // Directory listing: GitHub returns an array
  if (Array.isArray(data)) {
    return NextResponse.json(
      data.map((item: Record<string, unknown>) => ({
        name: item.name,
        path: item.path,
        type: item.type,
      })),
      { headers: { "Cache-Control": "private, max-age=60" } },
    );
  }
  // Single file: decode base64 content
  const { content: raw, sha } = data as { content?: string | null; sha?: string };
  const content = raw ? Buffer.from(raw, "base64").toString("utf-8") : "";
  // sha は保存時の版の照合に使う。キャッシュした古い版を返すと、自分の保存の後でも競合になる
  return NextResponse.json(
    { content, sha },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** GitHub Contents API でファイルを作成、または指定された版を更新する。 */
export async function PUT(request: NextRequest): Promise<NextResponse> {
  const token = await getGitHubToken();
  if (!token) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  const body = (await request.json()) as {
    repo?: string;
    path?: string;
    content?: string;
    message?: string;
    branch?: string;
    sha?: string;
  };
  const { repo, path, content, message, branch, sha } = body;
  if (!repo || !validateGitHubRepo(repo) || !path) {
    return NextResponse.json({ error: "Invalid or missing params" }, { status: 400 });
  }
  const contentsUrl = buildContentsUrl(repo, path);
  if (!contentsUrl) {
    return NextResponse.json({ error: "Invalid or missing params" }, { status: 400 });
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github.v3+json",
  };

  // sha を省略するのは新規作成時だけ。最新 sha を補うと編集中の他者の変更を上書きしてしまう。
  const res = await fetchWithRetry(
    contentsUrl.toString(),
    {
      method: "PUT",
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: message ?? (sha ? `Update ${path}` : `Create ${path}`),
        content: Buffer.from(content ?? "").toString("base64"),
        ...(sha ? { sha } : {}),
        ...(branch ? { branch } : {}),
      }),
    },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => null) as { message?: string } | null;
    const error = err?.message ?? "GitHub API error";
    if (!sha && (res.status === 409 || res.status === 422)) {
      return NextResponse.json({ error }, { status: 409 });
    }
    if (res.status === 409) {
      const shaUrl = new URL(contentsUrl);
      if (branch) shaUrl.searchParams.set("ref", branch);
      let latestSha: string | null = null;
      try {
        const latest = await fetchWithRetry(shaUrl.toString(), { headers });
        if (latest.ok) {
          const file = await latest.json() as { sha?: string };
          latestSha = file.sha ?? null;
        }
      } catch (cause) {
        console.warn("GitHub の競合後に最新 sha を取得できませんでした", cause);
      }
      return NextResponse.json({ error, sha: latestSha }, { status: 409 });
    }
    return NextResponse.json({ error }, { status: res.status });
  }
  const data = await res.json() as {
    content?: { path?: string; sha?: string };
    commit?: { sha?: string; message?: string; author?: { name?: string; date?: string } };
  };
  return NextResponse.json({
    path: data.content?.path,
    sha: data.content?.sha,
    commit: data.commit ? {
      sha: data.commit.sha,
      message: data.commit.message,
      author: data.commit.author?.name,
      date: data.commit.author?.date,
    } : undefined,
  });
}
