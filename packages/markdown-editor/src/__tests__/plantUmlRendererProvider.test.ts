import {
  getPlantUmlRenderer,
  type PlantUmlRenderer,
  setPlantUmlRenderer,
  subscribePlantUmlRenderer,
} from "../utils/plantUmlRendererProvider";

describe("plantUmlRendererProvider", () => {
  afterEach(() => setPlantUmlRenderer(null));

  const renderer: PlantUmlRenderer = { render: async () => "<svg/>" };

  it("未登録なら null（Web サーバー描画を意味する）", () => {
    expect(getPlantUmlRenderer()).toBeNull();
  });

  it("登録したレンダラを返し、null で解除できる", () => {
    setPlantUmlRenderer(renderer);
    expect(getPlantUmlRenderer()).toBe(renderer);
    setPlantUmlRenderer(null);
    expect(getPlantUmlRenderer()).toBeNull();
  });

  it("変更を購読者へ通知し、解除後は通知しない", () => {
    const listener = jest.fn();
    const unsubscribe = subscribePlantUmlRenderer(listener);
    setPlantUmlRenderer(renderer);
    expect(listener).toHaveBeenCalledWith(renderer);
    unsubscribe();
    setPlantUmlRenderer(null);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("同じレンダラの再登録では通知しない", () => {
    setPlantUmlRenderer(renderer);
    const listener = jest.fn();
    subscribePlantUmlRenderer(listener);
    setPlantUmlRenderer(renderer);
    expect(listener).not.toHaveBeenCalled();
  });
});
