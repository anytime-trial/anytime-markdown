#!/usr/bin/env node
// libs/ の共通ライブラリから、npm 公開用の配布物と tarball を作る。
//
// 使い方: node scripts/lib-publish/build-libs.mjs [--out <dir>]
//   出力先の既定は <repo>/.lib-publish。<out>/<pkg>/ に配布物、<out>/tarballs/ に .tgz、
//   <out>/libs.json に、作った元のコミット・各 tarball の integrity・公開順（依存される側が先）を書く。
//   出力先の下は毎回作り直す。ソースと重なる場所と、本コマンドが作っていない空でないフォルダは拒否する。
//
// 配布物の構成（<out>/<pkg>/）:
//   package.json  公開用（manifest.mjs が導出）
//   dist/esm/     ES Modules。入口をまとめてバンドルし、共有部分はチャンクに分ける
//   dist/cjs/     CommonJS。ファイル単位で変換する
//   dist/types/   型定義
//
// Why not: CommonJS も入口ごとにバンドルする方式は採らない。入口をまたいで共有する
// モジュール（ui-core の翻訳の登録先など）が入口の数だけ複製され、状態が割れる。
// ES Modules はチャンク分割で、CommonJS はファイル単位の変換で、モジュールを 1 つに保つ。

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';

import { build } from 'esbuild';

import { buildPublishManifest, jsonDeclaration, outDirConflict, publicEntries, renderReadme, undeclaredImports } from './manifest.mjs';
import { OUT_MARKER, parseCliArgs, REPO_ROOT, sourceState } from './state.mjs';

const LIBS_DIR = join(REPO_ROOT, 'libs');
const TSC_BIN = join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const SKIP_DIRS = new Set(['__tests__', '__mocks__']);
const TEST_FILE_RE = /\.(test|spec)\.ts$/;
// tsconfig の paths は読ませない。兄弟ライブラリを相対パスへ解決し、依存として外へ出すべき
// ソースを配布物へ取り込んでしまうためである。挙動に効く設定だけをここで渡す。
const TSCONFIG_RAW = { compilerOptions: { target: 'ES2022', useDefineForClassFields: false, jsx: 'react-jsx' } };
// tarball に入ってよいファイル（SEC-03）。
const ALLOWED_TARBALL_FILE_RE = /^(package\.json|README\.md|LICENSE|dist\/.+\.(js|d\.ts|json))$/;

function log(message) {
  process.stdout.write(`[lib-publish] ${message}\n`);
}

/**
 * 出力先を空にして使える状態にする。
 * 出力先の下は作り直すたびに削除するので、ソースと重なる場所と、本コマンドが作っていない
 * 空でないフォルダは拒否する（`--out libs` でソースを消さないため）。
 */
function prepareOutDir(outDir) {
  const protectedDirs = ['libs', 'packages', 'scripts', 'node_modules', '.git', '.github', '.claude'].map((name) => join(REPO_ROOT, name));
  const conflict = outDirConflict(outDir, REPO_ROOT, protectedDirs);
  if (conflict) throw new Error(`--out ${outDir} は使えない: ${conflict}`);
  if (existsSync(outDir) && readdirSync(outDir).length > 0 && !existsSync(join(outDir, OUT_MARKER))) {
    throw new Error(`--out ${outDir} は使えない: lib:pack が作ったフォルダではなく、空でもない`);
  }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'tarballs'), { recursive: true });
  writeFileSync(join(outDir, OUT_MARKER), 'npm run lib:pack の出力先。中身は実行のたびに作り直される。\n');
}

/** パッケージ相対（`src/...`）で、テストとモックを除いたファイルを集める。 */
function walkSources(pkgDir, dir = join(pkgDir, 'src'), acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walkSources(pkgDir, join(dir, entry.name), acc);
      continue;
    }
    if (!TEST_FILE_RE.test(entry.name)) acc.push(relative(pkgDir, join(dir, entry.name)).split(sep).join('/'));
  }
  return acc;
}

function loadLibraries() {
  return readdirSync(LIBS_DIR)
    .filter((name) => existsSync(join(LIBS_DIR, name, 'package.json')))
    .map((name) => {
      const pkgDir = join(LIBS_DIR, name);
      const source = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
      const files = walkSources(pkgDir);
      const tsFiles = files.filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'));
      return { name, pkgDir, source, files, tsFiles, entries: publicEntries(source.exports, tsFiles) };
    });
}

