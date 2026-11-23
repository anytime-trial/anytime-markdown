import {
  createPlantUmlBridge,
  createPlantUmlRendererSwitch,
  RENDER_PLANTUML_MESSAGE_TYPE,
  RENDER_PLANTUML_RESULT_MESSAGE_TYPE,
} from '../plantUmlBridge';

class FakeMessageTarget {
  private listener: ((event: MessageEvent) => void) | null = null;
  listenerCount = 0;

  addEventListener(_type: 'message', listener: (event: MessageEvent) => void): void {
    this.listener = listener;
    this.listenerCount++;
  }

  dispatch(data: unknown, origin = ''): void {
    this.listener?.({ data, origin } as MessageEvent);
  }
}

type Posted = { type: string; requestId: string; source: string };

function setup(timeoutMs = 60_000) {
  const target = new FakeMessageTarget();
  const posted: Posted[] = [];
  const bridge = createPlantUmlBridge((m) => posted.push(m), target, timeoutMs);
  return { target, posted, bridge };
}

describe('createPlantUmlBridge', () => {
  afterEach(() => jest.useRealTimers());

  it('ソースを拡張ホストへ送り、requestId が一致する結果の SVG で resolve する', async () => {
    const { target, posted, bridge } = setup();
    const promise = bridge.createRenderer().render('@startuml\nA->B\n@enduml');

    expect(posted).toEqual([{ type: RENDER_PLANTUML_MESSAGE_TYPE, requestId: expect.any(String), source: '@startuml\nA->B\n@enduml' }]);
    target.dispatch({ type: RENDER_PLANTUML_RESULT_MESSAGE_TYPE, requestId: 'other', svg: '<svg>x</svg>' });
    target.dispatch({ type: RENDER_PLANTUML_RESULT_MESSAGE_TYPE, requestId: posted[0].requestId, svg: '<svg/>' });

    await expect(promise).resolves.toBe('<svg/>');
  });

  it('ホストが返したエラーメッセージで reject する', async () => {
    const { target, posted, bridge } = setup();
    const promise = bridge.createRenderer().render('A->B');
    target.dispatch({ type: RENDER_PLANTUML_RESULT_MESSAGE_TYPE, requestId: posted[0].requestId, error: 'plantuml.jar が見つかりません' });
    await expect(promise).rejects.toThrow('plantuml.jar が見つかりません');
  });

  it('vscode-webview 以外の origin からの応答は無視する', async () => {
    jest.useFakeTimers();
    const { target, posted, bridge } = setup(1000);
    const promise = bridge.createRenderer().render('A->B');
    const assertion = expect(promise).rejects.toThrow('timeout');
    target.dispatch({ type: RENDER_PLANTUML_RESULT_MESSAGE_TYPE, requestId: posted[0].requestId, svg: '<svg/>' }, 'https://evil.example');
    jest.advanceTimersByTime(1000);
    await assertion;
  });

  it('応答が来なければタイムアウトで reject する', async () => {
    jest.useFakeTimers();
    const { bridge } = setup(1000);
    const promise = bridge.createRenderer().render('A->B');
    const assertion = expect(promise).rejects.toThrow('timeout');
    jest.advanceTimersByTime(1000);
    await assertion;
  });

  it('レンダラを何度作ってもメッセージ購読は 1 つ', () => {
    const { target, bridge } = setup();
    bridge.createRenderer();
    bridge.createRenderer();
    expect(target.listenerCount).toBe(1);
  });
});

describe('createPlantUmlRendererSwitch', () => {
  function setupSwitch() {
    const { bridge } = setup();
    const setRenderer = jest.fn();
    return { apply: createPlantUmlRendererSwitch(bridge, setRenderer), setRenderer };
  }

  it('初期状態（server）で server が来ても変更なし', () => {
    const { apply, setRenderer } = setupSwitch();
    expect(apply({ plantumlRenderer: 'server' })).toBe(false);
    expect(apply({})).toBe(false);
    expect(setRenderer).not.toHaveBeenCalled();
  });

  it('local でレンダラを登録し、同じ revision なら作り直さない', () => {
    const { apply, setRenderer } = setupSwitch();
    expect(apply({ plantumlRenderer: 'local', plantumlRendererRevision: 'r1' })).toBe(true);
    expect(setRenderer).toHaveBeenLastCalledWith(expect.objectContaining({ render: expect.any(Function) }));
    expect(apply({ plantumlRenderer: 'local', plantumlRendererRevision: 'r1' })).toBe(false);
    expect(setRenderer).toHaveBeenCalledTimes(1);
  });

  it('revision が変わると新しいレンダラへ差し替える（描画キャッシュを捨てるため）', () => {
    const { apply, setRenderer } = setupSwitch();
    apply({ plantumlRenderer: 'local', plantumlRendererRevision: 'r1' });
    const first = setRenderer.mock.calls[0][0];
    expect(apply({ plantumlRenderer: 'local', plantumlRendererRevision: 'r2' })).toBe(true);
    expect(setRenderer.mock.calls[1][0]).not.toBe(first);
  });

  it('server へ戻すとレンダラを解除する', () => {
    const { apply, setRenderer } = setupSwitch();
    apply({ plantumlRenderer: 'local', plantumlRendererRevision: 'r1' });
    expect(apply({ plantumlRenderer: 'server' })).toBe(true);
    expect(setRenderer).toHaveBeenLastCalledWith(null);
  });

  it('plantumlRenderer を含まない部分パッチでは現状を保つ', () => {
    const { apply, setRenderer } = setupSwitch();
    apply({ plantumlRenderer: 'local', plantumlRendererRevision: 'r1' });
    expect(apply({})).toBe(false);
    expect(setRenderer).toHaveBeenCalledTimes(1);
  });
});
