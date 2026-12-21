import { isDiffEditorSide, type TabInfo } from '../diffEditorDetection';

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
