// DB 読み取り / 取得専用の公開面 (typescript 非汚染)。
//
// なぜ別 barrel か:
// root の `index.ts` は ingest/pipeline (runCodeIncremental / extractDecisionComments) を
// re-export しており、`sideEffects` 設定によらず webpack がこれらを tree-shake できず
// `typescript` (9MB) を巻き込む。mcp-trail のような thin client はここ (`/query`) から
// import することで ts 非依存の `retrieve/` `db/` `logger` だけを取り込む。
//
// 含めてよいのは ts を transitively 引かないモジュール (`retrieve/*` `db/*` `logger`) のみ。
// pipeline / ingest 由来のシンボルは絶対に re-export しないこと。

// DB / logger
export { openCaravanBookDb } from '../db/connection';
export { attachTrailDbReadOnly } from '../db/attach';
export type { CaravanBookDb, OpenCaravanBookDbOptions } from '../db/connection';
export { noopLogger } from '../logger';
export type { CaravanLogger } from '../logger';

// 検索
export { searchCaravanBook, vectorTopK, fetchGraphContext } from '../retrieve/searchCaravanBook';
export type { SearchInput, SearchResult, SearchEntity, SearchEdge, SearchEpisode } from '../retrieve/searchCaravanBook';
export { hybridSearchCaravanBook, ABSTAIN_COSINE_THRESHOLD } from '../rag/hybridSearchCaravanBook';
export type { HybridSearchInput, HybridSearchResult } from '../rag/hybridSearchCaravanBook';
export { isLowInformationEntity } from '../canonical/entityQuality';
export { shapeSearchResponse, aggregateEdges, fetchEntityAliases } from '../retrieve/shapeSearchResponse';
export type { SearchDetail, ShapedSearchResult, ShapedEntity, AggregatedEdge } from '../retrieve/shapeSearchResponse';

// コミュニティ要約（T-22）
export {
  listCaravanCommunities,
  reassociateCaravanCommunitySummaries,
  upsertCaravanCommunitySummaries,
  fetchCommunityNames,
} from '../retrieve/communitySummaries';
export type {
  CaravanCommunity,
  CommunitySampleMember,
  CommunitySummaryUpsert,
  UpsertCommunitySummariesResult,
  ListCommunitiesOptions,
} from '../retrieve/communitySummaries';

// 計画コンテキスト（U2b）
export { getPlanContext, packPlanContext, collectPlanContext, estimateTokens } from '../retrieve/getPlanContext';
export type { GetPlanContextInput, PlanContextResult, PlanContextSections } from '../retrieve/getPlanContext';
export type { IncompleteReason, PipelineStateRow, IngestAsOf } from '../retrieve/incomplete';
export { ingestErrorsFromRows, oldestIngest, truncationReasons } from '../retrieve/incomplete';
export type { Page } from '../retrieve/page';
export type { SourceKind, SourceRef, CappedSources } from '../retrieve/sourceRef';
export type { Trust } from '../retrieve/trust';

// バグ履歴
export { getBugCausality, getBugCausalityPage } from '../retrieve/getBugCausality';
export type { GetBugCausalityInput, GetBugCausalityResult, BugCausalityCard } from '../retrieve/getBugCausality';
export { listRecurringBugs, DEFAULT_RECURRING_BUGS_LIMIT } from '../retrieve/listRecurringBugs';
export type { RecurringBugGroup, BugFixSummary } from '../retrieve/listRecurringBugs';
export { getBugHistory, getBugHistoryPage } from '../retrieve/getBugHistory';
export type { BugHistoryEntry, CausedByRef } from '../retrieve/getBugHistory';

// レビュー
export { listUnaddressedReviewFindings, listUnaddressedReviewFindingsPage } from '../retrieve/listUnaddressedReviewFindings';
export type { UnaddressedReviewFinding } from '../retrieve/listUnaddressedReviewFindings';
export { getReviewHistory, getReviewHistoryPage } from '../retrieve/getReviewHistory';
export { packagePathCondition } from '../retrieve/packagePathSql';
export type { ReviewHistoryEntry, ReviewFindingSummary } from '../retrieve/getReviewHistory';
export { linkReviewToCommit } from '../retrieve/linkReviewToCommit';
export type { LinkReviewToCommitResult } from '../retrieve/linkReviewToCommit';
export { runReviewAgent } from '../retrieve/runReviewAgent';
export type { RunReviewAgentResult } from '../retrieve/runReviewAgent';
export { getReviewRunStatus } from '../retrieve/getReviewRunStatus';
export type { ReviewRunStatus } from '../retrieve/getReviewRunStatus';
export { listReviewRuns } from '../retrieve/listReviewRuns';
export { listReviewTargetHints, listReviewTargetHintsPage } from '../retrieve/listReviewTargetHints';
export type { ReviewTargetHint } from '../retrieve/listReviewTargetHints';

// ドリフト
export { detectDrift } from '../retrieve/detectDrift';
export type { DriftEventSummary, DetectDriftInput } from '../retrieve/detectDrift';
export { explainDrift } from '../retrieve/explainDrift';
export type { ExplainDriftResult, DriftSourceEvidence } from '../retrieve/explainDrift';
export { resolveDrift } from '../retrieve/resolveDrift';
export { DRIFT_RESOLUTION_KINDS, parseDriftResolutionKind } from '../retrieve/resolveDrift';
export type { ResolveDriftResult, DriftResolutionKind } from '../retrieve/resolveDrift';
