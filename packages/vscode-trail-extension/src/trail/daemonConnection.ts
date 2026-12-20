import type { DaemonLifecycleEvent } from '@anytime-markdown/trail-server/daemon';

import { DaemonSinkLogger } from '../utils/DaemonSinkLogger';
import { TrailLogger } from '../utils/TrailLogger';
import { TrailPanel } from './TrailPanel';

type LogLevel = NonNullable<ConstructorParameters<typeof DaemonSinkLogger>[0]['minLevel']>;

export interface DaemonConnection {
  connect(url: string): void;
  /**
   * 接続先なしに戻す。停止中の daemon のポートは別ウィンドウの daemon が取り得るため、
   * 古い URL を使い続けると記録やログがその DB に混ざる。
   */
  disconnect(): void;
  handleLifecycle(event: DaemonLifecycleEvent): void;
  dispose(): void;
}

/**
 * このウィンドウが使う daemon の接続先を、利用側（ビューア・ログ送信・spool の取込）へまとめて反映する。
 * 個別に更新すると、切断時に一部だけ古い URL を使い続ける。
 */
export function createDaemonConnection(options: {
  readonly minLevel: LogLevel;
  readonly onConnected: () => void;
}): DaemonConnection {
  const sink = new DaemonSinkLogger({ baseUrl: undefined, component: 'TrailLogger', minLevel: options.minLevel });
  TrailLogger.addSink(sink);

  const disconnect = (): void => {
    TrailPanel.setDaemonUrl(undefined);
    sink.setBaseUrl(undefined);
  };
  return {
    connect(url) {
      TrailPanel.setDaemonUrl(url);
      sink.setBaseUrl(url);
      options.onConnected();
    },
    disconnect,
    handleLifecycle(event) {
      if (event.kind === 'crashed' || event.kind === 'gaveUp') disconnect();
    },
    dispose() {
      TrailLogger.removeSink(sink);
      void sink.dispose();
    },
  };
}
