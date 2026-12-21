import { useCallback } from 'react';

import type {
  BoundaryInfo,
  C4Model,
  FeatureMatrix,
} from '@anytime-markdown/trail-activity/c4';

import { isModelPayload, readJson } from './c4WsMessages';

export interface UseC4MutationsOptions {
  serverUrl: string;
  selectedRelease: string;
  selectedRepo: string;
  setC4Model: (m: C4Model | null) => void;
  setBoundaries: (b: readonly BoundaryInfo[]) => void;
  setFeatureMatrix: (m: FeatureMatrix | null) => void;
}

export interface UseC4MutationsResult {
  refetchModel: () => Promise<void>;
}

/**
 * C4 model の再取得を提供する hook。
 * refetchModel は WS の model-updated 通知側からも参照されるため、戻り値で公開する。
 */
export function useC4Mutations({
  serverUrl,
  selectedRelease,
  selectedRepo,
  setC4Model,
  setBoundaries,
  setFeatureMatrix,
}: UseC4MutationsOptions): UseC4MutationsResult {
  // Refetch just the C4 model (used from the WS notification).
  const refetchModel = useCallback(async (): Promise<void> => {
    if (serverUrl === undefined) return;
    const repoQuery = selectedRepo ? `&repo=${encodeURIComponent(selectedRepo)}` : '';
    const url = `${serverUrl}/api/c4/model?release=${encodeURIComponent(selectedRelease)}${repoQuery}`;
    try {
      const res = await fetch(url).catch(() => null);
      const json = await readJson(res);
      if (isModelPayload(json)) {
        setC4Model(json.model);
        setBoundaries(json.boundaries);
        setFeatureMatrix(json.featureMatrix ?? null);
      }
    } catch {
      // ignore transient fetch errors
    }
  }, [serverUrl, selectedRelease, selectedRepo, setC4Model, setBoundaries, setFeatureMatrix]);

  return { refetchModel };
}
