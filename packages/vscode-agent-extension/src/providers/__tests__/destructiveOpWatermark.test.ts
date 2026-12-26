import type { GitActivityRow } from '@anytime-markdown/agent-core';

import { selectUnwarned, toWatermark } from '../destructiveOpWatermark';

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 20, 0, minute)).toISOString();
const row = (id: number, minute: number, destructive = true): GitActivityRow => ({
  id,
  workspacePath: '/ws',
  opType: 'reset',
  destructive,
  refName: 'refs/heads/x',
  beforeSha: null,
  afterSha: null,
  attribution: 'human',
  agentKind: null,
  sessionId: null,
  occurredAt: at(minute),
});
const ids = (rows: readonly GitActivityRow[]): number[] => rows.map((r) => r.id);

describe('selectUnwarned', () => {
  it('通知済みより後の破壊的操作だけを選ぶ', () => {
    const rows = [row(4, 4, false), row(3, 3), row(2, 2), row(1, 1)];
    expect(ids(selectUnwarned(rows, { id: 2, occurredAt: at(2) }, at(0)))).toEqual([3]);
  });

  // 別プロファイルや別の URI で同じフォルダを開くと、通知済みの記録が無いまま過去の履歴に繋がる。
  it('通知済みの記録が無ければ、起動より後の破壊的操作だけを選ぶ', () => {
    const rows = [row(4, 4, false), row(3, 3), row(2, 2), row(1, 1)];
    expect(ids(selectUnwarned(rows, undefined, at(2)))).toEqual([3]);
    expect(selectUnwarned(rows, undefined, at(10))).toEqual([]);
  });

  it('DB が作り直されて ID が 1 に戻っても、新しい操作を選ぶ', () => {
    expect(ids(selectUnwarned([row(1, 60)], { id: 500, occurredAt: at(10) }, at(0)))).toEqual([1]);
  });

  it('作り直した DB の ID が通知済みの ID を追い越していても取りこぼさない', () => {
    const rows = [row(4, 64), row(3, 63), row(2, 62), row(1, 61)];
    expect(ids(selectUnwarned(rows, { id: 3, occurredAt: at(10) }, at(0)))).toEqual([4, 3, 2, 1]);
  });

  it('通知済みの行が保持期間を過ぎて消えても、再び通知しない', () => {
    expect(selectUnwarned([row(7, 7)], { id: 8, occurredAt: at(8) }, at(0))).toEqual([]);
  });

  it('ID だけを覚えた旧版の記録を引き継ぐ', () => {
    expect(ids(selectUnwarned([row(3, 3), row(2, 2)], 2, at(0)))).toEqual([3]);
    expect(ids(selectUnwarned([row(1, 60)], 500, at(0)))).toEqual([1]);
  });

  it('通知した行のうち ID が最大のものを覚える', () => {
    expect(toWatermark([row(2, 2), row(5, 5), row(3, 3)])).toEqual({ id: 5, occurredAt: at(5) });
  });
});
