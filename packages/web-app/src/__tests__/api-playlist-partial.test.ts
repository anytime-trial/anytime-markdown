/**
 * @jest-environment node
 */
/**
 * プレイリストへの追加が途中で失敗したら、作りかけのプレイリストを残さない（レビュー指摘 #14）。
 * 残ってしまった場合はその ID を返す。件数に上限を設ける。
 */
import { NextRequest } from "next/server";

jest.mock("../lib/githubAuth", () => ({
  getYouTubeToken: jest.fn().mockResolvedValue("yt-token"),
  getSpotifyToken: jest.fn().mockResolvedValue("sp-token"),
}));

import { POST as youtubePost } from "../app/api/youtube/playlist/route";
import { POST as spotifyPost } from "../app/api/spotify/playlist/route";

type Handler = (url: string, init?: RequestInit) => Response;
const calls: { url: string; method: string }[] = [];

function installFetch(handler: Handler) {
  calls.length = 0;
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET" });
    return handler(url, init);
  }) as unknown as typeof fetch;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const post = (url: string, body: unknown) =>
  new NextRequest(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

describe("POST /api/youtube/playlist", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`);

  test("追加が途中で失敗したら作ったプレイリストを消し、失敗を返す", async () => {
    let added = 0;
    installFetch((url, init) => {
      if (url.includes("/playlists?part=")) return json({ id: "PL1" });
      if (url.includes("/playlistItems")) return ++added <= 2 ? json({}) : json({ error: "quotaExceeded" }, 403);
      if (url.includes("/playlists?id=PL1") && init?.method === "DELETE") return new Response(null, { status: 204 });
      return json({}, 404);
    });

    const res = await youtubePost(post("http://localhost/api/youtube/playlist", { name: "n", videoIds: ids(5) }));

    expect(res.status).toBe(403);
    expect(calls.some((c) => c.method === "DELETE" && c.url.includes("id=PL1"))).toBe(true);
    expect((await res.json()).playlistId).toBeUndefined();
  });

  test("消せなかったときは残ったプレイリストの ID を返す", async () => {
    installFetch((url) => {
      if (url.includes("/playlists?part=")) return json({ id: "PL1" });
      if (url.includes("/playlistItems")) return json({}, 403);
      return json({}, 500);
    });

    const res = await youtubePost(post("http://localhost/api/youtube/playlist", { name: "n", videoIds: ids(2) }));

    const body = await res.json();
    expect(res.status).toBe(403);
    expect(body.playlistId).toBe("PL1");
    expect(body.youtubeUrl).toBe("https://www.youtube.com/playlist?list=PL1");
  });

  test("上限を超える件数は作成前に拒否する", async () => {
    installFetch(() => json({}));
    const res = await youtubePost(post("http://localhost/api/youtube/playlist", { name: "n", videoIds: ids(51) }));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("POST /api/spotify/playlist", () => {
  const uris = (n: number) => Array.from({ length: n }, (_, i) => `spotify:track:${i}`);

  test("追加が途中で失敗したら作ったプレイリストを外し、失敗を返す", async () => {
    let chunk = 0;
    installFetch((url, init) => {
      if (url.endsWith("/v1/me")) return json({ id: "me" });
      if (url.endsWith("/users/me/playlists")) return json({ id: "P1", external_urls: { spotify: "https://open.spotify.com/playlist/P1" } });
      if (url.endsWith("/playlists/P1/tracks")) return ++chunk === 1 ? json({}) : json({}, 429);
      if (url.endsWith("/playlists/P1/followers") && init?.method === "DELETE") return new Response(null, { status: 200 });
      return json({}, 404);
    });

    const res = await spotifyPost(post("http://localhost/api/spotify/playlist", { name: "n", trackUris: uris(150) }));

    expect(res.status).toBe(429);
    expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/playlists/P1/followers"))).toBe(true);
    expect((await res.json()).playlistId).toBeUndefined();
  });

  test("外せなかったときは残ったプレイリストの ID と URL を返す", async () => {
    installFetch((url) => {
      if (url.endsWith("/v1/me")) return json({ id: "me" });
      if (url.endsWith("/users/me/playlists")) return json({ id: "P1", external_urls: { spotify: "https://open.spotify.com/playlist/P1" } });
      if (url.endsWith("/playlists/P1/tracks")) return json({}, 500);
      return json({}, 500);
    });

    const res = await spotifyPost(post("http://localhost/api/spotify/playlist", { name: "n", trackUris: uris(1) }));

    const body = await res.json();
    expect(body.playlistId).toBe("P1");
    expect(body.spotifyUrl).toBe("https://open.spotify.com/playlist/P1");
  });

  test("上限を超える件数は作成前に拒否する", async () => {
    installFetch(() => json({}));
    const res = await spotifyPost(post("http://localhost/api/spotify/playlist", { name: "n", trackUris: uris(501) }));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("追加中の通信例外（相互レビュー B）", () => {
  test("YouTube: 追加の fetch が reject しても作ったプレイリストを消す", async () => {
    calls.length = 0;
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.includes("/playlists?part=")) return json({ id: "PL1" });
      if (url.includes("/playlistItems")) throw new TypeError("fetch failed");
      if (url.includes("/playlists?id=PL1") && init?.method === "DELETE") return new Response(null, { status: 204 });
      return json({}, 404);
    }) as unknown as typeof fetch;

    const res = await youtubePost(post("http://localhost/api/youtube/playlist", { name: "n", videoIds: ["v1"] }));

    expect(res.status).toBe(502);
    expect(calls.some((c) => c.method === "DELETE" && c.url.includes("id=PL1"))).toBe(true);
  });

  test("Spotify: 追加の fetch が reject し、外せなければ ID と URL を返す", async () => {
    calls.length = 0;
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.endsWith("/v1/me")) return json({ id: "me" });
      if (url.endsWith("/users/me/playlists")) return json({ id: "P1", external_urls: { spotify: "https://open.spotify.com/playlist/P1" } });
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;

    const res = await spotifyPost(post("http://localhost/api/spotify/playlist", { name: "n", trackUris: ["spotify:track:1"] }));

    const body = await res.json();
    expect(res.status).toBe(502);
    expect(body.playlistId).toBe("P1");
    expect(body.spotifyUrl).toBe("https://open.spotify.com/playlist/P1");
  });
});
