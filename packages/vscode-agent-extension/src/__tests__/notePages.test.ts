import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { latestNotePagePath, nextNotePageNumber } from '../notes/notePages';

describe('latestNotePagePath', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'note-pages-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('番号が最大のノートページを返す（文字列順ではなく数値順）', () => {
    for (const n of [1, 2, 10]) fs.writeFileSync(path.join(dir, `anytime-note-${n}.md`), '');
    fs.writeFileSync(path.join(dir, 'anytime-context.md'), '');
    expect(latestNotePagePath(dir)).toBe(path.join(dir, 'anytime-note-10.md'));
  });

  it('次のページ番号は最大の番号 + 1。ページが無い・フォルダが無いときは 1', () => {
    expect(nextNotePageNumber(dir)).toBe(1);
    expect(nextNotePageNumber(path.join(dir, 'missing'))).toBe(1);
    for (const n of [2, 10]) fs.writeFileSync(path.join(dir, `anytime-note-${n}.md`), '');
    expect(nextNotePageNumber(dir)).toBe(11);
  });

  it('ノートページが無い・フォルダが無いときは null', () => {
    expect(latestNotePagePath(dir)).toBeNull();
    expect(latestNotePagePath(path.join(dir, 'missing'))).toBeNull();
  });
});
