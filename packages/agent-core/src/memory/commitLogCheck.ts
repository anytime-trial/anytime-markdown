// memory/commitLogCheck.ts — コミットしたのにタスクの記録（log.md）を更新していないことを見つける。
//
// 同じリポジトリで複数のセッションが動くため、reflog だけでは誰のコミットか分からない。
// 会話ログにある Bash の実行時刻と突き合わせ、このセッションのコミットだけを数える。

import {
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { type FlushContext, readTail, removeExpired } from './compactionFlush';
import { asRecord, asString } from './memoryGuard';

const REFLOG_TAIL_BYTES = 1024 * 1024;
const GIT_WORD = /\bgit\b/;
const COMMIT_COMMAND = /\b(?:commit|merge|cherry-pick|revert|am)\b/;
const REFLOG_HEADER = /^[a-f0-9]+ ([a-f0-9]+) [^<>]* <[^<>]*> (\d+) [+-]\d{4}\t/;
const COMMIT_MESSAGE = /^(?:commit|cherry-pick|revert|am)(?: \([^)]*\))?:/;
const MERGE_MESSAGE = /^merge .*: Merge made by/;

interface CommitLogState {
  readonly offset: number;
  readonly since: number;
  readonly warned: boolean;
}

interface ExecutionWindow {
  readonly start: number;
  readonly end: number;
}

interface TranscriptItem {
  readonly type: 'assistant' | 'user';
  readonly timestamp: number;
  readonly item: Record<string, unknown>;
}

interface CheckRequest {
  readonly flush: FlushContext;
  readonly transcriptPath: string;
  readonly recordsDir: string;
  readonly gitCommonDir: () => string;
}

function parseRecord(line: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(line));
  } catch {
    return {};
  }
}

function readState(path: string): CommitLogState | null {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return null;
  const { offset, since, warned } = parseRecord(readFileSync(path, 'utf8'));
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return null;
  if (typeof since !== 'number' || !Number.isFinite(since) || since < 0) return null;
  if (typeof warned !== 'boolean') return null;
  return { offset, since, warned };
}

function writeState(path: string, state: CommitLogState, now: number): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  removeExpired(dir, now);
  const temp = `${path}.tmp.${process.pid}.${process.hrtime.bigint()}`;
  try {
    writeFileSync(temp, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function hasTaskLog(recordsDir: string, sessionId: string, since: number): boolean {
  // 「（時刻は UTC）」などの注記が続くことがある。前方が同じだけの別の ID とは区別する。
  const marker = new RegExp(`セッション ID: ${sessionId}(?![\\w-])`);
  for (const task of readdirSync(recordsDir, { withFileTypes: true })) {
    if (!task.isDirectory()) continue;
    const path = join(recordsDir, task.name, 'log.md');
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.mtimeMs <= since) continue;
    if (marker.test(readFileSync(path, 'utf8'))) return true;
  }
  return false;
}

function readTranscript(path: string, offset: number): { readonly text: string; readonly offset: number } {
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    const start = size < offset ? 0 : offset;
    const buffer = Buffer.alloc(size - start);
    const bytes = readSync(fd, buffer, 0, buffer.length, start);
    // 途中の JSON と UTF-8 文字を次回に回せるように、バイト列で改行を探す。
    const complete = buffer.subarray(0, bytes).lastIndexOf(0x0a) + 1;
    return { text: buffer.toString('utf8', 0, complete), offset: start + complete };
  } finally {
    closeSync(fd);
  }
}

function* transcriptItems(text: string): Generator<TranscriptItem> {
  for (const line of text.split('\n')) {
    if (!line) continue;
    const { type, timestamp, message, isSidechain } = parseRecord(line);
    if (isSidechain === true || (type !== 'assistant' && type !== 'user')) continue;
    const time = Date.parse(asString(timestamp));
    const content = asRecord(message).content;
    if (!Number.isFinite(time) || !Array.isArray(content)) continue;
    for (const value of content) {
      yield { type, timestamp: time, item: asRecord(value) };
    }
  }
}

function isCommitCommand(item: Record<string, unknown>): boolean {
  if (item.type !== 'tool_use' || item.name !== 'Bash') return false;
  const command = asString(asRecord(item.input).command);
  return GIT_WORD.test(command) && COMMIT_COMMAND.test(command);
}

