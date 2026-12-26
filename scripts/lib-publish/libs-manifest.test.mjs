// libs/ のソース側 package.json が、公開の前提を満たしていることを確かめる。

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PUBLISHED_SCOPE, workspacePackageBaseName } from '../workspace-roots.mjs';
import { publicEntries } from './manifest.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const LIBS_DIR = join(ROOT, 'libs');
const libraries = readdirSync(LIBS_DIR)
  .filter((name) => existsSync(join(LIBS_DIR, name, 'package.json')))
  .map((name) => ({ name, manifest: JSON.parse(readFileSync(join(LIBS_DIR, name, 'package.json'), 'utf8')) }));

test('libs/ にライブラリがある', () => {
  assert.ok(libraries.length > 0);
});

for (const { name, manifest } of libraries) {
  test(`${name}: 作業ツリーから直接は公開できない（private）`, () => {
    assert.equal(manifest.private, true);
  });

  test(`${name}: 公開に要る name・version・description・license を持つ`, () => {
    assert.equal(manifest.name, `${PUBLISHED_SCOPE}${name}`);
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.ok(manifest.description?.length > 0);
    assert.equal(manifest.license, 'MIT');
  });

  test(`${name}: src 直参照の入口を持たない`, () => {
    assert.deepEqual(
      Object.keys(manifest.exports).filter((subpath) => subpath.startsWith('./src')),
      [],
    );
  });

  test(`${name}: 内部パッケージへの依存は libs/ の中だけ`, () => {
    const internal = Object.keys(manifest.dependencies ?? {}).filter((dep) => workspacePackageBaseName(dep) !== undefined);
    const outside = internal.filter((dep) => !libraries.some((lib) => lib.manifest.name === dep));
    assert.deepEqual(outside, []);
  });
}

test('graph-core: io と presets を名前付きの入口で公開する', () => {
  const graphCore = libraries.find((lib) => lib.name === 'graph-core');
  const sources = Object.values(graphCore.manifest.exports).map((target) => target.slice(2));
  const subpaths = publicEntries(graphCore.manifest.exports, sources).map((entry) => entry.subpath);
  for (const expected of ['./io/exportDrawio', './io/exportSvg', './io/importDrawio', './presets/cooccurrenceFile']) {
    assert.ok(subpaths.includes(expected), expected);
  }
});
