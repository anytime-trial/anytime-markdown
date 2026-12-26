// lib:pack・lib:verify・lib:publish が共有する、出力先の状態の読み書き。
//
// 3 つのコマンドは別々に実行するので、「確かめた tarball」と「公開する tarball」が同じであることを、
// 出力先に残す記録で保証する。
//   libs.json      lib:pack が書く。作った元のコミット、各 tarball の integrity、公開順
//   verified.json  lib:verify が書く。確かめた libs.json のハッシュ

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_OUT_DIR = join(REPO_ROOT, '.lib-publish');
/** lib:pack が作った出力先であることの印。印の無い、空でないフォルダは消さない。 */
export const OUT_MARKER = '.lib-publish-output';
/** 配布物の内容を決める入力。ここに未コミットの変更があれば、libs.json のコミットは内容を表さない。 */
const SOURCE_PATHS = ['libs', 'scripts/lib-publish', 'package-lock.json', 'tsconfig.base.json', 'LICENSE'];

/**
 * 引数を読む。未知の引数と値の欠落は失敗させる。
 * 公開は取り消せないので、打ち間違えた引数を黙って無視しない。
 *
 * @param {readonly string[]} argv
 * @param {Record<string, {type: 'boolean' | 'string'}>} [extraOptions]
 */
export function parseCliArgs(argv, extraOptions = {}) {
  const { values } = parseArgs({
    args: [...argv],
    options: { out: { type: 'string' }, ...extraOptions },
    strict: true,
    allowPositionals: false,
  });
  return { ...values, outDir: resolve(values.out ?? DEFAULT_OUT_DIR) };
}

/** npm と同じ形式（`sha512-<base64>`）の integrity を計算する。 */
export function tarballIntegrity(tarballPath) {
  return `sha512-${createHash('sha512').update(readFileSync(tarballPath)).digest('base64')}`;
}

export function sha256OfFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** 配布物の元になるソースの状態（コミットと、未コミットの変更の有無）。 */
export function sourceState() {
  const git = (args) => execFileSync('git', ['-C', REPO_ROOT, ...args], { encoding: 'utf8' }).trim();
  return {
    commit: git(['rev-parse', 'HEAD']),
    dirty: git(['status', '--porcelain', '--', ...SOURCE_PATHS]).length > 0,
  };
}

/** lib:pack の記録を読む。無ければ、lib:pack が済んでいないか途中で失敗している。 */
export function readLibsJson(outDir) {
  const path = join(outDir, 'libs.json');
  if (!existsSync(path)) throw new Error(`${path} が無い。npm run lib:pack を先に実行する（途中で失敗した場合も作られない）`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * 各 tarball が、lib:pack の記録したものと同じ内容であることを確かめる。
 * 違うものを返す（空なら一致）。
 */
export function mismatchedTarballs(outDir, libraries) {
  return libraries
    .filter((lib) => {
      const path = join(outDir, 'tarballs', lib.tarball);
      return !existsSync(path) || tarballIntegrity(path) !== lib.integrity;
    })
    .map((lib) => lib.tarball);
}