function executionWindows(text: string, now: number): ExecutionWindow[] {
  const starts = new Map<string, number>();
  const windows: ExecutionWindow[] = [];
  for (const { type, timestamp, item } of transcriptItems(text)) {
    if (type === 'assistant') {
      if (isCommitCommand(item)) starts.set(asString(item.id), timestamp);
      continue;
    }
    if (item.type !== 'tool_result') continue;
    const id = asString(item.tool_use_id);
    const start = starts.get(id);
    if (start === undefined || timestamp < start) continue;
    windows.push({ start, end: timestamp });
    starts.delete(id);
  }
  for (const start of starts.values()) {
    if (start <= now) windows.push({ start, end: now });
  }
  return windows.map(({ start, end }) => ({ start: Math.floor(start / 1000), end: Math.ceil(end / 1000) }));
}

function reflogPaths(commonDir: string): string[] {
  const paths = [join(commonDir, 'logs', 'HEAD')];
  const worktrees = join(commonDir, 'worktrees');
  if (!statSync(worktrees, { throwIfNoEntry: false })?.isDirectory()) return paths;
  for (const worktree of readdirSync(worktrees, { withFileTypes: true })) {
    if (worktree.isDirectory()) paths.push(join(worktrees, worktree.name, 'logs', 'HEAD'));
  }
  return paths;
}

function reflogLines(path: string): string[] {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return [];
  const lines = readTail(path, REFLOG_TAIL_BYTES + 1).split('\n');
  // 境界の直前の 1 バイトが改行なら、最初の完全な行が残る。
  if (stat.size > REFLOG_TAIL_BYTES) lines.shift();
  return lines;
}

function reflogCommit(line: string): { readonly hash: string; readonly time: number } | null {
  const header = REFLOG_HEADER.exec(line);
  if (header === null) return null;
  const message = line.slice(header[0].length);
  if (!COMMIT_MESSAGE.test(message) && !MERGE_MESSAGE.test(message)) return null;
  return { hash: header[1], time: Number(header[2]) };
}

function findCommits(commonDir: string, windows: readonly ExecutionWindow[]): { count: number; last: string } {
  const hashes = new Set<string>();
  let latest = -Infinity;
  let last = '';
  for (const path of reflogPaths(commonDir)) {
    for (const line of reflogLines(path)) {
      const commit = reflogCommit(line);
      if (commit === null) continue;
      const { hash, time } = commit;
      if (!windows.some(({ start, end }) => start <= time && time <= end)) continue;
      hashes.add(hash);
      if (time >= latest) {
        latest = time;
        last = hash;
      }
    }
  }
  return { count: hashes.size, last };
}

export function checkCommitLog({
  flush,
  transcriptPath,
  recordsDir,
  gitCommonDir,
}: CheckRequest): { readonly systemMessage: string } | null {
  const now = Date.now();
  const transcript = statSync(transcriptPath, { throwIfNoEntry: false });
  if (!transcript?.isFile() || !statSync(recordsDir, { throwIfNoEntry: false })?.isDirectory()) return null;

  const path = join(flush.agentHome, 'commit-log', `${flush.sessionId}.json`);
  const state = readState(path);
  if (hasTaskLog(recordsDir, flush.sessionId, state?.since ?? -Infinity)) {
    writeState(path, { offset: transcript.size, since: now, warned: false }, now);
    return null;
  }
  if (state === null || state.warned) return null;

  const { text, offset } = readTranscript(transcriptPath, state.offset);
  const windows = executionWindows(text, now);
  const commonDir = windows.length > 0 ? gitCommonDir() : '';
  const commits = commonDir ? findCommits(commonDir, windows) : { count: 0, last: '' };
  writeState(path, { offset, since: state.since, warned: commits.count > 0 }, now);
  if (commits.count === 0) return null;
  return {
    systemMessage: `[memory] タスクの記録を更新していない間に Git コミットが ${commits.count} 件ありました` +
      `（最後: ${commits.last.slice(0, 7)}）。記録先: ${recordsDir}/<タスク ID>/log.md\n` +
      '決めたことがあれば、タスクの log.md に記録するよう Claude に指示してください。',
  };
}
