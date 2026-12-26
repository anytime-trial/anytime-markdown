#!/usr/bin/env node
// lib:pack が作り、lib:verify が確かめた tarball を npm へ公開する。
//
// 使い方: node scripts/lib-publish/publish-libs.mjs [--out <dir>] [--publish]
//   --out      lib:pack の出力先（既定は <repo>/.lib-publish）
//   --publish  公開する版を表示した後、人の承認と 2FA のワンタイムコードを端末で受け取って公開する。
//              付けなければ、公開する版と飛ばす版を表示するだけで公開しない
//
// 公開は取り消せない（公開から 72 時間を過ぎた版は取り下げられない）。`--publish` は、人が
// `npm login` 済みの対話端末で実行する。Claude Code の `!` や CI からは実行できない（承認と
// 2FA の確認を入力できないため、公開の前に失敗する）。
// 既定を「公開しない」にしているのは、引数の打ち間違いで公開が始まらないようにするためである。
// Why not: 2FA を省略できるアクセストークンは使わない。漏れると誰でも公開できるためである。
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

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { publishWithApproval } from './publish-flow.mjs';
import { ask, askSecret } from './terminal-input.mjs';
import { mismatchedTarballs, parseCliArgs, readLibsJson, sha256OfFile, sourceState, tarballIntegrity } from './state.mjs';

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

/**
 * 1 本を公開し、成否を返す。
 * ワンタイムコードは、この npm publish にだけ環境変数で渡す（引数はプロセス一覧に出る）。
 * コードを渡すときは標準入力を閉じる。開けておくと、コードが切れたときに npm が自分で入力を求め、
 * その入力は画面に表示される。閉じておけば npm は失敗で戻り、こちらが表示なしで受け取り直す。
 */
function publishOne(tarballPath, otp) {
  const { npm_config_otp: _inherited, ...env } = process.env;
  const result = spawnSync('npm', ['publish', tarballPath, '--access', 'public'], {
    env: otp ? { ...env, npm_config_otp: otp } : env,
    stdio: [otp ? 'ignore' : 'inherit', 'inherit', 'inherit'],
  });
  return result.status === 0;
}

async function main() {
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
  const targets = plans.filter((p) => p.published === undefined).map((p) => p.lib);
  if (targets.length === 0) {
    log('公開する版は無い。内容を変えたライブラリは、版を上げてから実行する');
    return;
  }
  if (!publish) {
    log('確認だけを行った。公開するには --publish を付ける');
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('--publish は対話端末で実行する（承認と 2FA の確認を入力できないため）');
  }
  // 未ログインのまま進むと、1 本目の公開で初めて失敗する。先に確かめる。
  log(`npm のユーザー: ${execFileSync('npm', ['whoami'], { encoding: 'utf8' }).trim()}`);
  const tarballPath = (lib) => join(outDir, 'tarballs', lib.tarball);
  await publishWithApproval(targets, {
    ask,
    askSecret,
    publishOne: (lib, otp) => publishOne(tarballPath(lib), otp),
    // 表示したときに読んだ記録（メモリ上の integrity）と比べる。libs.json は読み直さない。
    isUnchanged: (lib) => existsSync(tarballPath(lib)) && tarballIntegrity(tarballPath(lib)) === lib.integrity,
    log,
  });
  log('公開した。レジストリへの反映には数分かかることがある');
}

try {
  await main();
} catch (error) {
  process.stderr.write(`[lib-publish] 失敗: ${error.message}\n`);
  process.exitCode = 1;
}
