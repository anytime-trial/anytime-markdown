import { normalizeGitRoots } from '../normalizeGitRoots';

describe('normalizeGitRoots', () => {
  it('前後の空白を落とし、空の要素を除く', () => {
    expect(normalizeGitRoots(['/a', ' /b', '', '  '])).toEqual(['/a', '/b']);
  });

  it('重複は先に出たものを残し、順序を保つ', () => {
    expect(normalizeGitRoots(['/b', '/a', ' /b '])).toEqual(['/b', '/a']);
  });
});
