export type { SearchInput, SearchResult, SearchEntity, SearchEdge, SearchEpisode } from './retrieve/searchCaravanBook';
export { openCaravanBookDb } from './db/connection';
// テストが実 migration でスキーマを組めるようにする（手書き DDL だと
// migration 側の変更に追随せず、乖離を検知できないまま緑になる）。
export { runMigrations } from './db/migrations/runner';
export type { CaravanBookDb, OpenCaravanBookDbOptions } from './db/connection';
export { getCaravanBookDbPath, getTrailHome } from './db/paths';
export { attachTrailDbReadOnly, attachTrailDbFromHandle } from './db/attach';
export { backupCaravanBookDbFile } from './db/backup';
export type { BackupCaravanBookDbOptions } from './db/backup';
export { BetterSqlite3CaravanDb } from './db/connection/BetterSqlite3CaravanDb';
export type { BetterSqlite3CaravanDbOptions } from './db/connection/BetterSqlite3CaravanDb';
export type {
  CaravanDbConnection,
  CaravanDbStatement,
  ExecResultColumn,
  RowObject,
  RunResult,
  SqlValue as CaravanDbSqlValue,
} from './db/connection/types';
export type { CaravanLogger } from './logger';
export { noopLogger } from './logger';
export {
  allWorkspacesScope,
  ownWorkspaceScope,
  resolveWorkspaceScope,
  workspaceScopeSql,
} from './ingest/workspaceScope';
export type {
  MemoryWorkspaceScope,
  SqlPredicate as WorkspaceScopeSqlPredicate,
  WorkspaceScopeMode,
} from './ingest/workspaceScope';
export {
  countForeignWorkspaceMemory,
  unsafePurgeForeignWorkspaceMemory,
} from './maintenance/purgeForeignWorkspaceMemory';
export type {
  ForeignWorkspaceMemoryCounts,
  ForeignWorkspaceMemoryInput,
} from './maintenance/purgeForeignWorkspaceMemory';
export {
  countForeignKeyViolations,
  countRepairableDanglingReferences,
  unsafeRepairDanglingReferences,
} from './maintenance/repairDanglingReferences';
export type { DanglingReferenceCounts } from './maintenance/repairDanglingReferences';
export {
  countLlmGeneratedMemory,
  countUndeterminedEntities,
  unsafePurgeLlmGeneratedMemory,
} from './maintenance/purgeLlmGeneratedMemory';
export type { LlmGeneratedMemoryCounts } from './maintenance/purgeLlmGeneratedMemory';
export { applyRecoveredCategories, findRecoverableCategories } from './maintenance/recoverInferredCategories';
export { rebuildContentlessFtsIndexes } from './maintenance/rebuildContentlessFts';
export type { RebuildContentlessFtsResult } from './maintenance/rebuildContentlessFts';
export { runPipelineWatchdog } from './pipeline/pipelineWatchdog';
export type { PipelineWatchdogResult } from './pipeline/pipelineWatchdog';
export type { CodeIncrementalResult } from './pipeline/runCodeIncremental';
export { runBugHistoryIncremental } from './pipeline/runBugHistoryIncremental';
export type { BugHistoryIncrementalResult } from './pipeline/runBugHistoryIncremental';
export { ingestAstFacts } from './ingest/code/astFunctionLevel';
export type { AstFactInput, AstFactStats } from './ingest/code/astFunctionLevel';
export type { IngestDecisionCommentsInput, ExtractCommentsStats, DecisionCommentItem } from './ingest/code/extractComments';
export { extractCommitRationale } from './ingest/code/extractCommitRationale';
export type { ExtractRationaleInput, ExtractRationaleStats } from './ingest/code/extractCommitRationale';
export { runReviewIncremental } from './pipeline/runReviewIncremental';
export type { ReviewIncrementalResult } from './pipeline/runReviewIncremental';
export { runJudgmentLogIncremental, JUDGMENT_LOG_SCOPE } from './pipeline/runJudgmentLogIncremental';
export type { JudgmentLogIncrementalResult } from './pipeline/runJudgmentLogIncremental';
export { JUDGMENT_LOG_FAILED_SCOPE } from './pipeline/judgmentLog/clearJudgmentLogDerivedRows';
export { listJudgmentLogEmergencyReasons, matchEmergencyReason } from './retrieve/judgmentLogEmergencyReasons';
export type { JudgmentLogEmergencyReason } from './retrieve/judgmentLogEmergencyReasons';
export { ingestPrReview, buildPrReviewSourceRef, parsePrReviewSourceRef } from './ingest/pr-review/ingestPrReview';
export type {
  PrReviewIngestInput,
  PrReviewIngestResult,
  PrReviewFindingInput,
  ParsedPrReviewSourceRef,
} from './ingest/pr-review/ingestPrReview';

export { runReviewBackfill } from './pipeline/runReviewBackfill';
export type { ReviewBackfillResult } from './pipeline/runReviewBackfill';

export { listRecurringBugs } from './retrieve/listRecurringBugs';
export type { RecurringBugGroup, BugFixSummary } from './retrieve/listRecurringBugs';
export { getBugHistory } from './retrieve/getBugHistory';
export type { BugHistoryEntry, CausedByRef } from './retrieve/getBugHistory';

