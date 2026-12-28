/**
 * /api/github/content (GET / PUT) のユニットテスト
 *
 * GitHub 認証と fetchWithRetry をモックし、コンテンツ CRUD 操作を検証する。
 */

const mockGetGitHubToken = jest.fn();
const mockFetchWithRetry = jest.fn();
const mockValidateGitHubRepo = jest.fn();

jest.mock("../lib/githubAuth", () => ({
  getGitHubToken: mockGetGitHubToken,
}));

jest.mock("../lib/fetchWithRetry", () => ({
  fetchWithRetry: mockFetchWithRetry,
  validateGitHubRepo: mockValidateGitHubRepo,
}));

jest.mock("next/server", () => {
  class MockNextRequest {
    nextUrl: URL;
    private _body: unknown;
    constructor(url: string, init?: { method?: string; body?: string }) {
      this.nextUrl = new URL(url);
      this._body = init?.body ? JSON.parse(init.body) : undefined;
    }
    async json() {
      return this._body;
    }
  }
  return {
    NextResponse: {
      json: jest.fn((body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
        body: JSON.stringify(body),
        status: init?.status ?? 200,
        headers: init?.headers ?? {},
      })),
    },
    NextRequest: MockNextRequest,
  };
});

beforeEach(() => {
  mockGetGitHubToken.mockReset();
  mockFetchWithRetry.mockReset();
  mockValidateGitHubRepo.mockReset();
  mockValidateGitHubRepo.mockReturnValue(true);
});

function createRequest(params?: Record<string, string>) {
  const { NextRequest } = jest.requireMock("next/server");
  const url = new URL("http://localhost:3000/api/github/content");
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }
  }
  return new NextRequest(url.toString());
}

function createBodyRequest(body: Record<string, unknown>) {
  const { NextRequest } = jest.requireMock("next/server");
  const url = "http://localhost:3000/api/github/content";
  return new NextRequest(url, { body: JSON.stringify(body) });
}

type MockRes = { body: string; status: number; headers: Record<string, string> };

async function callGET(request: unknown) {
  const mod = await import("../app/api/github/content/route");
  return mod.GET(request as import("next/server").NextRequest);
}

async function callPUT(request: unknown) {
  const mod = await import("../app/api/github/content/route");
  return mod.PUT(request as import("next/server").NextRequest);
}

// ─── GET ─────────────────────────────────────────────────────────────────────

describe("GET /api/github/content", () => {
  it("ディレクトリ一覧を返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve([
          { name: "README.md", path: "README.md", type: "file" },
          { name: "docs", path: "docs", type: "dir" },
        ]),
    });

    const req = createRequest({ repo: "user/repo", path: "", ref: "main" });
    const res = (await callGET(req)) as unknown as MockRes;
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body).toHaveLength(2);
    expect(body[0]).toEqual({ name: "README.md", path: "README.md", type: "file" });
  });

  it("単一ファイルの内容をデコードして返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    const encoded = Buffer.from("Hello World").toString("base64");
    mockFetchWithRetry.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ content: encoded }),
    });

    const req = createRequest({ repo: "user/repo", path: "README.md", ref: "main" });
    const res = (await callGET(req)) as unknown as MockRes;
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ content: "Hello World" });
  });

  it("単一ファイルの本文と同じ版の sha を返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockResolvedValue({
      ok: true,
      json: async () => ({ content: Buffer.from("本文").toString("base64"), sha: "opened-sha" }),
    });

    const req = createRequest({ repo: "user/repo", path: "README.md", ref: "main" });
    const res = (await callGET(req)) as unknown as MockRes;
    expect(JSON.parse(res.body)).toEqual({ content: "本文", sha: "opened-sha" });
  });

  it("content が null の場合は空文字を返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ content: null }),
    });

    const req = createRequest({ repo: "user/repo", path: "empty.md", ref: "main" });
    const res = (await callGET(req)) as unknown as MockRes;
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ content: "" });
  });

  it("未認証の場合は 401 を返す", async () => {
    mockGetGitHubToken.mockResolvedValue(null);
    const req = createRequest({ repo: "user/repo", path: "", ref: "main" });
    const res = (await callGET(req)) as unknown as MockRes;
    expect(res.status).toBe(401);
  });

  it("パラメータ不足の場合は 400 を返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    const req = createRequest({ repo: "user/repo" }); // path, ref 不足
    const res = (await callGET(req)) as unknown as MockRes;
    expect(res.status).toBe(400);
  });

  it("無効な repo 名の場合は 400 を返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockValidateGitHubRepo.mockReturnValue(false);
    const req = createRequest({ repo: "invalid", path: "", ref: "main" });
    const res = (await callGET(req)) as unknown as MockRes;
    expect(res.status).toBe(400);
  });

  it("GitHub API エラーの場合はそのステータスを返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockResolvedValue({ ok: false, status: 404 });
    const req = createRequest({ repo: "user/repo", path: "missing.md", ref: "main" });
    const res = (await callGET(req)) as unknown as MockRes;
    expect(res.status).toBe(404);
  });

  it("パス内の特殊文字をエンコードする", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ content: null }),
    });

    const req = createRequest({ repo: "user/repo", path: "docs/日本語.md", ref: "main" });
    await callGET(req);
    const url = mockFetchWithRetry.mock.calls[0][0] as string;
    expect(url).toContain("%E6%97%A5%E6%9C%AC%E8%AA%9E.md");
  });
});

