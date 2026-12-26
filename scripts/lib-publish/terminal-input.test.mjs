// scripts/lib-publish/terminal-input.mjs のテスト。擬似端末の中で実行して、表示と受け取りを確かめる。
// 実行: node --test scripts/lib-publish/terminal-input.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODULE_URL = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'terminal-input.mjs')).href;
const HAS_SCRIPT_COMMAND = spawnSync('/bin/sh', ['-c', 'command -v script'], { encoding: 'utf8' }).status === 0;

/** 擬似端末の中で、指定した関数を 1 回呼び、受け取った値を `GOT[...]` の形で出力させる。 */
function runInTerminal(fn, input) {
  // 入力は、プロンプトが出てから送る。先に送ると、raw モードに入る前の端末がそのまま表示する。
  const program = `import(${JSON.stringify(MODULE_URL)}).then(async (m) => { const v = await m.${fn}('Q: '); console.log('GOT[' + v.split('').join('-') + ']'); }).catch((e) => console.log('ERR[' + e.message + ']'))`;
  // 制御文字をシェルの解釈に任せず、16 進の並びにして printf へ渡す。
  const bytes = [...Buffer.from(input, 'utf8')].map((byte) => `\\x${byte.toString(16).padStart(2, '0')}`).join('');
  const shell = `(sleep 1; printf '${bytes}') | script -qec ${JSON.stringify(`${process.execPath} -e ${JSON.stringify(program)}`)} /dev/null`;
  return spawnSync('/bin/bash', ['-c', shell], { encoding: 'utf8', timeout: 20_000 }).stdout;
}

test('askSecret: 入力を画面に表示せずに受け取る', { skip: !HAS_SCRIPT_COMMAND }, () => {
  const output = runInTerminal('askSecret', '123456\r');
  assert.match(output, /GOT\[1-2-3-4-5-6\]/);
  assert.doesNotMatch(output, /123456/);
});

test('askSecret: Backspace で 1 文字消せる', { skip: !HAS_SCRIPT_COMMAND }, () => {
  assert.match(runInTerminal('askSecret', '129\u007f3\r'), /GOT\[1-2-3\]/);
});

test('askSecret: Ctrl-C で中断する', { skip: !HAS_SCRIPT_COMMAND }, () => {
  assert.match(runInTerminal('askSecret', '12\u0003'), /ERR\[入力を中断した\]/);
});

test('ask: 入力した 1 行を受け取る', { skip: !HAS_SCRIPT_COMMAND }, () => {
  assert.match(runInTerminal('ask', 'yes\r'), /GOT\[y-e-s\]/);
});
