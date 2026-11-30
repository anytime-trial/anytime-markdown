import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { collectDoctrineVersions, gitBlobHash } from '../../doctrine/doctrineVersions';

describe('gitBlobHash', () => {
  it('空の内容は git の空 blob と同じハッシュになる', () => {
    expect(gitBlobHash(Buffer.alloc(0))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  });

  it('マルチバイト文字を含む内容でも git hash-object と一致する', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blob-hash-'));
    try {
      const file = path.join(dir, 'doc.md');
      const content = Buffer.from('# 規範\n\n承認を取る。\r\n', 'utf8');
      fs.writeFileSync(file, content);
      const expected = execFileSync('git', ['hash-object', '--no-filters', file], { encoding: 'utf8' }).trim();
      expect(gitBlobHash(content)).toBe(expected);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('collectDoctrineVersions', () => {
  const files: Record<string, Buffer> = {
    '/docs/a.md': Buffer.from('a'),
    '/docs/b.md': Buffer.from('b'),
  };
  const readBytes = (p: string): Buffer | null => files[p] ?? null;

  it('引用文書ごとに 1 件、初出順で返す（同じ文書の重複引用はまとめる）', () => {
    const versions = collectDoctrineVersions(
      [{ docPath: '/docs/b.md' }, { docPath: '/docs/a.md' }, { docPath: '/docs/b.md' }],
      readBytes,
    );
    expect(versions).toEqual([
      { doc_path: '/docs/b.md', blob: gitBlobHash(Buffer.from('b')) },
      { doc_path: '/docs/a.md', blob: gitBlobHash(Buffer.from('a')) },
    ]);
  });

  it('読めない文書は blob を null にして残す（版が取れなかった事実を消さない）', () => {
    expect(collectDoctrineVersions([{ docPath: '/docs/missing.md' }], readBytes)).toEqual([
      { doc_path: '/docs/missing.md', blob: null },
    ]);
  });

  it('引用が無ければ空配列', () => {
    expect(collectDoctrineVersions([], readBytes)).toEqual([]);
  });
});
