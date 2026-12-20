// マニフェスト契約テスト。
//
// activate は .claude/ の作成・スキルとフックの配置・.mcp.json の書き込み・daemon の起動と
// git の実行を、開いたフォルダの lep.json や .vscode/settings.json に従って行う。
// 'limited' は「拡張が自分で isTrusted を判定する」という宣言であり、判定が無ければ
// 信頼していないフォルダでもこのすべてが走る。
//
// activate 内の個別の isTrusted 判定にしないのは、処理を足すたびに判定漏れが起こり得るため。
// 信頼なしで使える機能が無いので、起動そのものを VS Code に止めさせる。
import manifest from '../../package.json';
import nlsEn from '../../package.nls.json';
import nlsJa from '../../package.nls.ja.json';

describe('vscode-trail-extension manifest: Workspace Trust', () => {
  const trust = manifest.capabilities.untrustedWorkspaces;

  it('信頼していないワークスペースでは起動しない', () => {
    expect(trust.supported).toBe(false);
  });

  it('理由の説明文が英語と日本語の両方にある', () => {
    const key = trust.description.replace(/^%|%$/g, '');
    expect(nlsEn).toHaveProperty([key], expect.stringMatching(/\S/));
    expect(nlsJa).toHaveProperty([key], expect.stringMatching(/\S/));
  });
});
