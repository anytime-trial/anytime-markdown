import { NextRequest, NextResponse } from "next/server";

import { getYouTubeToken } from "../../../../lib/githubAuth";

interface CreatePlaylistBody {
  name: string;
  videoIds: string[];
}

/**
 * 1 回に追加できる動画数。playlistItems.insert は 1 件 50 ユニットで、既定の
 * 1 日 10,000 ユニットの枠を 1 回の操作で使い切らないよう抑える。
 */
const MAX_VIDEOS = 50;

const playlistUrl = (id: string) => `https://www.youtube.com/playlist?list=${id}`;

/** 作りかけのプレイリストを消す。消せたら true */
async function deletePlaylist(token: string, playlistId: string): Promise<boolean> {
  try {
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/playlists?id=${encodeURIComponent(playlistId)}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
    );
    if (res.ok) return true;
    console.warn(`[${new Date().toISOString()}] [WARN] youtube playlist cleanup failed (playlistId=${playlistId}, status=${res.status})`);
  } catch (e: unknown) {
    console.warn(`[${new Date().toISOString()}] [WARN] youtube playlist cleanup failed (playlistId=${playlistId})`, e);
  }
  return false;
}

export async function POST(req: NextRequest) {
  const token = await getYouTubeToken();
  if (!token) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json()) as CreatePlaylistBody;
  const { name, videoIds } = body;

  if (!name || !Array.isArray(videoIds) || videoIds.length === 0 || videoIds.length > MAX_VIDEOS) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const createRes = await fetch(
    "https://www.googleapis.com/youtube/v3/playlists?part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snippet: { title: name, defaultLanguage: "ja" },
        status: { privacyStatus: "private" },
      }),
    }
  );
  if (!createRes.ok) {
    return NextResponse.json({ error: "Failed to create playlist" }, { status: createRes.status });
  }
  const playlist = (await createRes.json()) as { id: string };

  for (const videoId of videoIds) {
    const addRes = await fetch(
      "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          snippet: {
            playlistId: playlist.id,
            resourceId: { kind: "youtube#video", videoId },
          },
        }),
      }
    );
    if (!addRes.ok) {
      // 一部だけ入ったプレイリストを残すと、再試行のたびに同名のものが増える。
      // 消せなかったときは利用者が辿れるよう ID と URL を返す
      const removed = await deletePlaylist(token, playlist.id);
      return NextResponse.json(
        removed
          ? { error: "Failed to add video" }
          : { error: "Failed to add video", playlistId: playlist.id, youtubeUrl: playlistUrl(playlist.id) },
        { status: addRes.status },
      );
    }
  }

  return NextResponse.json({
    playlistId: playlist.id,
    youtubeUrl: playlistUrl(playlist.id),
  });
}
