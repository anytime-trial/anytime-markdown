import { readLiveServerUrl } from '@anytime-markdown/trail-activity/serverEndpoint';

import { resolveDbPath } from './dbPath';

const DEFAULT_SERVER_URL = 'http://localhost:19841';

export interface ServerUrlSources {
  /** ツール引数の serverUrl */
  readonly argument?: string;
  /** TRAIL_SERVER_URL。拡張が登録時の設定ポートから作るため、実際のポートとずれることがある。 */
  readonly configured?: string;
  readonly workspacePath?: string;
}

/**
 * TrailDataServer の URL を決める。
 * 対象ワークスペースの DB を開いているサーバーが分かれば、登録時の設定値より優先する。
 * 設定ポートには別ワークスペースのサーバーがいることがあり、書き込みがその DB に混ざるため。
 */
export function resolveServerUrl(sources: ServerUrlSources): string {
  return (
    sources.argument ?? liveServerUrl(sources.workspacePath) ?? sources.configured ?? DEFAULT_SERVER_URL
  );
}

function liveServerUrl(workspacePath: string | undefined): string | undefined {
  let dbPath: string;
  try {
    dbPath = resolveDbPath({ workspacePath });
  } catch {
    // DB 未作成。DB が要るツールは後段で同じエラーを返すため、ここでは設定値へ進むだけでよい。
    return undefined;
  }
  return readLiveServerUrl(dbPath);
}
