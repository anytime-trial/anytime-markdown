import { spawnSync } from 'node:child_process';

import { currentProcessIdentity, isProcessAlive } from '../processIdentity';

function deadPid(): number {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

describe('processIdentity', () => {
  it('自プロセスは生存、終了済みの pid は不在と判定する', () => {
    expect(isProcessAlive(currentProcessIdentity())).toBe(true);
    expect(isProcessAlive({ pid: deadPid(), startTime: null })).toBe(false);
  });

  it('pid が再利用されて起動時刻が違えば、元の所有者は不在と判定する', () => {
    if (currentProcessIdentity().startTime === null) return; // /proc の無い OS では区別できない
    expect(isProcessAlive({ pid: process.pid, startTime: '1' })).toBe(false);
  });

  it.each([0, -1, 1.5, Number.NaN])('不正な pid %p は不在と判定する', (pid) => {
    expect(isProcessAlive({ pid, startTime: null })).toBe(false);
  });
});

