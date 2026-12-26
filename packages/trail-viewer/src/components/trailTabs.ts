import type { TrailI18n } from '../i18n/types';

export type TrailViewerTabValue = 0 | 4 | 6 | 7 | 9 | 11;

export interface TrailViewerTabDef {
  readonly value: TrailViewerTabValue;
  readonly id: string;
  readonly panelId: string;
  readonly i18nKey: keyof TrailI18n;
  readonly preloadIndex?: number;
}

export interface TrailViewerTabOptions {
  readonly hasC4: boolean;
}

export function getTrailViewerTabDefs({
  hasC4,
}: TrailViewerTabOptions): ReadonlyArray<TrailViewerTabDef> {
  // 並び順は push 順が決める（`value` は歴史的な採番で、順序を表さない）。
  // 掲示順: アクティビティ → 実行記録 → C4モデル → 知識グラフ → パイプライン →
  //         関数ツリー。
  // value 5 は廃止した Trace タブ、value 10 は廃止した Chat タブの番号。保存済みの深いリンクを
  // 別画面へ誤誘導しないよう再利用しない。
  const tabs: TrailViewerTabDef[] = [
    { value: 0, id: 'trail-tab-0', panelId: 'trail-panel-0', i18nKey: 'viewer.tab.analytics', preloadIndex: 0 },
    { value: 9, id: 'trail-tab-9', panelId: 'trail-panel-9', i18nKey: 'viewer.tab.flightRecord' },
  ];

  if (hasC4) {
    tabs.push({ value: 4, id: 'trail-tab-4', panelId: 'trail-panel-4', i18nKey: 'viewer.tab.model', preloadIndex: 4 });
  }

  tabs.push({ value: 11, id: 'trail-tab-11', panelId: 'trail-panel-11', i18nKey: 'viewer.tab.knowledgeGraph' });
  tabs.push({ value: 6, id: 'trail-tab-6', panelId: 'trail-panel-6', i18nKey: 'viewer.tab.caravan' });

  if (hasC4) {
    tabs.push({ value: 7, id: 'trail-tab-7', panelId: 'trail-panel-7', i18nKey: 'viewer.tab.functionTree' });
  }

  return tabs;
}

export function normalizeTrailInitialTab(
  initialTab: number | undefined,
  options: TrailViewerTabOptions,
): TrailViewerTabValue {
  const tabs = getTrailViewerTabDefs(options);
  return tabs.some((tab) => tab.value === initialTab) ? initialTab as TrailViewerTabValue : 0;
}

/**
 * C4 データソース（model / dsm / coverage 等の取得と WS 接続）を必要とするタブか。
 * model(4) / functionTree(7) はいずれも C4 データに依存する。
 * これらの初回訪問まで `useC4DataSource` の取得を遅延するために使う。
 */
export function isC4RelatedTab(tab: number): boolean {
  return tab === 4 || tab === 7;
}
