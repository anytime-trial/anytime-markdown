import type { AgentLastCommit, AgentSessionEdit, AgentSource } from '@anytime-markdown/agent-core';

/** Agent Mapping ビューに出す 1 セッションの情報 */
export interface AgentInfo {
  readonly sessionId: string;
  readonly source: AgentSource;
  readonly editing: boolean;
  readonly file: string;
  readonly timestamp: string;
  readonly branch: string;
  readonly sessionEdits: readonly AgentSessionEdit[];
  readonly plannedEdits: readonly string[];
  /** JSONL の ai-title エントリから取得したセッションタイトル */
  readonly sessionTitle?: string;
  /** Bash ツール実行時の cwd（worktree 内でのテスト実行検出に使用） */
  readonly workspacePath?: string;
  /** JSONL の最新 assistant.message.usage から算出したコンテキストトークン数 */
  readonly contextTokens?: number;
  /** そのセッションのコミット累計（agent-status DB 由来） */
  readonly committedCount?: number;
  /** 最新コミットのハッシュ・時刻（agent-status DB 由来） */
  readonly lastCommit?: AgentLastCommit;
  /** セッションを実行する claude CLI プロセスの PID（agent-status DB 由来） */
  readonly pid?: number;
  /** claude の親シェル（ターミナル）の PID（agent-status DB 由来） */
  readonly terminalPid?: number;
}

export interface TodayStats {
  readonly sessionCount: number;
  readonly totalTokens: number;
}
