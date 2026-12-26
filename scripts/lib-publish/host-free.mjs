// 実行環境が渡すモジュール（`vscode`）を読み込まないと決めた公開入口と、その検査。
//
// Why: `vscode` は VS Code が拡張へ渡すモジュールで、VS Code の外の Node.js には無い。
// uninstall スクリプトのように VS Code の外で動くコードが使う入口は、読み込むファイルのどれも
// `vscode` を参照してはならない。ES Modules の配布物は chunk に分かれるので、入口のファイルだけで
// なく、そこからたどれる全ファイルを調べる。

import { posix } from 'node:path';

/** 実行環境のモジュールを読み込まないと決めた入口。パッケージ名 → 入口の subpath。 */
export const HOST_FREE_ENTRIES = {
  '@anytime-trial/vscode-common': ['./atomic-write'],
};

/** 実行環境が渡すモジュールの名前。 */
export const HOST_MODULES = ['vscode'];

// `from "x"`・`import "x"`・`import("x")`・`require("x")` の指定子を拾う。
const SPECIFIER_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'])([^"'\n]+)\1/g;

/** import 指定子からパッケージ名を得る（`@scope/name/sub` は `@scope/name`）。 */
function packageNameOf(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** 相対の指定子を、実在するファイルのパスへ解決する。CommonJS は拡張子とフォルダの index を省く。 */
function resolveRelative(fromFile, specifier, readFile) {
  const base = posix.join(posix.dirname(fromFile), specifier);
  return [base, `${base}.js`, `${base}/index.js`].find((candidate) => readFile(candidate) !== undefined);
}

/**
 * 入口のファイルからたどれる配布物のうち、実行環境のモジュールを参照するものを返す。
 * 関数の中の動的 import も数える。バンドラは、実行されない参照も解決しようとするためである。
 *
 * @param {string} entryFile パッケージ相対の入口のファイル（`dist/esm/x.js`）
 * @param {(path: string) => string | undefined} readFile パッケージ相対のパスから中身を返す。無ければ undefined
 * @param {readonly string[]} hostModules 実行環境が渡すモジュールの名前
 * @returns {{file: string, module: string}[]} ファイル名の昇順
 */
export function hostModuleReferences(entryFile, readFile, hostModules) {
  if (readFile(entryFile) === undefined) throw new Error(`入口のファイルが無い: ${entryFile}`);
  const hosts = new Set(hostModules);
  const seen = new Set();
  const found = [];
  const queue = [entryFile];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, , specifier] of readFile(file).matchAll(SPECIFIER_RE)) {
      if (specifier.startsWith('.')) {
        const target = resolveRelative(file, specifier, readFile);
        if (!target) throw new Error(`${file} が読み込む ${specifier} が無い`);
        queue.push(target);
      } else if (hosts.has(packageNameOf(specifier)) && !found.some((hit) => hit.file === file)) {
        found.push({ file, module: packageNameOf(specifier) });
      }
    }
  }
  return found.sort((a, b) => a.file.localeCompare(b.file));
}
