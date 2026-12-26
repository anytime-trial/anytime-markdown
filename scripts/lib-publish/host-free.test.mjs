import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { hostModuleReferences, moduleSpecifiers, packageFileReader } from './host-free.mjs';

/** パスから中身を引く読み取り関数を作る。無いパスは undefined を返す。 */
const reader = (files) => (path) => files[path];

test('実行環境のモジュールを読まない入口は、参照なしと判定する', () => {
  const files = { 'dist/esm/mcp/atomicWrite.js': 'import * as fs from "node:fs";\nexport { writeFileAtomic };\n' };
  assert.deepEqual(hostModuleReferences('dist/esm/mcp/atomicWrite.js', reader(files), ['vscode']), []);
});

test('入口が直接 import していれば、そのファイルを返す', () => {
  const files = { 'dist/esm/index.js': 'import * as vscode from "vscode";\n' };
  assert.deepEqual(hostModuleReferences('dist/esm/index.js', reader(files), ['vscode']), [{ file: 'dist/esm/index.js', module: 'vscode' }]);
});

test('共有 chunk を通した import をたどる', () => {
  const files = {
    'dist/esm/mcp/atomicWrite.js': 'import { a } from "../chunks/chunk-AAAA.js";\nexport { a };\n',
    'dist/esm/chunks/chunk-AAAA.js': "import { TreeItem } from 'vscode';\nexport const a = 1;\n",
  };
  assert.deepEqual(hostModuleReferences('dist/esm/mcp/atomicWrite.js', reader(files), ['vscode']), [
    { file: 'dist/esm/chunks/chunk-AAAA.js', module: 'vscode' },
  ]);
});

test('CommonJS の拡張子なしの require と、フォルダの index をたどる', () => {
  const files = {
    'dist/cjs/a.js': 'var b = require("./b");\nvar c = require("./c");\n',
    'dist/cjs/b.js': 'module.exports = 1;\n',
    'dist/cjs/c/index.js': 'var v = __toESM(require("vscode"));\n',
  };
  assert.deepEqual(hostModuleReferences('dist/cjs/a.js', reader(files), ['vscode']), [{ file: 'dist/cjs/c/index.js', module: 'vscode' }]);
});

test('関数の中の動的 import と、副作用だけの import も参照として数える', () => {
  const files = {
    'dist/esm/a.js': 'import "./side.js";\nexport async function f() { return import("vscode"); }\n',
    'dist/esm/side.js': 'import "vscode/sub";\n',
  };
  assert.deepEqual(hostModuleReferences('dist/esm/a.js', reader(files), ['vscode']), [
    { file: 'dist/esm/a.js', module: 'vscode' },
    { file: 'dist/esm/side.js', module: 'vscode' },
  ]);
});

test('名前が前方一致するだけの別パッケージは数えない', () => {
  const files = { 'dist/esm/a.js': 'import x from "vscode-uri";\nimport y from "@types/vscode";\n' };
  assert.deepEqual(hostModuleReferences('dist/esm/a.js', reader(files), ['vscode']), []);
});

test('循環する import で止まる', () => {
  const files = { 'dist/esm/a.js': 'import "./b.js";\n', 'dist/esm/b.js': 'import "./a.js";\n' };
  assert.deepEqual(hostModuleReferences('dist/esm/a.js', reader(files), ['vscode']), []);
});

test('入口や、相対 import の先が無ければ、通さずに投げる', () => {
  assert.throws(() => hostModuleReferences('dist/esm/none.js', reader({}), ['vscode']), /無い/);
  assert.throws(() => hostModuleReferences('dist/esm/a.js', reader({ 'dist/esm/a.js': 'import "./gone.js";\n' }), ['vscode']), /gone/);
});

