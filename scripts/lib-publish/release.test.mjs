// scripts/lib-publish/release.sh の、公開に進まない経路のテスト。
// 実行: node --test scripts/lib-publish/release.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'release.sh');

test('release.sh: 対話端末が無ければ、何も実行せずに失敗する', () => {
  // PATH を空にして、npm を 1 度でも呼べば「見つからない」で別の失敗になるようにする。
  const result = spawnSync('/bin/bash', [SCRIPT], { encoding: 'utf8', input: 'yes\n', env: { PATH: '' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /対話端末で実行する/);
  assert.equal(result.stdout, '');
});

test('release.sh: 公開の前に、作成・検証・確認・人の承認の順で進む', () => {
  const source = readFileSync(SCRIPT, 'utf8');
  const order = ['lib:pack', 'lib:verify', 'npm run --silent lib:publish\n', "== 'yes'", '-- --publish'].map((marker) => source.indexOf(marker));
  assert.ok(order.every((index) => index >= 0), '手順の目印が見つからない');
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('release.sh: ワンタイムコードを引数で渡さない', () => {
  assert.doesNotMatch(readFileSync(SCRIPT, 'utf8'), /--otp/);
});