/** 依存される側が先に来る順へ並べる（公開順）。 */
function sortByDependency(libraries) {
  const byName = new Map(libraries.map((lib) => [lib.source.name, lib]));
  const sorted = [];
  const visit = (lib, trail) => {
    if (sorted.includes(lib)) return;
    if (trail.includes(lib)) throw new Error(`依存が循環している: ${[...trail, lib].map((l) => l.name).join(' -> ')}`);
    for (const dep of Object.keys(lib.source.dependencies ?? {})) {
      const depLib = byName.get(dep);
      if (depLib) visit(depLib, [...trail, lib]);
    }
    sorted.push(lib);
  };
  for (const lib of libraries) visit(lib, []);
  return sorted;
}

async function buildEsm(lib, manifest, stagingDir) {
  const result = await build({
    absWorkingDir: lib.pkgDir,
    entryPoints: Object.fromEntries(lib.entries.map((entry) => [entry.outName, entry.source])),
    outdir: join(stagingDir, 'dist', 'esm'),
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'neutral',
    packages: 'external',
    chunkNames: 'chunks/[name]-[hash]',
    tsconfigRaw: TSCONFIG_RAW,
    metafile: true,
    logLevel: 'warning',
  });
  // 兄弟ライブラリや node_modules のソースを取り込んでいたら、依存の外出しに失敗している。
  const foreign = Object.keys(result.metafile.inputs).filter((input) => !input.startsWith('src/'));
  if (foreign.length > 0) throw new Error(`${lib.name}: パッケージ外のソースを取り込んだ: ${foreign.slice(0, 5).join(', ')}`);
  const externals = Object.values(result.metafile.outputs).flatMap((output) => output.imports.filter((i) => i.external).map((i) => i.path));
  const undeclared = undeclaredImports(externals, manifest, builtinModules);
  if (undeclared.length > 0) throw new Error(`${lib.name}: 依存に宣言していないパッケージを import している: ${undeclared.join(', ')}`);
  writeFileSync(join(stagingDir, 'dist', 'esm', 'package.json'), `${JSON.stringify({ type: 'module' })}\n`);
}

async function buildCjs(lib, stagingDir) {
  const outDir = join(stagingDir, 'dist', 'cjs');
  await build({
    absWorkingDir: lib.pkgDir,
    entryPoints: lib.tsFiles,
    outdir: outDir,
    outbase: 'src',
    bundle: false,
    format: 'cjs',
    platform: 'node',
    tsconfigRaw: TSCONFIG_RAW,
    logLevel: 'warning',
  });
  // ファイル単位の変換では JSON の import が require のまま残るので、JSON を同じ位置へ置く。
  for (const file of lib.files.filter((f) => f.endsWith('.json'))) {
    const target = join(outDir, file.slice('src/'.length));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(lib.pkgDir, file), target);
  }
  writeFileSync(join(outDir, 'package.json'), `${JSON.stringify({ type: 'commonjs' })}\n`);
}

/**
 * 全ライブラリの型定義を 1 回の tsc で出力し、<typesDir>/<pkg>/src/ に得る。
 * ライブラリ同士の import は node_modules のリンク経由でソースへ解決されるため、
 * 1 つのプログラムにまとめ、rootDir を libs/ にして出力位置を固定する。
 */
