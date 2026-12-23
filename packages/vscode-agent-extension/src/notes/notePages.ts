import * as fs from 'node:fs';
import * as path from 'node:path';

const NOTE_PAGE = /^anytime-note-(\d+)\.md$/;

export interface NotePage {
  readonly name: string;
  readonly num: number;
}

/** ノートフォルダの連番ページ（`anytime-note-<番号>.md`）。フォルダが無ければ空。順序は保証しない。 */
export function listNotePages(noteDir: string): NotePage[] {
  let names: string[];
  try {
    names = fs.readdirSync(noteDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const pages: NotePage[] = [];
  for (const name of names) {
    const matched = NOTE_PAGE.exec(name);
    if (matched !== null) pages.push({ name, num: Number.parseInt(matched[1], 10) });
  }
  return pages;
}

function latestNotePage(noteDir: string): NotePage | null {
  return listNotePages(noteDir).reduce<NotePage | null>(
    (latest, page) => (latest === null || page.num > latest.num ? page : latest),
    null,
  );
}

/** 番号が最大のノートページの絶対パス。ページが無い・フォルダが無いときは null。 */
export function latestNotePagePath(noteDir: string): string | null {
  const latest = latestNotePage(noteDir);
  return latest === null ? null : path.join(noteDir, latest.name);
}

/** 次に作るノートページの番号（最大の番号 + 1。ページが無ければ 1）。 */
export function nextNotePageNumber(noteDir: string): number {
  return (latestNotePage(noteDir)?.num ?? 0) + 1;
}
