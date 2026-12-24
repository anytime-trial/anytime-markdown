/**
 * pathContainment — ビューアから届いたパスを、許可したディレクトリの配下に限る。
 *
 * daemon の WebSocket が受けたパスは、拡張の外から来る入力である。検証なしで連結すると
 * `../` で配下の外のファイルを開ける。
 */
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
