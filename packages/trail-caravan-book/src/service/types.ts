/**
 * CaravanBookService の型定義。
 *
 * 共通 Runner 型 (RunReason / RunnerStatus / RunnerStartOptions / RunnerLogSink)
 * は `../runner/types` に集約されている。trail-caravan-book 固有の options 型のみ
 * このファイルで定義し、共通部分は alias として re-export する。
 */

import type {
  RunReason as BaseRunReason,
  RunnerLogSink as BaseRunnerLogSink,
  RunnerStartOptions as BaseRunnerStartOptions,
  RunnerStatus as BaseRunnerStatus,
} from '../runner/types';
import type { WorkspaceScopeMode } from '../ingest/workspaceScope';

// 後方互換: 既存 import パスを維持するため alias で re-export する
export type RunReason = BaseRunReason;
export type CaravanBookLogSink = BaseRunnerLogSink;
export type CaravanBookServiceStatus = BaseRunnerStatus;
export type CaravanBookServiceStartOptions = BaseRunnerStartOptions;

/**
 * 1 回分のパイプライン実行に渡されるコンテキスト。
 * デフォルトの pipelineRunner は trail-caravan-book の全パイプラインを順次実行する。
 * テストでは pipelineRunner オプションを差し替えて副作用を排除する。
 */
export interface PipelineRunnerContext {
  logger: PipelineLogger;
  trailDbPath: string;
  dbPath?: string;
  nativeBinding?: string;
  gitRoot?: string;
  /**
   * 記憶へ昇格させる対象ワークスペース (lep.json `memory.workspaceScope`)。
   * 'own' = gitRoot のリポジトリのみ / 'all' = activity.db の全ワークスペース。
   * 省略時は 'own' (CaravanDbSession 側の既定)。
   */
  workspaceScopeMode?: WorkspaceScopeMode;
  /**
   * 設計書リポジトリのルート (lep.json `sources.docs.root`)。review / spec の取込元。
   * 空・未指定なら `<gitRoot>/docs` へ落とす。特定ワークスペースの絶対パスを内蔵既定に
   * しない (設定漏れが「他リポジトリを読んで 0 件成功」に化けるため)。
   */
  docsRoot?: string;
  /**
   * caravan-book.db の世代バックアップ設定。
   * - backupGenerations: 保持世代数 (0 以下で無効、既定 1)
   * - backupIntervalDays: 作成間隔 日 (0 で毎回、既定 1)
   * 既存 anytimeDatabase.backup.* 設定を再利用する想定。
   */
  backupGenerations?: number;
  backupIntervalDays?: number;
}

export interface PipelineLogger {
  info(msg: string): void;
  error(msg: string, err?: unknown): void;
}

export interface CaravanBookServiceOptions {
  /** Pipeline ログの書き込み先 (拡張: OutputChannel, daemon: Logger ラッパ) */
  logSink: CaravanBookLogSink;
  /** activity.db 絶対パス */
  trailDbPath: string;
  /** caravan-book.db 絶対パス (省略時はデフォルト: <workspaceRoot>/.anytime/db/caravan-book.db) */
  dbPath?: string;
  /** better-sqlite3 native binding 絶対パス (拡張に必要) */
  nativeBinding?: string;
  /** Git working tree ルート (省略時は process.cwd()) */
  gitRoot?: string;
  /**
   * 状態ファイル絶対パス (省略時はデフォルト:
   * $TRAIL_HOME/trail-caravan-book-runner.json or <gitRoot>/.anytime/trail/trail-caravan-book-runner.json)
   */
  statePath?: string;
  /**
   * テスト用のシーム。実 pipeline を差し替えるための注入ポイント。
   * 省略時は trail-caravan-book 本体の全パイプラインを順次実行する
   * defaultCaravanBookPipelineRunner が使われる。
   */
  pipelineRunner?: (ctx: PipelineRunnerContext) => Promise<void>;
  /**
   * 記憶へ昇格させる対象ワークスペース (lep.json `memory.workspaceScope`)。
   * 'own' = gitRoot のリポジトリのみ / 'all' = activity.db の全ワークスペース。
   * 省略時は 'own'。
   */
  workspaceScopeMode?: WorkspaceScopeMode;
  /**
   * 設計書リポジトリのルート (lep.json `sources.docs.root`)。review / spec の取込元。
   * 空・未指定なら `<gitRoot>/docs` へ落とす。特定ワークスペースの絶対パスを内蔵既定に
   * しない (設定漏れが「他リポジトリを読んで 0 件成功」に化けるため)。
   */
  docsRoot?: string;
  /**
   * caravan-book.db の世代バックアップ設定。anytimeDatabase.backup.* と
   * 同じ値を渡す想定。省略時は generations=1, intervalDays=1 (database-core
   * 既定値)。
   */
  backupGenerations?: number;
  backupIntervalDays?: number;
}
