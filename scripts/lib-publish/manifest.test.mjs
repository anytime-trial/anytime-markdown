import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildPublishManifest, jsonDeclaration, outDirConflict, publicEntries, renderReadme, undeclaredImports } from './manifest.mjs';

const SRC_FILES = ['src/index.ts', 'src/Button.ts', 'src/dom.ts', 'src/engine/index.ts', 'src/io/exportSvg.ts', 'src/io/exportSvg.test.ts', 'src/types.d.ts'];

test('publicEntries: 文字列の入口を、ソースと出力名の組にする', () => {
  const entries = publicEntries({ '.': './src/index.ts', './engine': './src/engine/index.ts' }, SRC_FILES);
  assert.deepEqual(entries, [
    { subpath: '.', source: 'src/index.ts', outName: 'index' },
    { subpath: './engine', source: 'src/engine/index.ts', outName: 'engine/index' },
  ]);
});

test('publicEntries: ワイルドカードを実在するソースへ展開し、テストと型定義を除く', () => {
  const entries = publicEntries({ './io/*': './src/io/*.ts', './*': './src/*.ts' }, SRC_FILES);
  assert.deepEqual(
    entries.map((e) => e.subpath),
    ['./Button', './dom', './index', './io/exportSvg'],
  );
});

test('publicEntries: ビルド出力を指す入口を、対応するソースへ読み替える', () => {
  const entries = publicEntries(
    { '.': { types: './out/index.d.ts', default: './out/index.js' }, './webview': './src/webview/index.ts' },
    ['src/index.ts', 'src/webview/index.ts'],
  );
  assert.deepEqual(entries, [
    { subpath: '.', source: 'src/index.ts', outName: 'index' },
    { subpath: './webview', source: 'src/webview/index.ts', outName: 'webview/index' },
  ]);
});

test('publicEntries: src 直参照の入口は拒否する', () => {
  assert.throws(() => publicEntries({ './src/*': './src/*' }, SRC_FILES), /src/);
});

test('publicEntries: ソースが実在しない入口は拒否する', () => {
  assert.throws(() => publicEntries({ './missing': './src/missing.ts' }, SRC_FILES), /missing/);
});

test('publicEntries: exports が無ければ拒否する', () => {
  assert.throws(() => publicEntries(undefined, SRC_FILES), /exports/);
});

const SOURCE = {
  name: '@anytime-markdown/chart-core',
  version: '0.1.0',
  description: 'chart',
  license: 'MIT',
  private: true,
  main: 'src/index.ts',
  scripts: { test: 'jest' },
  dependencies: { '@anytime-markdown/ui-core': '*', three: '0.185.1' },
  peerDependencies: { react: '>=18' },
  devDependencies: { jest: '30.5.2' },
};
const ENTRIES = [
  { subpath: '.', source: 'src/index.ts', outName: 'index' },
  { subpath: './engine', source: 'src/engine/index.ts', outName: 'engine/index' },
];
const CONTEXT = {
  directory: 'libs/chart-core',
  libraryVersions: new Map([['@anytime-markdown/ui-core', '0.2.0']]),
};

test('buildPublishManifest: 入口ごとに型・ESM・CommonJS を出す', () => {
  const manifest = buildPublishManifest(SOURCE, ENTRIES, CONTEXT);
  assert.deepEqual(manifest.exports['./engine'], {
    types: './dist/types/engine/index.d.ts',
    import: './dist/esm/engine/index.js',
    require: './dist/cjs/engine/index.js',
  });
  assert.equal(manifest.main, './dist/cjs/index.js');
  assert.equal(manifest.module, './dist/esm/index.js');
  assert.equal(manifest.types, './dist/types/index.d.ts');
  assert.deepEqual(manifest.files, ['dist']);
});

test('buildPublishManifest: exports を読まない型解決（moduleResolution: node）にも、入口ごとの型の位置を渡す', () => {
  const manifest = buildPublishManifest(SOURCE, ENTRIES, CONTEXT);
  assert.deepEqual(manifest.typesVersions, { '*': { engine: ['dist/types/engine/index.d.ts'] } });
});

test('buildPublishManifest: 入口がルートだけなら typesVersions を持たない', () => {
  const manifest = buildPublishManifest(SOURCE, [ENTRIES[0]], CONTEXT);
  assert.equal('typesVersions' in manifest, false);
});

test('buildPublishManifest: private・scripts・devDependencies を持たず、public で公開する', () => {
  const manifest = buildPublishManifest(SOURCE, ENTRIES, CONTEXT);
  assert.equal('private' in manifest, false);
  assert.equal('scripts' in manifest, false);
  assert.equal('devDependencies' in manifest, false);
  assert.deepEqual(manifest.publishConfig, { access: 'public' });
});

