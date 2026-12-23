import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { latestNotePagePath } from '../notes/notePages';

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

  it('ノートページが無い・フォルダが無いときは null', () => {
    expect(latestNotePagePath(dir)).toBeNull();
    expect(latestNotePagePath(path.join(dir, 'missing'))).toBeNull();
  });
});
