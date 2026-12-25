import { EMBED_FRAME_ORIGINS } from '@anytime-markdown/markdown-editor/embed-frame-origins';

import { buildWebviewCsp } from '../webviewCsp';

const CSP_SOURCE = "'self' https://*.vscode-cdn.net";
const NONCE = '0123456789abcdef0123456789abcdef';

function directives(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) { map.set(name, values); }
  }
  return map;
}

describe('buildWebviewCsp', () => {
  const csp = directives(buildWebviewCsp({ cspSource: CSP_SOURCE, nonce: NONCE }));

  it('既定は何も許可しない', () => {
    expect(csp.get('default-src')).toEqual(["'none'"]);
  });

  it('数式のフォント（拡張に同梱した KaTeX のファイル）を読み込める', () => {
    expect(csp.get('font-src')).toEqual(CSP_SOURCE.split(' '));
  });

  it('埋め込みカードの iframe を読み込める', () => {
    expect(csp.get('frame-src')).toEqual([...EMBED_FRAME_ORIGINS]);
  });

  it('埋め込み先以外の iframe は許可しない', () => {
    const frame = csp.get('frame-src') ?? [];
    expect(frame).not.toContain('https:');
    expect(frame).not.toContain('*');
    expect(frame.some(v => v.includes('*'))).toBe(false);
  });

  it('blob: の画像（GIF の録画結果のプレビュー）を表示できる', () => {
    expect(csp.get('img-src')).toEqual([...CSP_SOURCE.split(' '), 'https:', 'data:', 'blob:']);
  });

  it('スクリプトは nonce 付きだけを実行する', () => {
    expect(csp.get('script-src')).toEqual([`'nonce-${NONCE}'`]);
  });

  it('スタイル・base・ワーカーの許可を広げていない', () => {
    expect(csp.get('style-src')).toEqual([...CSP_SOURCE.split(' '), "'unsafe-inline'"]);
    expect(csp.get('base-uri')).toEqual(CSP_SOURCE.split(' '));
    expect(csp.get('worker-src')).toEqual(['blob:']);
  });

  it('上のディレクティブ以外を持たない（通信・メディア・script-src-elem などを足していない）', () => {
    expect([...csp.keys()].sort()).toEqual([
      'base-uri', 'default-src', 'font-src', 'frame-src', 'img-src', 'script-src', 'style-src', 'worker-src',
    ]);
  });

  it('nonce に使えない文字が来たら例外にする（属性値と CSP への混入を防ぐ）', () => {
    expect(() => buildWebviewCsp({ cspSource: CSP_SOURCE, nonce: "abc' 'unsafe-inline" })).toThrow();
    expect(() => buildWebviewCsp({ cspSource: CSP_SOURCE, nonce: '' })).toThrow();
  });
});
