// 対話端末からの 1 行の入力。公開の承認と、2FA のワンタイムコードの受け取りに使う。

import { createInterface } from 'node:readline/promises';

/** 画面に表示される 1 行の入力。 */
export async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(`[lib-publish] ${question}`);
  } finally {
    rl.close();
  }
}

/** 画面に表示されない 1 行の入力（ワンタイムコード用）。 */
export function askSecret(question) {
  process.stdout.write(`[lib-publish] ${question}`);
  const { stdin } = process;
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (settle, result) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stdout.write('\n');
      settle(result);
    };
    const onData = (chunk) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\r' || char === '\n') return finish(resolve, value);
        // Ctrl-C と Ctrl-D。raw モードでは端末がシグナルにしないので、自分で中断にする。
        if (char === '\u0003' || char === '\u0004') return finish(reject, new Error('入力を中断した'));
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}
