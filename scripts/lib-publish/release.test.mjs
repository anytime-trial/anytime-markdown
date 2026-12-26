// scripts/lib-publish/release.sh のテスト。node の代役を PATH の先頭に置き、呼び出しを記録して確かめる。
// 実行: node --test scripts/lib-publish/release.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'release.sh');
const HAS_SCRIPT_COMMAND = spawnSync('/bin/sh', ['-c', 'command -v script'], { encoding: 'utf8' }).status === 0;

/** 呼び出しを記録し、指定した名前のスクリプトだけ失敗する node の代役を置いて、release.sh を実行する。 */
function run({ tty, failOn = '' }) {
  const dir = mkdtempSync(join(tmpdir(), 'lib-release-'));
  try {
    const calls = join(dir, 'calls');
    writeFileSync(join(dir, 'node'), `#!/bin/bash\necho "$*" >> "${calls}"\n[ "$1" = "${failOn}" ] && exit 1\nexit 0\n`);
    chmodSync(join(dir, 'node'), 0o755);
    const env = { PATH: `${dir}:/usr/bin:/bin` };
    const result = tty
      ? spawnSync('script', ['-qec', `/bin/bash ${SCRIPT}`, '/dev/null'], { encoding: 'utf8', env })
      : spawnSync('/bin/bash', [SCRIPT], { encoding: 'utf8', input: '', env });
    return { status: result.status, stderr: result.stderr, calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('release.sh: 対話端末が無ければ、何も実行せずに失敗する', () => {
  const result = run({ tty: false });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /対話端末で実行する/);
  assert.deepEqual(result.calls, []);
});

test('release.sh: 作成・検証・公開の順に呼ぶ', { skip: !HAS_SCRIPT_COMMAND }, () => {
  const result = run({ tty: true });
  assert.equal(result.status, 0);
  assert.deepEqual(result.calls, ['build-libs.mjs', 'verify-tarballs.mjs', 'publish-libs.mjs --publish']);
});

for (const failOn of ['build-libs.mjs', 'verify-tarballs.mjs']) {
  test(`release.sh: ${failOn} が失敗したら、公開を呼ばない`, { skip: !HAS_SCRIPT_COMMAND }, () => {
    const result = run({ tty: true, failOn });
    assert.notEqual(result.status, 0);
    assert.equal(result.calls.at(-1), failOn);
    assert.ok(!result.calls.some((call) => call.includes('--publish')));
  });
}
