#!/usr/bin/env node
// lib:pack が作り、lib:verify が確かめた tarball を npm へ公開する。
//
// 使い方: node scripts/lib-publish/publish-libs.mjs [--out <dir>] [--publish]
//   --out      lib:pack の出力先（既定は <repo>/.lib-publish）
//   --publish  実際に公開する。付けなければ、公開する版と飛ばす版を表示するだけで公開しない
//
// 公開は取り消せない（公開から 72 時間を過ぎた版は取り下げられない）。人の承認を得てから、
// `npm login` 済みの手元で `--publish` を付けて実行する。CI からは実行しない。
// 既定を「公開しない」にしているのは、引数の打ち間違いで公開が始まらないようにするためである。
//
// 公開の前に、全件について次を確かめる。1 つでも合わなければ、1 本も公開しない。
//   1. lib:verify が、いまの libs.json を確かめている
//   2. tarball が、lib:pack の記録した内容と同じである
//   3. tarball を作った元のコミットが、いまの HEAD と同じで、未コミットの変更が無い
//   4. 公開済みの版は、レジストリの内容と tarball の内容が同じである（違えば版の上げ忘れ）
//
// 公開済みの版は飛ばす。途中で失敗しても、直してから同じコマンドをやり直せる。
// 公開順は libs.json の順（依存される側が先）に従う。依存する側だけが先に公開されると、
// その間の `npm install` が解決に失敗するためである。

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { mismatchedTarballs, parseCliArgs, readLibsJson, sha256OfFile, sourceState } from './state.mjs';

function log(message) {
  process.stdout.write(`[lib-publish] ${message}\n`);
}

/** `npm view --json` が失敗したときの標準出力（`{"error": {...}}`）から、コードと要約を取り出す。 */
function npmErrorOf(error) {
  try {
    const parsed = JSON.parse(String(error.stdout ?? '')).error ?? {};
    return { code: parsed.code, summary: parsed.summary ?? parsed.detail ?? '' };
  } catch {
    // JSON でなければ、標準エラー出力の先頭をそのまま理由にする。
    return { code: undefined, summary: String(error.stderr ?? error.message).trim().split('\n')[0] };
  }
}

/** レジストリにあるその版の integrity を返す。版が無ければ undefined。ほかの失敗は投げる。 */
function publishedIntegrity(name, version) {
  try {
    const stdout = execFileSync('npm', ['view', `${name}@${version}`, 'dist.integrity', '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // 名前はあるが版が無いとき、npm は何も出力せず正常終了する。
    return stdout.trim().length > 0 ? JSON.parse(stdout) : undefined;
  } catch (error) {
    const { code, summary } = npmErrorOf(error);
    if (code === 'E404') return undefined;
    throw new Error(`${name}@${version} の公開状況を確かめられない: ${code ?? '不明'} ${summary}`);
  }
}

/** 公開の前提が崩れている点を集める（空なら公開してよい）。 */
function collectProblems(outDir, record, plans) {
  const problems = [];
  const verifiedPath = join(outDir, 'verified.json');
  const verified = existsSync(verifiedPath) ? JSON.parse(readFileSync(verifiedPath, 'utf8')) : undefined;
  if (verified?.libsSha256 !== sha256OfFile(join(outDir, 'libs.json'))) {
    problems.push('lib:verify が、いまの libs.json を確かめていない。npm run lib:verify を実行する');
  }
  const mismatched = mismatchedTarballs(outDir, record.libraries);
  if (mismatched.length > 0) problems.push(`tarball が lib:pack の記録と違う: ${mismatched.join(', ')}`);
  const current = sourceState();
  if (record.dirty || current.dirty) problems.push('未コミットの変更がある。コミットしてから npm run lib:pack をやり直す');
  if (record.commit !== current.commit) {
    problems.push(`tarball を作ったコミット（${record.commit.slice(0, 9)}）が、いまの HEAD（${current.commit.slice(0, 9)}）と違う`);
  }
  for (const plan of plans.filter((p) => p.published !== undefined && p.published !== p.lib.integrity)) {
    problems.push(`${plan.label}: 公開済みの内容と tarball の内容が違う。内容を変えたなら版を上げる`);
  }
  return problems;
}

function main() {
  const { outDir, publish } = parseCliArgs(process.argv.slice(2), { publish: { type: 'boolean' } });
  const record = readLibsJson(outDir);
  const plans = record.libraries.map((lib) => ({
    lib,
    label: `${lib.name}@${lib.version}`,
    published: publishedIntegrity(lib.name, lib.version),
  }));
  const problems = collectProblems(outDir, record, plans);
  for (const plan of plans) {
    log(`${plan.label}: ${plan.published === undefined ? '公開する' : '公開済みのため飛ばす'}`);
  }
  if (problems.length > 0) throw new Error(`公開の前提を満たしていない:\n- ${problems.join('\n- ')}`);
  if (!publish) {
    log('確認だけを行った。公開するには --publish を付ける');
    return;
  }
  // 未ログインのまま進むと、1 本目の公開で初めて失敗する。先に確かめる。
  log(`npm のユーザー: ${execFileSync('npm', ['whoami'], { encoding: 'utf8' }).trim()}`);
  for (const plan of plans.filter((p) => p.published === undefined)) {
    execFileSync('npm', ['publish', join(outDir, 'tarballs', plan.lib.tarball), '--access', 'public'], { stdio: 'inherit' });
    log(`${plan.label}: 公開した`);
  }
}

try {
  main();
} catch (error) {
  process.stderr.write(`[lib-publish] 失敗: ${error.message}\n`);
  process.exitCode = 1;
}