function emitDeclarations(libraries, outDir) {
  const typesDir = join(outDir, '.types');
  mkdirSync(typesDir, { recursive: true });
  const tsconfigPath = join(typesDir, 'tsconfig.json');
  const tsconfig = {
    extends: join(REPO_ROOT, 'tsconfig.base.json'),
    compilerOptions: {
      module: 'ESNext',
      moduleResolution: 'bundler',
      resolveJsonModule: true,
      isolatedModules: true,
      declaration: true,
      emitDeclarationOnly: true,
      noEmit: false,
      sourceMap: false,
      rootDir: LIBS_DIR,
      outDir: join(typesDir, 'out'),
      types: ['node'],
      // 設定ファイルは出力先に置く。出力先がリポジトリの外でも型定義を見つけられるよう、場所を固定する。
      typeRoots: [join(REPO_ROOT, 'node_modules', '@types')],
    },
    files: libraries.flatMap((lib) => lib.tsFiles.map((file) => join(lib.pkgDir, file))),
  };
  writeFileSync(tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`);
  execFileSync(process.execPath, [TSC_BIN, '-p', tsconfigPath], { cwd: REPO_ROOT, stdio: 'inherit' });
  return join(typesDir, 'out');
}

/**
 * 型定義を配布物へ置く。JSON を import する型定義のために、JSON と同じ形の `x.json.d.ts` を並べる
 * （理由は manifest.mjs の jsonDeclaration）。
 */
function placeDeclarations(lib, typesRoot, stagingDir) {
  const typesDir = join(stagingDir, 'dist', 'types');
  cpSync(join(typesRoot, lib.name, 'src'), typesDir, { recursive: true });
  for (const file of lib.files.filter((f) => f.endsWith('.json'))) {
    const target = join(typesDir, `${file.slice('src/'.length)}.d.ts`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, jsonDeclaration(JSON.parse(readFileSync(join(lib.pkgDir, file), 'utf8'))));
  }
}

/** 公開用 package.json の入口が、すべて配布物に実在することを確かめる。 */
function assertExportsExist(lib, manifest, stagingDir) {
  const missing = Object.values(manifest.exports)
    .flatMap((conditions) => Object.values(conditions))
    .filter((target) => !existsSync(join(stagingDir, target)));
  if (missing.length > 0) throw new Error(`${lib.name}: 入口の指す先が無い: ${missing.slice(0, 5).join(', ')}`);
}

function pack(lib, stagingDir, tarballDir) {
  const stdout = execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', tarballDir], {
    cwd: stagingDir,
    encoding: 'utf8',
  });
  const [packed] = JSON.parse(stdout);
  const unexpected = packed.files.map((file) => file.path).filter((path) => !ALLOWED_TARBALL_FILE_RE.test(path));
  if (unexpected.length > 0) {
    // 検査に落ちた tarball を残さない。残すと、次に公開コマンドが拾える場所に未検査の内容が置かれる。
    rmSync(join(tarballDir, packed.filename), { force: true });
    throw new Error(`${lib.name}: tarball に想定外のファイルがある: ${unexpected.slice(0, 5).join(', ')}`);
  }
  return { tarball: packed.filename, integrity: packed.integrity, fileCount: packed.files.length };
}

async function main() {
  const { outDir } = parseCliArgs(process.argv.slice(2));
  // 前回の libs.json と tarball を先に消す。途中で失敗したとき、古い一覧と新しい tarball が混ざらない。
  prepareOutDir(outDir);
  const source = sourceState();
  const libraries = sortByDependency(loadLibraries());
  const libraryVersions = new Map(libraries.map((lib) => [lib.source.name, lib.source.version]));
  const tarballDir = join(outDir, 'tarballs');

  log(`型定義を出力する（${libraries.length} 本）`);
  const typesRoot = emitDeclarations(libraries, outDir);

  const summary = [];
  for (const lib of libraries) {
    const stagingDir = join(outDir, lib.name);
    mkdirSync(stagingDir, { recursive: true });
    const manifest = buildPublishManifest(lib.source, lib.entries, { directory: `libs/${lib.name}`, libraryVersions });
    await buildEsm(lib, manifest, stagingDir);
    await buildCjs(lib, stagingDir);
    placeDeclarations(lib, typesRoot, stagingDir);
    writeFileSync(join(stagingDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const readmePath = join(lib.pkgDir, 'README.md');
    writeFileSync(join(stagingDir, 'README.md'), existsSync(readmePath) ? readFileSync(readmePath, 'utf8') : renderReadme(manifest));
    cpSync(join(REPO_ROOT, 'LICENSE'), join(stagingDir, 'LICENSE'));
    assertExportsExist(lib, manifest, stagingDir);
    const { tarball, integrity, fileCount } = pack(lib, stagingDir, tarballDir);
    summary.push({ name: manifest.name, version: manifest.version, tarball, integrity, entries: lib.entries.map((entry) => entry.subpath) });
    log(`${manifest.name}@${manifest.version}: 入口 ${lib.entries.length}、ファイル ${fileCount}、${tarball}`);
  }
  writeFileSync(join(outDir, 'libs.json'), `${JSON.stringify({ ...source, libraries: summary }, null, 2)}\n`);
  if (source.dirty) log('注意: 未コミットの変更を含むソースから作った。この tarball は公開できない');
  log(`完了: ${tarballDir}`);
}

main().catch((error) => {
  process.stderr.write(`[lib-publish] 失敗: ${error.stack ?? error}\n`);
  process.exitCode = 1;
});
