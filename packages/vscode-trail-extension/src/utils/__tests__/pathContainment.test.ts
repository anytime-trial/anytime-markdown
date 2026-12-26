/**
 * pathContainment — ビューアから届いたパスを、許可したディレクトリの配下に限る。
 *
 * daemon の WebSocket が受けたパスは、拡張の外から来る入力である。検証なしで連結すると
 * `../` で配下の外のファイルを開ける。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { resolveInside, resolveInsideAny } from '../pathContainment';

const base = path.resolve('/ws/docs');

describe('resolveInside', () => {
  it('配下の相対パスは絶対パスにして返す', () => {
    expect(resolveInside(base, 'spec/a.md')).toBe(path.join(base, 'spec', 'a.md'));
  });

  it('配下を指す絶対パスはそのまま返す', () => {
    const target = path.join(base, 'spec', 'a.md');
    expect(resolveInside(base, target)).toBe(target);
  });

  it('基準ディレクトリ自身は配下として扱う', () => {
    expect(resolveInside(base, '.')).toBe(base);
  });

  it('途中で上がっても配下に戻るパスは通す', () => {
    expect(resolveInside(base, 'spec/../tech/b.md')).toBe(path.join(base, 'tech', 'b.md'));
  });

  it.each(['../secret.md', '../../etc/passwd', 'spec/../../outside.md'])(
    '配下の外へ出る %s は拒否する',
    (target) => {
      expect(resolveInside(base, target)).toBeNull();
    },
  );

  it('配下の外を指す絶対パスは拒否する', () => {
    expect(resolveInside(base, path.resolve('/home/user/.ssh/config'))).toBeNull();
  });

  it('名前の前半が同じだけの隣のディレクトリは拒否する', () => {
    expect(resolveInside(base, path.resolve('/ws/docs-private/a.md'))).toBeNull();
  });

  it.each([undefined, null, 1, ''])('文字列でない・空の %p は拒否する', (target) => {
    expect(resolveInside(base, target)).toBeNull();
  });
});

describe('シンボリックリンク', () => {
  let tmp: string;
  let root: string;
  let outside: string;

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'path-containment-')));
    root = path.join(tmp, 'root');
    outside = path.join(tmp, 'outside');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), '');
    fs.writeFileSync(path.join(outside, 'secret.txt'), '');
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('配下のリンクが外を指していれば、リンク経由のパスを拒否する', () => {
    fs.symlinkSync(outside, path.join(root, 'link'));

    expect(resolveInside(root, 'link/secret.txt')).toBeNull();
    expect(resolveInsideAny([root], path.join(root, 'link', 'secret.txt'))).toBeNull();
  });

  it('配下のリンクが配下を指していれば通す', () => {
    fs.symlinkSync(path.join(root, 'src'), path.join(root, 'alias'));

    expect(resolveInside(root, 'alias/a.ts')).toBe(path.join(root, 'alias', 'a.ts'));
  });

  // trace はソースを実体パスで記録する。フォルダをリンク経由で開いていても配下として扱う
  it('ルートがリンクで、対象が実体パスで届いても通す', () => {
    const linkedRoot = path.join(tmp, 'linked-root');
    fs.symlinkSync(root, linkedRoot);
    const realFile = path.join(root, 'src', 'a.ts');

    expect(resolveInsideAny([linkedRoot], realFile)).toBe(realFile);
  });

  it('存在しないパスは、字句上の判定で配下なら通す（開く側が「見つからない」を扱う）', () => {
    expect(resolveInside(root, 'src/missing.ts')).toBe(path.join(root, 'src', 'missing.ts'));
  });
});

describe('resolveInsideAny', () => {
  const roots = [path.resolve('/ws/app'), path.resolve('/ws/lib')];

  it('相対パスは先頭のルートを基準に解決する', () => {
    expect(resolveInsideAny(roots, 'src/a.ts')).toBe(path.join(roots[0], 'src', 'a.ts'));
  });

  it('2 つ目以降のルート配下を指す絶対パスも通す', () => {
    const target = path.join(roots[1], 'src', 'b.ts');
    expect(resolveInsideAny(roots, target)).toBe(target);
  });

  it('どのルートの配下でもなければ拒否する', () => {
    expect(resolveInsideAny(roots, path.resolve('/etc/passwd'))).toBeNull();
    expect(resolveInsideAny(roots, '../other/a.ts')).toBeNull();
  });

  it('ルートが無ければ拒否する', () => {
    expect(resolveInsideAny([], 'src/a.ts')).toBeNull();
  });
});