export { listUnaddressedReviewFindings } from './retrieve/listUnaddressedReviewFindings';
export type { UnaddressedReviewFinding } from './retrieve/listUnaddressedReviewFindings';
export { getReviewHistory } from './retrieve/getReviewHistory';
export { packagePathCondition } from './retrieve/packagePathSql';
export type { ReviewHistoryEntry, ReviewFindingSummary } from './retrieve/getReviewHistory';

export { listReviewTargetHints } from './retrieve/listReviewTargetHints';
export type { ReviewTargetHint } from './retrieve/listReviewTargetHints';

export { detectDrift } from './retrieve/detectDrift';
export type { DriftEventSummary, DetectDriftInput } from './retrieve/detectDrift';
export { explainDrift } from './retrieve/explainDrift';
export type { ExplainDriftResult, DriftSourceEvidence } from './retrieve/explainDrift';

export { runDriftDetection } from './pipeline/runDriftDetection';
export type { DriftDetectionResult } from './pipeline/runDriftDetection';

export { runCodeReconciliation } from './pipeline/runCodeReconciliation';
export type { CodeReconciliationResult } from './pipeline/runCodeReconciliation';

export { PipelineStatusWriter } from './status/PipelineStatusWriter';
export type {
  PipelineStatusFile,
  PipelineStatusEntry,
  PipelineState,
} from './status/PipelineStatusWriter';
export { PIPELINE_SCOPES } from './service/pipelineScopes';
export type { PipelineScope } from './service/pipelineScopes';

export { runRagFtsRebuild } from './pipeline/runRagFtsRebuild';
export type {
  RunRagFtsRebuildInput,
  RunRagFtsRebuildResult,
  RunRagFtsRebuildTrigger,
} from './pipeline/runRagFtsRebuild';
export {
  upsertEntityFts,
  deleteEntityFts,
  upsertEpisodeFts,
  deleteEpisodeFts,
  upsertDriftFts,
  deleteDriftFts,
  aliasesJsonToText,
  buildEntityAliasesText,
} from './rag/ftsSync';

export { tokenizeForFts5 } from './rag/tokenizeForFts5';
export { splitIdentifierSubtokens } from './rag/identifierTokens';
export { isLowInformationEntity } from './canonical/entityQuality';
export { hybridSearchCaravanBook } from './rag/hybridSearchCaravanBook';
export type {
  HybridSearchInput,
  HybridSearchOptions,
  HybridSearchResult,
} from './rag/hybridSearchCaravanBook';

export type { CaravanBookService } from './service/CaravanBookService';
export type {
  CaravanDbSession,
  ScopeResult,
  CaravanBookScopeRunner,
  CaravanDbSessionDeps,
} from './service/CaravanDbSession';
export { defaultState, readState, writeState, STATE_SCHEMA_VERSION } from './service/state';
export type { ReadStateOptions } from './service/state';
export type {
  CaravanBookLogSink,
  CaravanBookServiceOptions,
  CaravanBookServiceStartOptions,
  CaravanBookServiceStatus,
  PipelineLogger,
  PipelineRunnerContext,
  RunReason,
} from './service/types';

// 共通 Runner 抽象 (AnalyzeAllRunner などの subclass 実装用)
export { BaseRunner } from './runner/BaseRunner';
export type {
  BaseRunnerOptions,
  RunnerLogSink,
  RunnerStartOptions,
  RunnerStatus,
} from './runner/types';

// Layered Event Pipeline (LEP) — 型・EventBus・Orchestrator・BaseAnalyzer
export {
  EventBus,
  LepOrchestrator,
  BaseAnalyzer,
  LEP_STAGES,
  stageIncludesMemory,
  topoSortByDependsOn,
} from './lep';
export type {
  PipelineRunLedgerFactory,
  AnalyzerEvent,
  Analyzer,
  AnalyzerContext,
  EventBusPublisher,
  LepRunOnceOptions,
  LepRunOnceResult,
  LepStage,
} from './lep';
export { reassociateCaravanCommunitySummaries } from './retrieve/communitySummaries';

// 判断ログ（log.md）の読み取り。mcp-trail evaluate_doctrine_gate が DB を経由せずに読む（spec 31.trail/24 FR-JL-7）
export { parseJudgmentLog } from './ingest/judgment-log/parseJudgmentLog';
export { deriveJudgmentLog } from './ingest/judgment-log/deriveJudgmentLog';
export type { DerivedJudgment, DerivedPoint, JudgmentLogDerivation } from './ingest/judgment-log/deriveJudgmentLog';
export type { ParsedJudgmentLog, JudgmentLogWarning } from './ingest/judgment-log/types';
export {
  JUDGMENT_LOG_DIR_ENV,
  TASK_ID_PATTERN,
  judgmentLogPathForTask,
  readDocsRootFromClaudeMd,
  resolveJudgmentLogTasksDir,
} from './ingest/judgment-log/resolveTasksDir';
export { resolveMainWorktreeRoot } from './ingest/judgment-log/mainWorktreeRoot';
