/**
 * docsRoot 一括再生成のテスト。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateDocsRootIndexes } from '../docsRootIndexes';

function makeDoc(dir: string, name: string, title: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `---\ntitle: "${title}"\n---\n\n# ${title}\n`, 'utf8');
}

describe('generateDocsRootIndexes', () => {
  let docsRoot: string;

  beforeEach(() => {
    docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-root-'));
    makeDoc(path.join(docsRoot, 'spec'), 'a.ja.md', '設計 A');
    makeDoc(path.join(docsRoot, 'tech'), 'b.ja.md', '技術 B');
    // proposal / review / report は無い状態にする（存在フォルダだけ対象になること）
  });

  afterEach(() => {
    fs.rmSync(docsRoot, { recursive: true, force: true });
  });

  it('存在する type フォルダだけ索引を生成する', () => {
    const result = generateDocsRootIndexes({ docsRoot });

    expect(result.written).toBe(2);
    expect(fs.existsSync(path.join(docsRoot, 'spec', 'index.ja.md'))).toBe(true);
    expect(fs.existsSync(path.join(docsRoot, 'tech', 'index.ja.md'))).toBe(true);
    // docsRoot 直下には索引を作らない（対象は type フォルダ配下のみ）
    expect(fs.existsSync(path.join(docsRoot, 'index.ja.md'))).toBe(false);
  });

  it('スコープごとのタイトル表示名を使う', () => {
    generateDocsRootIndexes({ docsRoot });

    const spec = fs.readFileSync(path.join(docsRoot, 'spec', 'index.ja.md'), 'utf8');
    const tech = fs.readFileSync(path.join(docsRoot, 'tech', 'index.ja.md'), 'utf8');
    expect(spec).toContain('# 設計書 索引（自動生成）');
    expect(tech).toContain('# 技術ドキュメント 索引（自動生成）');
  });

  it('docsRoot が存在しなければ例外を投げる', () => {
    expect(() => generateDocsRootIndexes({ docsRoot: path.join(docsRoot, 'missing') })).toThrow(
      /docsRoot not found/,
    );
  });
});
