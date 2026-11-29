/**
 * FR-20（mcp-trail 要件定義書）: R2 が返す各項目に出典の識別子を付ける。
 * 形は "<種別>:<ID>" に揃え（2026-11-29 人の判断、doctrine judgment 133）、
 * 集約した項目は構成要素の出典を最大 5 件並べて、残りは件数で示す。
 */
import { capSources, MAX_SOURCES, sourceRef } from '../../src/retrieve/sourceRef';

describe('sourceRef', () => {
  it('"<種別>:<ID>" の文字列にする', () => {
    expect(sourceRef('commit', '86668dda1')).toBe('commit:86668dda1');
    expect(sourceRef('finding', 'f-1')).toBe('finding:f-1');
  });
});

describe('capSources', () => {
  it(`${MAX_SOURCES} 件以下ならそのまま並べ、sources_omitted を付けない`, () => {
    expect(capSources(['commit:a', 'commit:b'])).toEqual({ sources: ['commit:a', 'commit:b'] });
  });

  it(`${MAX_SOURCES} 件を超えた分は件数で示す`, () => {
    const refs = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x) => sourceRef('commit', x));
    expect(capSources(refs)).toEqual({ sources: refs.slice(0, MAX_SOURCES), sources_omitted: 2 });
  });

  it('重複した出典は 1 件として数える', () => {
    expect(capSources(['commit:a', 'commit:a', 'commit:b'])).toEqual({ sources: ['commit:a', 'commit:b'] });
  });

  it('空なら空配列を返す（出典が無いことを隠さない）', () => {
    expect(capSources([])).toEqual({ sources: [] });
  });
});
