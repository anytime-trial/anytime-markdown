// マニフェスト契約テスト。
//
// TrailDataServer は拡張ホストの activate でしか起動しない。activationEvents が
// `onView:anytimeTrail.dashboard` だけだと、Trail ビューを開くまで MCP もビューアも接続先が無い。
import manifest from '../../package.json';

describe('vscode-trail-extension manifest: activationEvents', () => {
  it('UI 操作に依存せず activate する（デーモンの起動条件を UI から切り離す）', () => {
    expect(manifest.activationEvents).toContain('onStartupFinished');
  });

  it('既存の onView トリガを失わない', () => {
    expect(manifest.activationEvents).toContain('onView:anytimeTrail.dashboard');
  });
});
