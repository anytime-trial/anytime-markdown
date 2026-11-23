/**
 * webview → 拡張ホストの PlantUML ローカル描画の中継。
 *
 * webview は Java を起動できないため、skinparam 適用済みソースを拡張ホストへ送り、
 * plantuml.jar が生成した SVG（またはユーザー向けエラーメッセージ）を受け取る。
 */
import type { PlantUmlRenderer } from '@anytime-markdown/markdown-editor';

import { getVsCodeApi } from './vscodeApi';

export const RENDER_PLANTUML_MESSAGE_TYPE = 'renderPlantUml';
export const RENDER_PLANTUML_RESULT_MESSAGE_TYPE = 'renderPlantUmlResult';
/** ホスト側の 1 回 15 秒に、同時実行上限による待ち時間を見込んだ上限。 */
export const PLANTUML_BRIDGE_TIMEOUT_MS = 60_000;

type RenderResultMessage = {
  type?: string;
  requestId?: unknown;
  svg?: unknown;
  error?: unknown;
};

type MessageTargetLike = {
  addEventListener(type: 'message', listener: (event: MessageEvent<RenderResultMessage>) => void): void;
};

export type PlantUmlPostMessage = (message: {
  type: typeof RENDER_PLANTUML_MESSAGE_TYPE;
  requestId: string;
  source: string;
}) => void;

export interface PlantUmlBridge {
  /** 新しいレンダラを作る。差し替えるたびに別インスタンスにして描画キャッシュを破棄させる。 */
  createRenderer(): PlantUmlRenderer;
}

type Waiter = {
  resolve: (svg: string) => void;
  reject: (err: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createPlantUmlBridge(
  postMessage: PlantUmlPostMessage = (message) => getVsCodeApi().postMessage(message),
  target: MessageTargetLike = window,
  timeoutMs = PLANTUML_BRIDGE_TIMEOUT_MS,
): PlantUmlBridge {
  const waiters = new Map<string, Waiter>();

  target.addEventListener('message', (event) => {
    if (event.origin && !event.origin.startsWith('vscode-webview://')) {return;}
    const raw = event.data;
    if (!raw || typeof raw !== 'object' || raw.type !== RENDER_PLANTUML_RESULT_MESSAGE_TYPE) {return;}
    if (typeof raw.requestId !== 'string') {return;}
    const waiter = waiters.get(raw.requestId);
    if (!waiter) {return;}
    waiters.delete(raw.requestId);
    clearTimeout(waiter.timeout);
    if (typeof raw.error === 'string' && raw.error) {
      waiter.reject(new Error(raw.error));
    } else if (typeof raw.svg === 'string') {
      waiter.resolve(raw.svg);
    } else {
      waiter.reject(new Error('no-data'));
    }
  });

  const render = (source: string): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const requestId = newId();
      const timeout = setTimeout(() => {
        waiters.delete(requestId);
        reject(new Error('timeout'));
      }, timeoutMs);
      waiters.set(requestId, { resolve, reject, timeout });
      postMessage({ type: RENDER_PLANTUML_MESSAGE_TYPE, requestId, source });
    });

  return { createRenderer: () => ({ render }) };
}

export interface PlantUmlRendererSettings {
  plantumlRenderer?: unknown;
  plantumlRendererRevision?: unknown;
}

/**
 * ホストから届く設定に合わせてレンダラを登録・解除する関数を作る。
 * 戻り値の関数は、描画方式が変わって図の描き直しが必要なとき true を返す。
 */
export function createPlantUmlRendererSwitch(
  bridge: PlantUmlBridge,
  setRenderer: (renderer: PlantUmlRenderer | null) => void,
): (settings: PlantUmlRendererSettings) => boolean {
  /** null = Web 描画。文字列 = ローカル描画の設定リビジョン。 */
  let current: string | null = null;
  return (settings) => {
    const mode = settings.plantumlRenderer;
    if (mode !== 'local' && mode !== 'server') {return false;} // 部分パッチ: 描画方式は据え置き
    const next = mode === 'local' ? String(settings.plantumlRendererRevision ?? '') : null;
    if (next === current) {return false;}
    current = next;
    setRenderer(next === null ? null : bridge.createRenderer());
    return true;
  };
}