// ─── PUT ─────────────────────────────────────────────────────────────────────

describe("PUT /api/github/content", () => {
  it("ファイルを作成する", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          content: { path: "new.md", sha: "abc123" },
          commit: { sha: "c1", message: "Create new.md", author: { name: "user", date: "2025-01-01" } },
        }),
    });

    const req = createBodyRequest({
      repo: "user/repo",
      path: "new.md",
      content: "Hello",
      branch: "main",
    });
    const res = (await callPUT(req)) as unknown as MockRes;
    expect(res.status).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.path).toBe("new.md");
    expect(body.sha).toBe("abc123");
    expect(body.commit.sha).toBe("c1");
    expect(mockFetchWithRetry).toHaveBeenCalledTimes(1);
    const { method, body: payload } = mockFetchWithRetry.mock.calls[0][1];
    expect(method).toBe("PUT");
    expect(JSON.parse(payload)).not.toHaveProperty("sha");
  });

  it.each([409, 422])("sha 無しで既存ファイルへの PUT が %i のとき最新 sha を取得せず競合を返す", async (status) => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockImplementation(async (_url, init) =>
      init.method === "PUT"
        ? { ok: false, status, json: async () => ({ message: "sha required" }) }
        : { ok: true, json: async () => ({ sha: "existing-sha" }) },
    );

    const req = createBodyRequest({
      repo: "user/repo",
      path: "existing.md",
      content: "Updated",
      branch: "main",
    });
    const res = (await callPUT(req)) as unknown as MockRes;
    expect(res.status).toBe(409);
    expect(mockFetchWithRetry).toHaveBeenCalledTimes(1);
    const { method, body } = mockFetchWithRetry.mock.calls[0][1];
    expect(method).toBe("PUT");
    expect(JSON.parse(body)).not.toHaveProperty("sha");
  });

  it("開いた時点の sha で更新し新しいファイルの sha を返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          content: { path: "existing.md", sha: "new-sha" },
          commit: { sha: "c2", message: "Update existing.md", author: { name: "user", date: "2025-01-01" } },
        }),
    });

    const req = createBodyRequest({
      repo: "user/repo",
      path: "existing.md",
      content: "Updated",
      branch: "main",
      sha: "opened-sha",
    });
    const res = (await callPUT(req)) as unknown as MockRes;
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).sha).toBe("new-sha");
    expect(mockFetchWithRetry).toHaveBeenCalledTimes(1);
    const putCall = mockFetchWithRetry.mock.calls[0];
    expect(putCall[1].method).toBe("PUT");
    const putBody = JSON.parse(putCall[1].body);
    expect(putBody.sha).toBe("opened-sha");
  });

  it("未認証の場合は 401 を返す", async () => {
    mockGetGitHubToken.mockResolvedValue(null);
    const req = createBodyRequest({ repo: "user/repo", path: "test.md" });
    const res = (await callPUT(req)) as unknown as MockRes;
    expect(res.status).toBe(401);
  });

  it("パラメータ不足の場合は 400 を返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    const req = createBodyRequest({ repo: "user/repo" }); // path 不足
    const res = (await callPUT(req)) as unknown as MockRes;
    expect(res.status).toBe(400);
  });

  it("GitHub API エラーの場合はエラーメッセージを返す", async () => {
    mockGetGitHubToken.mockResolvedValue("test-token");
    mockFetchWithRetry.mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: () => Promise.resolve({ message: "Validation Failed" }),
    });

    const req = createBodyRequest({
      repo: "user/repo",
      path: "test.md",
      content: "x",
      branch: "main",
      sha: "opened-sha",
    });
    const res = (await callPUT(req)) as unknown as MockRes;
    expect(res.status).toBe(422);
    expect(JSON.parse(res.body)).toEqual({ error: "Validation Failed" });
  });
});

