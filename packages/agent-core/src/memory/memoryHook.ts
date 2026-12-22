// memory/memoryHook.ts — Claude Code のフックから呼ばれる入口。
// 失敗してもツールの実行や応答を止めない（呼び出し側が例外を stderr へ出して正常終了する）。

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { resolveGitExecutable } from '@anytime-markdown/process-core';

import { checkCommitLog } from './commitLogCheck';
import {
  claimFlush,
  type FlushContext,
  flushPrompt,
  isSafeSessionId,
  postCompactGuide,
  readContextTokens,
  resetFlush,
  writePrecompactDump,
} from './compactionFlush';
import { asRecord, asString, evaluateIndexLimit, evaluateMemoryWrite } from './memoryGuard';
import { findAgentHome, findTaskRecordsDir } from './memoryPaths';

const GIT_TIMEOUT_MS = 2000;

export interface MemoryHookRequest {
  readonly mode: string;
  /** 応答終了時に記録を促す文脈量（トークン）。0 以下なら促さない。 */
  readonly flushThreshold: number;
  readonly input: unknown;
  readonly warn: (message: string) => void;
  /** Claude Code の起動元（環境変数 `CLAUDE_CODE_ENTRYPOINT`）。`claude -p` では `sdk-cli`。 */
  readonly entrypoint: string | undefined;
}

interface HookInput {
  readonly raw: Record<string, unknown>;
  readonly cwd: string;
  readonly transcriptPath: string;
  readonly flush: FlushContext | null;
}

function readInput(value: unknown): HookInput {
  const raw = asRecord(value);
  const cwd = asString(raw.cwd) || process.cwd();
  const sessionId = asString(raw.session_id);
  const agentHome = isSafeSessionId(sessionId) ? findAgentHome(cwd) : null;
  const transcriptPath = asString(raw.transcript_path);
  return {
    raw,
    cwd,
    transcriptPath: transcriptPath && existsSync(transcriptPath) ? transcriptPath : '',
    flush: agentHome === null ? null : { agentHome, sessionId },
  };
}

function onPreToolUse({ raw, cwd }: HookInput): object | null {
  const reason = evaluateMemoryWrite(raw.tool_input, cwd);
  if (reason === null) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}

/**
 * 非対話の実行では最後の応答が呼び出し元への報告になる。ここで促すと、その報告が
 * 「記録なし」のような促しへの返答に置き換わる。
 */
const isHeadless = (entrypoint: string | undefined): boolean => entrypoint?.startsWith('sdk-') === true;

function locateRecordsDir(cwd: string, warn: (message: string) => void): string | null {
  return findTaskRecordsDir(cwd, (file, err) => warn(`read ${file} failed: ${String(err)}`));
}

function onStop(
  { raw, cwd, transcriptPath, flush }: HookInput,
  threshold: number,
  warn: (message: string) => void,
): object | null {
  // stop_hook_active は、フックに促されて続けた応答の終わり。ここで再び促すと終わらなくなる。
  if (raw.stop_hook_active === true || threshold <= 0 || !transcriptPath || flush === null) return null;
  const recordsDir = locateRecordsDir(cwd, warn);
  if (recordsDir === null) return null;
  const tokens = readContextTokens(transcriptPath);
  if (tokens < threshold || !claimFlush(flush)) return null;
  return { decision: 'block', reason: flushPrompt(recordsDir, flush, tokens) };
}

function gitOutput(args: readonly string[], cwd: string, warn: (message: string) => void): string {
  try {
    return execFileSync(resolveGitExecutable(), [...args], {
      cwd,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    warn(`git ${args.join(' ')} failed in ${cwd}: ${String(err)}`);
    return '';
  }
}

function onCommitLogStop({ cwd, transcriptPath, flush }: HookInput, warn: (message: string) => void): object | null {
  if (flush === null || !transcriptPath) return null;
  try {
    const recordsDir = locateRecordsDir(cwd, warn);
    if (recordsDir === null) return null;
    return checkCommitLog({
      flush,
      transcriptPath,
      recordsDir,
      gitCommonDir: () => gitOutput(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd, warn),
    });
  } catch (err) {
    warn(`[memory] commit log check failed: ${String(err)}`);
    return null;
  }
}

function onPreCompact({ cwd, transcriptPath, flush }: HookInput, warn: (message: string) => void): null {
  if (!transcriptPath || flush === null) return null;
  writePrecompactDump(flush, transcriptPath, {
    branch: gitOutput(['branch', '--show-current'], cwd, warn),
    lastCommit: gitOutput(['rev-parse', 'HEAD'], cwd, warn),
  });
  return null;
}

/**
 * このセッションが使う長期記憶のフォルダ。会話ログは作業フォルダごとに分かれるが、長期記憶は
 * 本体リポジトリのプロジェクトに集まるため、worktree とサブフォルダでは本体側を見る。
 */
function findMemoryDir(transcriptPath: string, cwd: string, warn: (message: string) => void): string | null {
  const projectDir = dirname(transcriptPath);
  const own = join(projectDir, 'memory');
  if (existsSync(own)) return own;
  const commonDir = gitOutput(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd, warn);
  if (!commonDir) return null;
  const project = dirname(commonDir).replaceAll(/[^A-Za-z0-9]/g, '-');
  return join(dirname(projectDir), project, 'memory');
}

function onSessionStart(
  { raw, cwd, transcriptPath, flush }: HookInput,
  warn: (message: string) => void,
): object | null {
  const parts: string[] = [];
  if (raw.source === 'compact' && flush !== null) {
    resetFlush(flush);
    const recordsDir = locateRecordsDir(cwd, warn);
    if (recordsDir !== null) parts.push(postCompactGuide(recordsDir, flush));
  }
  // 新しいセッションでは会話ログがまだ無いことがあるため、存在を確かめずにパスだけ使う。
  const rawTranscript = transcriptPath || asString(raw.transcript_path);
  const memoryDir = rawTranscript ? findMemoryDir(rawTranscript, cwd, warn) : null;
  const indexWarning = memoryDir === null ? null : evaluateIndexLimit(memoryDir);
  if (indexWarning !== null) parts.push(indexWarning);
  if (parts.length === 0) return null;
  return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') } };
}

/** フックの標準出力へ書く JSON を返す。何も伝えないときは null。 */
export function runMemoryHook({
  mode,
  flushThreshold,
  input,
  warn,
  entrypoint,
}: MemoryHookRequest): object | null {
  if (mode === 'stop' && isHeadless(entrypoint)) return null;
  const parsed = readInput(input);
  switch (mode) {
    case 'pre-tool':
      return onPreToolUse(parsed);
    case 'stop':
      return onStop(parsed, flushThreshold, warn) ?? onCommitLogStop(parsed, warn);
    case 'pre-compact':
      return onPreCompact(parsed, warn);
    case 'session-start':
      return onSessionStart(parsed, warn);
    default:
      warn(`unknown mode: ${mode}`);
      return null;
  }
}
