// `~/.claude/scripts/memory-hook.cjs` として配置される、Claude Code フックの実行ファイル。
// 使い方: node memory-hook.cjs <mode> [flushThreshold]（入力は標準入力の JSON）
//
// 標準出力はフックの応答 JSON 専用。ログは標準エラーへ出す。
// 失敗しても終了コード 0 で終え、Claude Code の作業を止めない。

// パッケージの入口から取り込むと node:sqlite まで読み込まれ、フックの起動が遅くなる。
import { readFileSync } from 'node:fs';

import { runMemoryHook } from '@anytime-markdown/agent-core/src/memory/memoryHook';

const STDIN_FD = 0;

const warn = (message: string): void => {
  process.stderr.write(`[${new Date().toISOString()}] [WARN] [memory] ${message}\n`);
};

try {
  const [mode = '', threshold = '0'] = process.argv.slice(2);
  const input: unknown = JSON.parse(readFileSync(STDIN_FD, 'utf8'));
  const output = runMemoryHook({
    mode,
    flushThreshold: Number(threshold) || 0,
    input,
    warn,
    entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT,
  });
  if (output !== null) process.stdout.write(JSON.stringify(output));
} catch (err) {
  warn(err instanceof Error ? (err.stack ?? err.message) : String(err));
}
