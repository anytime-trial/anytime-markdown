import { getTrailViewerTabDefs, isC4RelatedTab, normalizeTrailInitialTab } from '../trailTabs';

describe('trail viewer tab definitions', () => {
  it('does not include the legacy Releases / Prompts / Messages tabs in top-level tabs', () => {
    const tabs = getTrailViewerTabDefs({ hasC4: true });

    expect(tabs.some((tab) => tab.i18nKey === 'viewer.tab.releases')).toBe(false);
    expect(tabs.some((tab) => tab.i18nKey === 'viewer.tab.prompts')).toBe(false);
    expect(tabs.some((tab) => tab.i18nKey === 'viewer.tab.messages')).toBe(false);
  });

  // 掲示順の正本。`value` は歴史的な採番で順序を表さないため、i18n キーの並びで検査する
  // （値の列だけを見ると「番号順に並んでいないのは壊れている」と読み違える）。
  it('orders tabs as Activity / Flight Record / C4 / Knowledge Graph / Pipeline / Function Tree', () => {
    const tabs = getTrailViewerTabDefs({ hasC4: true });

    expect(tabs.map((tab) => tab.i18nKey)).toEqual([
      'viewer.tab.analytics',
      'viewer.tab.flightRecord',
      'viewer.tab.model',
      'viewer.tab.knowledgeGraph',
      'viewer.tab.caravan',
      'viewer.tab.functionTree',
    ]);
    expect(tabs.map((tab) => tab.value)).toEqual([0, 9, 4, 11, 6, 7]);
    // panelId は value 由来。並べ替えで対応がずれるとタブと中身が食い違う。
    expect(tabs.map((tab) => tab.panelId)).toEqual(tabs.map((tab) => `trail-panel-${tab.value}`));
  });

  it('keeps the relative order when the C4 tabs are unavailable', () => {
    const tabs = getTrailViewerTabDefs({ hasC4: false });

    // C4 依存タブ（model=4 / functionTree=7）が落ちても残りの順序は変わらない。
    expect(tabs.map((tab) => tab.i18nKey)).toEqual([
      'viewer.tab.analytics',
      'viewer.tab.flightRecord',
      'viewer.tab.knowledgeGraph',
      'viewer.tab.caravan',
    ]);
  });

  it('sends the retired 5 (Trace) to Activity', () => {
    expect(getTrailViewerTabDefs({ hasC4: true }).some((tab) => (tab.value as number) === 5)).toBe(false);
    expect(normalizeTrailInitialTab(5, { hasC4: true })).toBe(0);
  });

  it('accepts 11 (Knowledge Graph) and sends the retired 10 (Chat) to Activity', () => {
    expect(normalizeTrailInitialTab(10, { hasC4: false })).toBe(0);
    expect(normalizeTrailInitialTab(11, { hasC4: false })).toBe(11);
  });

  it('normalizes legacy initialTab values (3=releases / 2=prompts / 1=messages) to Activity', () => {
    expect(normalizeTrailInitialTab(3, { hasC4: true })).toBe(0);
    expect(normalizeTrailInitialTab(2, { hasC4: true })).toBe(0);
    expect(normalizeTrailInitialTab(1, { hasC4: true })).toBe(0);
  });
});

describe('isC4RelatedTab', () => {
  it('returns true only for C4-dependent tabs (model=4 / functionTree=7)', () => {
    expect(isC4RelatedTab(4)).toBe(true);
    expect(isC4RelatedTab(7)).toBe(true);
  });

  it('returns false for non-C4 tabs so C4 fetch stays deferred (analytics=0 / memory=6 / flightReview=9)', () => {
    expect(isC4RelatedTab(0)).toBe(false);
    expect(isC4RelatedTab(5)).toBe(false);
    expect(isC4RelatedTab(6)).toBe(false);
    expect(isC4RelatedTab(9)).toBe(false);
    expect(isC4RelatedTab(10)).toBe(false);
  });
});

