/**
 * FR-04・FR-23（mcp-trail 要件定義書）と K2 の決定（2026-11-29、doctrine judgment 132）:
 * R2・R3 の応答に共通の meta を付ける。オブジェクト応答は今のキーを残して末尾に meta を足し、
 * トップレベルが配列の応答は { items, meta } に変える。R2 が個別に持っていた incomplete は meta へ寄せる。
 */
import { attachMeta, type ResponseMeta } from '../../meta/responseMeta';

const META: ResponseMeta = { asOf: '2026-11-27T04:23:54.445Z', asOfSource: 'review_session_incremental' };

describe('attachMeta', () => {
  it('オブジェクト応答は既存のキーをそのまま残し、meta を足す', () => {
    const out = attachMeta({ entries: [1, 2], matched: true }, META);
    expect(out).toEqual({ entries: [1, 2], matched: true, meta: META });
    expect(Object.keys(out)).toEqual(['entries', 'matched', 'meta']);
  });

  it('配列応答は { items, meta } に変える', () => {
    expect(attachMeta([{ id: 'a' }], META)).toEqual({ items: [{ id: 'a' }], meta: META });
  });

  it('空配列も { items: [], meta } にする（該当なしと網羅していないを meta で区別できる）', () => {
    expect(attachMeta([], META)).toEqual({ items: [], meta: META });
  });

  it('応答の incomplete は meta.incomplete へ移し、トップレベルからは消す', () => {
    const other = { kind: 'section_failed' as const, sections: ['cochange'], detail: 'boom' };
    const out = attachMeta({ entities: [], incomplete: [other] }, META);
    expect(out).toEqual({ entities: [], meta: { ...META, incomplete: [other] } });
  });

  it('応答側と meta 側の incomplete を合わせ、同じスコープの ingest_error は 1 件にする', () => {
    const stopped = {
      kind: 'ingest_error' as const,
      scope: 'review_incremental',
      status: 'error' as const,
      last_processed_at: '2026-11-01T00:00:00.000Z',
      detail: 'boom',
    };
    const other = { kind: 'section_failed' as const, sections: ['cochange'], detail: 'boom' };
    const out = attachMeta({ incomplete: [other, stopped] }, { ...META, incomplete: [stopped] });
    expect(out).toEqual({ meta: { ...META, incomplete: [other, stopped] } });
  });

  it('想定外の形の incomplete は捨てずに元の位置へ残す（申告を失わない）', () => {
    expect(attachMeta({ a: 1, incomplete: { kind: 'x' } }, META)).toEqual({ a: 1, incomplete: { kind: 'x' }, meta: META });
  });

  it('理由が 1 件も無ければ meta.incomplete を省く', () => {
    expect(attachMeta({ a: 1, incomplete: undefined }, { ...META, incomplete: [] })).toEqual({ a: 1, meta: META });
  });

  it('asOf が読めなかったときは null のまま返す', () => {
    const unavailable: ResponseMeta = {
      asOf: null,
      asOfSource: 'code_graph',
      incomplete: [{ kind: 'as_of_unavailable', source: 'code_graph', detail: 'activity.db not found' }],
    };
    expect(attachMeta({ found: false }, unavailable)).toEqual({ found: false, meta: unavailable });
  });
});
