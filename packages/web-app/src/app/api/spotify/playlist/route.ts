import { NextRequest, NextResponse } from "next/server";

import { getSpotifyToken } from "../../../../lib/githubAuth";
import { chunkArray } from "../../../../lib/spotify";

interface CreatePlaylistBody {
  name: string;
  trackUris: string[];
}

/** 1 回に追加できる曲数。100 曲ずつ送るため、往復を 5 回までに抑える */
const MAX_TRACKS = 500;

/** 作りかけのプレイリストを外す（Spotify では所有者のフォロー解除が削除にあたる）。外せたら true */
async function unfollowPlaylist(token: string, playlistId: string): Promise<boolean> {
  try {
    const res = await fetch(
      `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/followers`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
    );
    if (res.ok) return true;
    console.warn(`[${new Date().toISOString()}] [WARN] spotify playlist cleanup failed (playlistId=${playlistId}, status=${res.status})`);
  } catch (e: unknown) {
    console.warn(`[${new Date().toISOString()}] [WARN] spotify playlist cleanup failed (playlistId=${playlistId})`, e);
  }
  return false;
}

/**
 * 曲を 100 件ずつ追加する。全件入れば null、失敗したら返す HTTP ステータスを返す。
 * 通信例外も失敗として扱い、呼び出し側の後始末へ流す。
 */
async function addTracks(token: string, playlistId: string, trackUris: readonly string[]): Promise<number | null> {
  try {
    for (const chunk of chunkArray([...trackUris], 100)) {
      const addRes = await fetch(`https://api.spotify.com/v1/playlists/${playlistId}/tracks`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ uris: chunk }),
      });
      if (!addRes.ok) return addRes.status;
    }
    return null;
  } catch (e: unknown) {
    console.warn(`[${new Date().toISOString()}] [WARN] spotify playlist track add failed (playlistId=${playlistId})`, e);
    return 502;
  }
}

export async function POST(req: NextRequest) {
  const token = await getSpotifyToken();
  if (!token) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json()) as CreatePlaylistBody;
  const { name, trackUris } = body;

  if (!name || !Array.isArray(trackUris) || trackUris.length === 0 || trackUris.length > MAX_TRACKS) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const meRes = await fetch("https://api.spotify.com/v1/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!meRes.ok) {
    return NextResponse.json({ error: "Failed to get user" }, { status: meRes.status });
  }
  const me = (await meRes.json()) as { id: string };

  const createRes = await fetch(`https://api.spotify.com/v1/users/${me.id}/playlists`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name, public: false }),
  });
  if (!createRes.ok) {
    return NextResponse.json(
      { error: "Failed to create playlist" },
      { status: createRes.status }
    );
  }
  const playlist = (await createRes.json()) as {
    id: string;
    external_urls: { spotify: string };
  };

  const failedStatus = await addTracks(token, playlist.id, trackUris);
  if (failedStatus !== null) {
    // 一部だけ入ったプレイリストを残すと、再試行のたびに同名のものが増える。
    // 外せなかったときは利用者が辿れるよう ID と URL を返す
    const removed = await unfollowPlaylist(token, playlist.id);
    return NextResponse.json(
      removed
        ? { error: "Failed to add tracks" }
        : { error: "Failed to add tracks", playlistId: playlist.id, spotifyUrl: playlist.external_urls.spotify },
      { status: failedStatus },
    );
  }

  return NextResponse.json({
    playlistId: playlist.id,
    spotifyUrl: playlist.external_urls.spotify,
  });
}
