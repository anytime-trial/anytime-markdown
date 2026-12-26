#!/usr/bin/env node
// lib:pack が作った tarball を npm へ公開する。
//
// 使い方: node scripts/lib-publish/publish-libs.mjs [--out <dir>] [--dry-run]
//   --out      lib:pack の出力先（既定は <repo>/.lib-publish）
//   --dry-run  公開せず、公開する版と飛ばす版を表示する
//
// 公開は取り消せない（公開から 72 時間を過ぎた版は取り下げられない）。人の承認を得てから、
// `npm login` 済みの手元で実行する。CI からは実行しない。
//
// 公開済みの版は飛ばす。途中で失敗しても、直してから同じコマンドをやり直せる。
// 公開順は libs.json の順（依存される側が先）に従う。依存する側だけが先に公開されると、
// その間の `npm install` が解決に失敗するためである。

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function log(message) {
  process.stdout.write(`[lib-publish] ${message}\n`);
}

function parseArgs(argv) {
  const index = argv.indexOf('--out');
  if (index >= 0 && !argv[index + 1]) throw new Error('--out には lib:pack の出力先を指定する');
  return {
    outDir: resolve(index >= 0 ? argv[index + 1] : join(REPO_ROOT, '.lib-publish')),
    dryRun: argv.includes('--dry-run'),
  };
}

/** レジストリにその版があるか。無い（E404）ときだけ false を返し、ほかの失敗は投げる。 */
function isPublished(name, version) {
  try {
    const stdout = execFileSync('npm', ['view', `${name}@${version}`, 'version', '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return stdout.trim().length > 0;
  } catch (error) {
    const detail = `${error.stdout ?? ''}${error.stderr ?? ''}`;
    if (detail.includes('E404')) return false;
    throw new Error(`${name}@${version} の公開状況を確かめられない: ${detail.split('\n')[0]}`);
  }
}

function main() {
  const { outDir, dryRun } = parseArgs(process.argv.slice(2));
  const libraries = JSON.parse(readFileSync(join(outDir, 'libs.json'), 'utf8'));
  if (!dryRun) {
    // 未ログインのまま進むと、1 本目の公開で初めて失敗する。先に確かめる。
    const user = execFileSync('npm', ['whoami'], { encoding: 'utf8' }).trim();
    log(`npm のユーザー: ${user}`);
  }
  for (const lib of libraries) {
    const label = `${lib.name}@${lib.version}`;
    if (isPublished(lib.name, lib.version)) {
      log(`${label}: 公開済みのため飛ばす`);
      continue;
    }
    if (dryRun) {
      log(`${label}: 公開する（dry-run のため実行しない）`);
      continue;
    }
    execFileSync('npm', ['publish', join(outDir, 'tarballs', lib.tarball), '--access', 'public'], { stdio: 'inherit' });
    log(`${label}: 公開した`);
  }
}

try {
  main();
} catch (error) {
  process.stderr.write(`[lib-publish] 失敗: ${error.message}\n`);
  process.exitCode = 1;
}