test('引数の前にコメントを挟んだ import() と require() を拾う', () => {
  const files = {
    'dist/esm/a.js': 'export async function f() { return import(/* webpackIgnore: true */ "vscode"); }\n',
    'dist/cjs/a.js': 'function f() { return require(/* webpackIgnore: true */ "vscode"); }\n',
  };
  assert.deepEqual(hostModuleReferences('dist/esm/a.js', reader(files), ['vscode']), [{ file: 'dist/esm/a.js', module: 'vscode' }]);
  assert.deepEqual(hostModuleReferences('dist/cjs/a.js', reader(files), ['vscode']), [{ file: 'dist/cjs/a.js', module: 'vscode' }]);
});

test('esbuild が ES Modules で出す __require と、require.resolve を拾う', () => {
  assert.deepEqual(moduleSpecifiers('function f() { return __require("vscode"); }'), ['vscode']);
  assert.deepEqual(moduleSpecifiers('function f() { return require.resolve("vscode"); }'), ['vscode']);
  assert.deepEqual(moduleSpecifiers('function f() { return __require.resolve(`vscode`); }'), ['vscode']);
});

test('export ... from の指定子を拾う', () => {
  assert.deepEqual(moduleSpecifiers('export { a } from "./a.js";\nexport * from "vscode";\n'), ['./a.js', 'vscode']);
});

test('文字列とコメントの中の import や require は、参照として数えない', () => {
  const source = [
    'const text = \'require("vscode")\';',
    'const tpl = `import x from "vscode"`;',
    '// import "./gone.js"',
    '/* require("vscode") */',
    'export const a = 1;',
  ].join('\n');
  assert.deepEqual(moduleSpecifiers(source), []);
  assert.deepEqual(hostModuleReferences('dist/esm/a.js', reader({ 'dist/esm/a.js': source }), ['vscode']), []);
});

test('packageFileReader: フォルダは無いものとして扱い、index へ解決できる', () => {
  const dir = mkdtempSync(join(tmpdir(), 'host-free-'));
  try {
    mkdirSync(join(dir, 'dist', 'cjs', 'c'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'cjs', 'a.js'), 'var c = require("./c");\n');
    writeFileSync(join(dir, 'dist', 'cjs', 'c', 'index.js'), 'var v = require("vscode");\n');
    const readFile = packageFileReader(dir);
    assert.equal(readFile('dist/cjs/c'), undefined);
    assert.equal(readFile('dist/cjs/none.js'), undefined);
    assert.deepEqual(hostModuleReferences('dist/cjs/a.js', readFile, ['vscode']), [{ file: 'dist/cjs/c/index.js', module: 'vscode' }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('module.require のような、プロパティとして呼ぶ require を拾う', () => {
  assert.deepEqual(moduleSpecifiers('exports.f = () => module.require("vscode");'), ['vscode']);
  assert.deepEqual(moduleSpecifiers('exports.f = () => module.require.resolve("vscode");'), ['vscode']);
});

test('フォルダの package.json が main を持てば、index.js より先にたどる', () => {
  const files = {
    'dist/cjs/a.js': 'var c = require("./c");\n',
    'dist/cjs/c/package.json': '{"main":"real.js"}',
    'dist/cjs/c/real.js': 'var v = require("vscode");\n',
    'dist/cjs/c/index.js': 'module.exports = 1;\n',
  };
  assert.deepEqual(hostModuleReferences('dist/cjs/a.js', reader(files), ['vscode']), [{ file: 'dist/cjs/c/real.js', module: 'vscode' }]);
});

test('main の無い package.json を持つフォルダは、index.js へ解決する', () => {
  const files = {
    'dist/cjs/a.js': 'var c = require("./c");\n',
    'dist/cjs/c/package.json': '{"type":"commonjs"}',
    'dist/cjs/c/index.js': 'var v = require("vscode");\n',
  };
  assert.deepEqual(hostModuleReferences('dist/cjs/a.js', reader(files), ['vscode']), [{ file: 'dist/cjs/c/index.js', module: 'vscode' }]);
});
