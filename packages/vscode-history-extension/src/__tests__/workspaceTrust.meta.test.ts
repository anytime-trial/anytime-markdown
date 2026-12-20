// マニフェスト契約テスト。
//
// 起動直後から、開いたフォルダを cwd にして git を実行する。git はリポジトリ内の設定
// （core.fsmonitor 等）に書かれたコマンドを実行し得るため、信頼していないフォルダでは動かせない。
// 'limited' は「拡張が自分で isTrusted を判定する」という宣言であり、判定が無ければ素通りする。
//
// 個別の isTrusted 判定にしないのは、git を呼ぶ処理を足すたびに判定漏れが起こり得るため。
import * as fs from 'node:fs';
import * as path from 'node:path';

interface Manifest {
  capabilities: { untrustedWorkspaces: { supported: boolean | string; description: string } };
}

function readJson<T>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '../..', name), 'utf8')) as T;
}

describe('vscode-history-extension manifest: Workspace Trust', () => {
  const trust = readJson<Manifest>('package.json').capabilities.untrustedWorkspaces;

  it('信頼していないワークスペースでは起動しない', () => {
    expect(trust.supported).toBe(false);
  });

  it.each(['package.nls.json', 'package.nls.ja.json'])('理由の説明文が %s にある', (file) => {
    const key = trust.description.replace(/^%|%$/g, '');
    expect(readJson<Record<string, string>>(file)).toHaveProperty([key], expect.stringMatching(/\S/));
  });
});
