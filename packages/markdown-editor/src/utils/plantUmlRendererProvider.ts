/**
 * PlantUML のローカル描画プロバイダ登録口。
 *
 * 未登録（null）のときは従来どおり PLANTUML_SERVER へ送る Web 描画を意味する。
 * VS Code 拡張の webview が plantuml.jar 描画を選んだときだけ、拡張ホストへ
 * 中継するレンダラを登録する。React Context 非依存のモジュールレベル singleton。
 */

export interface PlantUmlRenderer {
  /**
   * skinparam 適用済みの PlantUML ソースから SVG 文字列を生成する。
   * 失敗時はユーザーへそのまま表示できるメッセージを持つ Error で reject する。
   */
  render(source: string): Promise<string>;
}

export type PlantUmlRendererChangeListener = (renderer: PlantUmlRenderer | null) => void;

let _renderer: PlantUmlRenderer | null = null;
const listeners = new Set<PlantUmlRendererChangeListener>();

export function setPlantUmlRenderer(renderer: PlantUmlRenderer | null): void {
  if (renderer === _renderer) return;
  _renderer = renderer;
  for (const listener of listeners) {
    try {
      listener(_renderer);
    } catch (error: unknown) {
      console.error("[plantUmlRendererProvider] listener failed", error);
    }
  }
}

export function getPlantUmlRenderer(): PlantUmlRenderer | null {
  return _renderer;
}

export function subscribePlantUmlRenderer(listener: PlantUmlRendererChangeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
