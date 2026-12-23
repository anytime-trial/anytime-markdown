import * as fs from 'node:fs';
import * as path from 'node:path';

const NOTE_PAGE = /^anytime-note-(\d+)\.md$/;

/** 番号が最大のノートページの絶対パス。ページが無い・フォルダを読めないときは null。 */
export function latestNotePagePath(noteDir: string): string | null {
  let names: string[];
  try {
    names = fs.readdirSync(noteDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  let latest: { readonly name: string; readonly num: number } | null = null;
  for (const name of names) {
    const matched = NOTE_PAGE.exec(name);
    if (matched === null) continue;
    const num = Number.parseInt(matched[1], 10);
    if (latest === null || num > latest.num) latest = { name, num };
  }
  return latest === null ? null : path.join(noteDir, latest.name);
}
