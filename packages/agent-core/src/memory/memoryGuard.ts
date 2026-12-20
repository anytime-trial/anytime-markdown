// memory/memoryGuard.ts — 記憶への書き込みの検査（秘密情報の拒否・索引の上限の警告）。

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

import { isProjectMemoryFile, isTaskLogFile } from './memoryPaths';
import { findSecrets, type SecretFinding } from './secretScan';

/** Claude Code が MEMORY.md を読み込む上限。行数とバイト数の、先に達したほうで切られる。 */
export const INDEX_MAX_LINES = 200;
/** 公式文書の「25KB」を 25,000 バイトと読む（25 × 1024 より先に警告が出る側へ倒す）。 */
export const INDEX_MAX_BYTES = 25_000;
const WARN_RATIO = 0.8;

type JsonRecord = Record<string, unknown>;

export const asRecord = (value: unknown): JsonRecord =>
  typeof value === 'object' && value !== null ? (value as JsonRecord) : {};
export const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

/** 編集ツールの入力から、これから書かれる文字列だけを集める（消す側の old_string は見ない）。 */
function writtenText(input: JsonRecord): string {
  const edits = Array.isArray(input.edits) ? input.edits : [];
  const parts = [input.content, input.new_string, ...edits.map((edit) => asRecord(edit).new_string)];
  if (input.set !== undefined) parts.push(JSON.stringify(input.set));
  return parts.map(asString).filter(Boolean).join('\n');
}

export function describeFindings(findings: readonly SecretFinding[]): string {
  return findings.map((f) => `- ${f.line} 行目: ${f.label}`).join('\n');
}

/** 記憶かタスクの記録へ秘密情報を書こうとしていれば、拒否の理由を返す。問題なければ null。 */
export function evaluateMemoryWrite(toolInput: unknown, cwd: string, home?: string): string | null {
  const input = asRecord(toolInput);
  const rawPath = asString(input.file_path) || asString(input.path);
  if (!rawPath) return null;
  const filePath = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
  if (!isProjectMemoryFile(filePath, home) && !isTaskLogFile(filePath)) return null;
  const findings = findSecrets(writtenText(input));
  if (findings.length === 0) return null;
  return [
    `[memory] ${filePath} へ書く内容に、秘密情報の形をした文字列があります（行番号は書き込む文字列の中の位置）。`,
    describeFindings(findings),
    '値は書かず、置き場所や変数名だけを残してください（例: `API_KEY=<.env を参照>`）。',
  ].join('\n');
}

/** 索引（MEMORY.md）が上限の 80% に達していれば警告文を返す。 */
export function evaluateIndexLimit(memoryDir: string): string | null {
  const indexPath = join(memoryDir, 'MEMORY.md');
  if (!existsSync(indexPath)) return null;
  const text = readFileSync(indexPath, 'utf8');
  const lines = text.replace(/\n$/, '').split('\n').length;
  const bytes = Buffer.byteLength(text, 'utf8');
  if (lines < INDEX_MAX_LINES * WARN_RATIO && bytes < INDEX_MAX_BYTES * WARN_RATIO) return null;
  return (
    `[memory] ${indexPath} は ${lines} 行・${bytes} バイトです（上限 ${INDEX_MAX_LINES} 行 / ${INDEX_MAX_BYTES} バイト）。` +
    '上限を超えた分は読み込まれません。棚卸しが必要なことをユーザーへ 1 行で伝えてください。' +
    '記憶の削除と移動はユーザーが決めます。'
  );
}