test('buildPublishManifest: 公開ライブラリ同士の依存をキャレットにし、外部依存はそのまま残す', () => {
  const manifest = buildPublishManifest(SOURCE, ENTRIES, CONTEXT);
  assert.deepEqual(manifest.dependencies, { '@anytime-markdown/ui-core': '^0.2.0', three: '0.185.1' });
  assert.deepEqual(manifest.peerDependencies, { react: '>=18' });
});

test('buildPublishManifest: 公開ライブラリへの依存の下限は、パッチ版に追従させない', () => {
  // パッチ版まで追従させると、ui-core のパッチ公開のたびに依存する側の package.json が変わり、
  // 全部の版を上げ直すことになる。
  const context = { ...CONTEXT, libraryVersions: new Map([['@anytime-markdown/ui-core', '1.3.7']]) };
  assert.equal(buildPublishManifest(SOURCE, ENTRIES, context).dependencies['@anytime-markdown/ui-core'], '^1.3.0');
});

test('buildPublishManifest: 任意の peerDependencies の指定を引き継ぐ', () => {
  const source = { ...SOURCE, peerDependenciesMeta: { react: { optional: true } } };
  assert.deepEqual(buildPublishManifest(source, ENTRIES, CONTEXT).peerDependenciesMeta, { react: { optional: true } });
});

test('buildPublishManifest: 公開しない内部パッケージへの依存は拒否する', () => {
  const source = { ...SOURCE, dependencies: { '@anytime-markdown/markdown-editor': '*' } };
  assert.throws(() => buildPublishManifest(source, ENTRIES, CONTEXT), /markdown-editor/);
});

test('buildPublishManifest: ルートの入口が無ければ拒否する', () => {
  assert.throws(() => buildPublishManifest(SOURCE, [ENTRIES[1]], CONTEXT), /"\."/);
});

test('buildPublishManifest: リポジトリ内の置き場所を記録する', () => {
  const manifest = buildPublishManifest(SOURCE, ENTRIES, CONTEXT);
  assert.equal(manifest.repository.directory, 'libs/chart-core');
});

test('undeclaredImports: 依存に宣言していない外部 import を、パッケージ名で返す', () => {
  const manifest = { dependencies: { three: '1.0.0', '@scope/a': '1.0.0' }, peerDependencies: { react: '>=18' } };
  const imports = ['three/examples/jsm/x.js', '@scope/a/sub', 'react', 'node:fs', 'path', 'vscode', '@scope/b/sub', 'lodash'];
  assert.deepEqual(undeclaredImports(imports, manifest, ['fs', 'path']), ['@scope/b', 'lodash']);
});

test('jsonDeclaration: JSON の値から、同じ形の型定義を作る', () => {
  const text = jsonDeclaration({ title: 'T', 'a-b': 1, nested: { on: true, none: null }, list: ['x', 2] });
  assert.equal(
    text,
    'declare const value: { "title": string; "a-b": number; "nested": { "on": boolean; "none": null }; "list": (string | number)[] };\nexport default value;\n',
  );
});

test('jsonDeclaration: 空の配列は unknown[] にする', () => {
  assert.match(jsonDeclaration({ list: [] }), /"list": unknown\[\]/);
});

test('outDirConflict: 保護するフォルダと重なる出力先を理由つきで返す', () => {
  const protectedDirs = ['/repo/libs', '/repo/packages'];
  assert.match(outDirConflict('/repo/libs', '/repo', protectedDirs), /libs/);
  assert.match(outDirConflict('/repo/libs/out', '/repo', protectedDirs), /libs/);
  assert.match(outDirConflict('/repo', '/repo', protectedDirs), /リポジトリのルート/);
  assert.match(outDirConflict('/', '/repo', protectedDirs), /含む/);
});

test('outDirConflict: 重ならない出力先は undefined を返す', () => {
  const protectedDirs = ['/repo/libs', '/repo/packages'];
  assert.equal(outDirConflict('/repo/.lib-publish', '/repo', protectedDirs), undefined);
  assert.equal(outDirConflict('/tmp/out', '/repo', protectedDirs), undefined);
  assert.equal(outDirConflict('/repo/libs-out', '/repo', protectedDirs), undefined);
});

test('renderReadme: 導入コマンドと公開入口の一覧を書く', () => {
  const readme = renderReadme(buildPublishManifest(SOURCE, ENTRIES, CONTEXT));
  assert.match(readme, /npm install @anytime-markdown\/chart-core/);
  assert.match(readme, /`@anytime-markdown\/chart-core`/);
  assert.match(readme, /`@anytime-markdown\/chart-core\/engine`/);
});