describe("/api/github/content: 別の GitHub API への誘導を防ぐ（レビュー指摘 #5）", () => {
  async function load() {
    return import("../app/api/github/content/route");
  }
  function makeReq(url: string, init?: { method?: string; body?: string }) {
    const { NextRequest } = jest.requireMock("next/server");
    return new NextRequest(url, init);
  }

  test.each(["../collaborators/attacker", "a/../../hooks", "./x", "a//b"])(
    "PUT で path=%s を拒否し GitHub を呼ばない",
    async (path) => {
      mockGetGitHubToken.mockResolvedValue("tok");
      const { PUT } = await load();
      const res = await PUT(makeReq("http://localhost/api/github/content", {
        method: "PUT",
        body: JSON.stringify({ repo: "o/r", path, content: "x" }),
      }));
      expect(res.status).toBe(400);
      expect(mockFetchWithRetry).not.toHaveBeenCalled();
    },
  );

  test("GET で path の .. を拒否する", async () => {
    mockGetGitHubToken.mockResolvedValue("tok");
    const { GET } = await load();
    const res = await GET(makeReq("http://localhost/api/github/content?repo=o/r&path=../hooks&ref=main"));
    expect(res.status).toBe(400);
    expect(mockFetchWithRetry).not.toHaveBeenCalled();
  });

  test("GET の ref はクエリ値として符号化し、パラメータを足させない", async () => {
    mockGetGitHubToken.mockResolvedValue("tok");
    mockFetchWithRetry.mockResolvedValue({ ok: true, json: async () => ({ content: "" }) });
    const { GET } = await load();
    await GET(makeReq(`http://localhost/api/github/content?repo=o/r&path=a.md&ref=${encodeURIComponent("main&per_page=1")}`));
    const calledUrl = new URL(String(mockFetchWithRetry.mock.calls[0][0]));
    expect(calledUrl.pathname).toBe("/repos/o/r/contents/a.md");
    expect(calledUrl.searchParams.get("ref")).toBe("main&per_page=1");
    expect(calledUrl.searchParams.get("per_page")).toBeNull();
  });

  test("PUT の 409 後に branch を符号化して最新 sha を取得し、再 PUT せず競合を返す", async () => {
    mockGetGitHubToken.mockResolvedValue("tok");
    mockFetchWithRetry
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ message: "sha mismatch" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ sha: "latest-sha" }) });
    const { PUT } = await load();
    const res = await PUT(makeReq("http://localhost/api/github/content", {
      method: "PUT",
      body: JSON.stringify({ repo: "o/r", path: "a.md", content: "x", branch: "dev&x=1", sha: "opened-sha" }),
    }));
    expect(res.status).toBe(409);
    expect(JSON.parse((res as unknown as MockRes).body)).toEqual({ error: "sha mismatch", sha: "latest-sha" });
    expect(mockFetchWithRetry).toHaveBeenCalledTimes(2);
    expect(mockFetchWithRetry.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["PUT", "GET"]);
    const calledUrl = new URL(String(mockFetchWithRetry.mock.calls[1][0]));
    expect(calledUrl.searchParams.get("ref")).toBe("dev&x=1");
    expect(calledUrl.searchParams.get("x")).toBeNull();
  });
});
