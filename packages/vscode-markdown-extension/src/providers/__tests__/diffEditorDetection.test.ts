import { DiffDetectionSkips, isDiffEditorSide, scrollSyncTargets, type TabInfo } from '../diffEditorDetection';

describe('isDiffEditorSide', () => {
  const viewType = 'anytimeMarkdown';

  it('does not classify either of two ordinary tabs as a diff side', () => {
    const tabs: readonly TabInfo[] = [
      { kind: 'custom', uri: 'file:///a.md', viewType },
      { kind: 'custom', uri: 'file:///b.md', viewType },
    ];
    expect(isDiffEditorSide(tabs, 'file:///a.md', viewType)).toBe(false);
    expect(isDiffEditorSide(tabs, 'file:///b.md', viewType)).toBe(false);
  });

  it('recognizes a side without its own custom tab', () => {
    expect(isDiffEditorSide([], 'file:///a.md', viewType)).toBe(true);
    expect(isDiffEditorSide([{ kind: 'other' }], 'file:///a.md', viewType)).toBe(true);
  });

  it('requires both the document URI and view type to match', () => {
    const tabs: readonly TabInfo[] = [
      { kind: 'custom', uri: 'file:///b.md', viewType },
      { kind: 'custom', uri: 'file:///a.md', viewType: 'otherEditor' },
    ];
    expect(isDiffEditorSide(tabs, 'file:///a.md', viewType)).toBe(true);
  });

  it('finds a matching custom tab among unrelated or duplicate tabs', () => {
    const tabs: readonly TabInfo[] = [
      { kind: 'other' },
      { kind: 'custom', uri: 'file:///a.md', viewType },
      { kind: 'custom', uri: 'file:///a.md', viewType },
    ];
    expect(isDiffEditorSide(tabs, 'file:///a.md', viewType)).toBe(false);
  });
});

describe('DiffDetectionSkips', () => {
  it('skips detection once for the requested document', () => {
    const skips = new DiffDetectionSkips();
    skips.request('file:///a.md');
    expect(skips.consume('file:///a.md')).toBe(true);
    expect(skips.consume('file:///a.md')).toBe(false);
  });

  // 既に開いているタブへの比較で立てた省略が残り、次に開いた別の文書の差分判定を飛ばしていた
  it('does not skip detection for another document', () => {
    const skips = new DiffDetectionSkips();
    skips.request('file:///a.md');
    expect(skips.consume('file:///b.md')).toBe(false);
  });

  it('forgets a request that was cancelled', () => {
    const skips = new DiffDetectionSkips();
    skips.request('file:///a.md');
    skips.cancel('file:///a.md');
    expect(skips.consume('file:///a.md')).toBe(false);
  });
});

describe('scrollSyncTargets', () => {
  const diffSides = new Map([
    ['git:/repo/a.md?ref=HEAD', '/repo/a.md'],
    ['file:///repo/a.md', '/repo/a.md'],
    ['git:/repo/b.md?ref=HEAD', '/repo/b.md'],
  ]);

  it('relays to the other side of the same file', () => {
    expect(scrollSyncTargets('file:///repo/a.md', diffSides)).toEqual(['git:/repo/a.md?ref=HEAD']);
  });

  // 通常のタブのスクロールが、開いている他のすべてのタブへ配られていた
  it('relays nothing from an ordinary tab', () => {
    expect(scrollSyncTargets('file:///repo/c.md', diffSides)).toEqual([]);
  });

  it('relays nothing when the other side is not open', () => {
    expect(scrollSyncTargets('git:/repo/b.md?ref=HEAD', diffSides)).toEqual([]);
  });
});
