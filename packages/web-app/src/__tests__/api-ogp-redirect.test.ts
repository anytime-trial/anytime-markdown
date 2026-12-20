/**
 * @jest-environment node
 */
/**
 * リダイレクト後のページでは、相対 URL を最終 URL 基準で解決する。
 */
const mockSafeFetch = jest.fn();

jest.mock("../lib/ssrfGuard", () => ({
    assertSafeUrl: jest.fn().mockResolvedValue(undefined),
    safeFetch: mockSafeFetch,
}));

import { GET } from "../app/api/ogp/route";

test("resolves og:image against the URL reached after redirects", async () => {
    mockSafeFetch.mockResolvedValue({
        response: new Response('<html><head><meta property="og:image" content="img/cover.png"></head></html>', {
            headers: { "content-type": "text/html" },
        }),
        url: "https://blog.example.net/2026/post/",
    });

    const res = await GET(new Request(`http://localhost/api/ogp?url=${encodeURIComponent("http://example.com/post")}`));
    const body = await res.json();

    expect(body.image).toBe("https://blog.example.net/2026/post/img/cover.png");
    expect(body.url).toBe("https://blog.example.net/2026/post/");
});
