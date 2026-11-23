/**
 * PlantUML ローカル描画の package.json 貢献点の検査。
 * jar / java のパスは実行ファイルを指すため、ワークスペース設定（悪意あるリポジトリの
 * .vscode/settings.json）から変えられない machine スコープであることを固定する。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const readJson = (name: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')) as Record<string, unknown>;

type ConfigProp = { scope?: string; default?: unknown; enum?: string[]; description?: string; enumDescriptions?: string[] };
const pkg = readJson('package.json') as {
  contributes: { configuration: { properties: Record<string, ConfigProp> }; commands: Array<{ command: string; title: string }> };
};
const props = pkg.contributes.configuration.properties;
const KEYS = ['anytimeMarkdown.plantuml.renderer', 'anytimeMarkdown.plantuml.jarPath', 'anytimeMarkdown.plantuml.javaPath'];

describe('PlantUML の設定貢献点', () => {
  it.each(KEYS)('%s は machine スコープ', (key) => {
    expect(props[key]?.scope).toBe('machine');
  });

  it('描画方式の既定は server（既存ユーザーの挙動を変えない）', () => {
    expect(props['anytimeMarkdown.plantuml.renderer'].default).toBe('server');
    expect(props['anytimeMarkdown.plantuml.renderer'].enum).toEqual(['server', 'local']);
    expect(props['anytimeMarkdown.plantuml.javaPath'].default).toBe('java');
  });

  it('jar 選択コマンドを貢献している', () => {
    expect(pkg.contributes.commands.map((c) => c.command)).toContain('anytime-markdown.selectPlantUmlJar');
  });

  it.each(['package.nls.json', 'package.nls.ja.json'])('%s に参照する文言キーがすべてある', (file) => {
    const nls = readJson(file);
    const refs = [
      ...KEYS.flatMap((k) => [props[k].description, ...(props[k].enumDescriptions ?? [])]),
      pkg.contributes.commands.find((c) => c.command === 'anytime-markdown.selectPlantUmlJar')?.title,
    ]
      .filter((v): v is string => typeof v === 'string')
      .map((v) => v.replace(/^%|%$/g, ''));
    expect(refs.length).toBe(6);
    for (const key of refs) expect(typeof nls[key]).toBe('string');
  });
});
