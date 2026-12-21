import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { handleListInstructionJudgments, ListInstructionJudgmentsInputSchema } from './tools/listInstructionJudgments';
import {
  handleRecordPlanSnapshot,
  handleVerifyPlanSnapshot,
  RecordPlanSnapshotInputSchema,
  VerifyPlanSnapshotInputSchema,
} from './tools/planSnapshot';

import { analyzeCurrentCodeWithProgress } from './client.js';
import { probeServerAlive } from './probe.js';
import { resolveServerUrl } from './serverUrl.js';
import type { RouteOpts } from './router.js';
import { httpOnlyUnavailableError, route } from './router.js';
import { applyToolAnnotations } from './toolAnnotations.js';
import { resolveDefaultRepoName } from './repoName.js';
import { DetectDriftInputSchema, handleDetectDrift } from './tools/detectDrift.js';
import {
  capDependencies,
  toDependencyPaths,
  capQueryResult,
  filterCochangePartners,
  filterCommunityNodes,
  projectCommunities,
  type RawCommunity,
  toSummaryRows,
} from './tools/discoveryShaping.js';
import {
  EvaluateReverseSpecInputSchema,
  handleEvaluateReverseSpec,
} from './tools/evaluateReverseSpec.js';
import { ExplainDriftInputSchema, handleExplainDrift } from './tools/explainDrift.js';
import { GetBugHistoryInputSchema, handleGetBugHistory } from './tools/getBugHistory.js';
import { GetReviewHistoryInputSchema, handleGetReviewHistory } from './tools/getReviewHistory.js';
import { type FileAnalysisEntry, type ImportantFilesFilter,selectImportantFiles } from './tools/importantFiles.js';
import { handleLinkReviewToCommit,LinkReviewToCommitInputSchema } from './tools/linkReviewToCommit.js';
import { handleListRecurringBugs,ListRecurringBugsInputSchema } from './tools/listRecurringBugs.js';
import { handleListReviewTargetHints,ListReviewTargetHintsInputSchema } from './tools/listReviewTargetHints.js';
import { handleListUnaddressedReviewFindings,ListUnaddressedReviewFindingsInputSchema } from './tools/listUnaddressedReviewFindings.js';
import { toCodeGraphNodeId } from './tools/nodeId.js';
import { handleResolveDrift,ResolveDriftInputSchema } from './tools/resolveDrift.js';
import { handleRecordDoctrineJudgment, RecordDoctrineJudgmentInputSchema } from './tools/recordDoctrineJudgment.js';
import { handleRecordHumanDecision, RecordHumanDecisionInputSchema } from './tools/recordHumanDecision.js';
import {
  handleResolveUnderspecifiedPoints,
  ResolveUnderspecifiedPointsInputSchema,
} from './tools/resolveUnderspecifiedPoints.js';
import {
  handleListOpenInstructions,
  handleRecordInstruction,
  ListOpenInstructionsInputSchema,
  RecordInstructionInputSchema,
} from './tools/recordInstruction.js';
import { handleRecordDelegatedApproval, RecordDelegatedApprovalInputSchema } from './tools/recordDelegatedApproval.js';
import {
  handleGetOddPolicy,
  handleEvaluateApprovalPolicy,
  GetOddPolicyInputSchema,
  EvaluateApprovalPolicyInputSchema,
} from './tools/oddPolicy.js';
import { handleGetDoctrineAgreement, GetDoctrineAgreementInputSchema } from './tools/getDoctrineAgreement.js';
import { handleGetThreatFramework, GetThreatFrameworkInputSchema } from './tools/getThreatFramework.js';
import { handleGetAcceptanceReview, GetAcceptanceReviewInputSchema } from './tools/getAcceptanceReview.js';
import { handleListBoundaryDrift, ListBoundaryDriftInputSchema } from './tools/listBoundaryDrift.js';
import { handleSearchCaravanBook,SearchCaravanBookInputSchema } from './tools/searchCaravanBook.js';
import { handleGetBugCausality, GetBugCausalityInputSchema } from './tools/getBugCausality.js';
import { handleGetPlanContext, GetPlanContextInputSchema } from './tools/getPlanContext.js';
import {
  handleListCaravanCommunities,
  ListCaravanCommunitiesInputSchema,
  handleUpsertCaravanCommunitySummaries,
  UpsertCaravanCommunitySummariesInputSchema,
} from './tools/caravanCommunities.js';
import { GetVerificationStatusInputSchema, handleGetVerificationStatus } from './tools/verificationStatus.js';
import { attachMeta, type ResponseMeta } from './meta/responseMeta.js';
import { readResponseMeta } from './meta/readResponseMeta.js';

export interface McpTrailOptions {
  serverUrl?: string;
  repoName?: string;
}

const commonParams = {
  repoName: z.string().optional().describe('Repository name (default: basename of cwd)'),
  serverUrl: z.string().optional().describe('TrailDataServer URL (default: the server that has this workspace open, then TRAIL_SERVER_URL, then http://localhost:19841)'),
};

/** 永続データへ書くツール用。repo 名を推測しない（FR-10）ため、既定値の説明を持たない */
const writeParams = {
  ...commonParams,
  repoName: z
    .string()
    .optional()
    .describe('Repository name to write to (required unless TRAIL_REPO_NAME is set; never guessed for writes; must already exist from code analysis)'),
};

function buildRouteOpts(args: { repoName?: string; serverUrl?: string }, options: McpTrailOptions): RouteOpts {
  return {
    serverUrl: resolveServerUrl({
      argument: args.serverUrl,
      configured: options.serverUrl,
      workspacePath: process.env['TRAIL_WORKSPACE_PATH'],
    }),
    repoName: args.repoName ?? options.repoName,
    workspacePath: process.env['TRAIL_WORKSPACE_PATH'],
    forceDirect: process.env['MCP_TRAIL_FORCE_DIRECT'] === '1',
  };
}

/**
 * R2・R3 の応答に共通の meta（元データの時点・不完全性）を付けて MCP の text 応答にする（FR-04・FR-23、提案 K2）。
 * R1・R4・R5 は対象外で、従来どおり JSON をそのまま返す。
 *
 * meta は各ハンドラが本体より先に readResponseMeta で読む。本体の後に読むと、その間に終わった取込・解析の
 * 時点が載り、データを新しく見せてしまう。先に読めば、競合しても asOf は古く見える側（安全側）にだけずれる。
 */
/** R2・R3 のツール説明に足す、応答の meta の読み方（LLM が items と meta を取り違えないため） */
const META_NOTE =
  ' Response carries meta { asOf (source data time, UTC), asOfSource, incomplete? }; top-level arrays come as { items, meta }. A sparse result is only "none" when meta.incomplete is absent.';

function metaContent(value: unknown, meta: ResponseMeta) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(attachMeta(value, meta), null, 2) }] };
}

export function createMcpServer(options: McpTrailOptions = {}): McpServer {
  const server = new McpServer({
    name: 'mcp-trail',
    version: '0.1.0',
  });
  applyToolAnnotations(server);

  server.registerTool(
    'get_c4_model',
    { description: 'Get the current C4 architecture model including all elements and relationships' + META_NOTE, inputSchema: { ...commonParams } },
    async ({ repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('get_c4_model', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const result = await route('get_c4_model', { repoName }, opts);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'list_elements',
    { description: 'List all C4 elements with their IDs, types, and names. Useful for finding element IDs before adding relationships.' + META_NOTE, inputSchema: { ...commonParams } },
    async ({ repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('list_elements', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const payload = await route('get_c4_model', { repoName }, opts) as { model?: { elements?: unknown[] } };
      const elements = payload?.model?.elements ?? [];
      const summary = (elements as Array<{ id: string; type: string; name: string; external?: boolean; manual?: boolean }>)
        .map(e => ({
          id: e.id,
          type: e.type,
          name: e.name,
          ...(e.external ? { external: true } : {}),
          ...(e.manual ? { manual: true } : {}),
        }));
      return metaContent(summary, meta);
    },
  );

  server.registerTool(
    'list_groups',
    { description: 'List all manual C4 groups with their IDs and member element IDs.' + META_NOTE, inputSchema: { ...commonParams } },
    async ({ repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('list_groups', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const result = await route('list_groups', { repoName }, opts);
      return metaContent(result, meta);
    },
  );

  // -------------------------------------------------------------------------
  //  Analyze pipeline tools (trigger VS Code extension via HTTP)
  // -------------------------------------------------------------------------

  server.registerTool(
    'analyze_current_code',
    { description: 'Run C4 / code graph analysis for the current workspace and persist results to Trail DB. Equivalent to "Anytime Trail: コード解析" command. Requires VS Code extension to be running. Returns 409 if another analysis is in progress. Subscribes to WebSocket progress events during the run and includes them in the response.', inputSchema: {
      ...commonParams,
      workspacePath: z.string().optional().describe('Absolute path to analyze (overrides anytimeTrail.workspace.path; defaults to extension current workspace)'),
      tsconfigPath: z.string().optional().describe('Specific tsconfig.json path to use. If omitted and multiple are found, the topmost (workspace root) is selected automatically'),
      includeProgress: z.boolean().optional().describe('Include WebSocket progress log in response (default: true)'),
    }, },
    async ({ serverUrl, workspacePath, tsconfigPath, includeProgress }) => {
      const opts = buildRouteOpts({ serverUrl }, options);
      if (includeProgress === false) {
        const result = await route('analyze_current_code', { workspacePath, tsconfigPath }, opts);
        return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
      }
      // includeProgress !== false → WebSocket 進捗付きで HTTP 直呼び
      const forceDirect = opts.forceDirect === true;
      if (forceDirect || !(await probeServerAlive(opts.serverUrl))) {
        throw httpOnlyUnavailableError('analyze_current_code', forceDirect);
      }
      const result = await analyzeCurrentCodeWithProgress(opts.serverUrl, { workspacePath, tsconfigPath });
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'analyze_release_code',
    {
      description:
        'Run release-grouped C4 / code graph analysis. Without "tags" this deletes ALL existing activity_release_code_graphs and regenerates every release. With "tags" only those releases are deleted and regenerated, leaving other cached graphs intact. Equivalent to "Anytime Trail: リリース別コード解析" command.',
      inputSchema: {
        ...commonParams,
        tags: z
          .array(z.string().min(1))
          .optional()
          .describe('Release tags to regenerate (e.g. ["v1.19.1"]). Omit to rewash all releases.'),
      },
    },
    async ({ serverUrl, tags }) => {
      const opts = buildRouteOpts({ serverUrl }, options);
      const result = await route('analyze_release_code', { tags }, opts);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_analyze_status',
    { description: 'Check whether an analysis pipeline is currently in progress.', inputSchema: { ...commonParams } },
    async ({ serverUrl }) => {
      const opts = buildRouteOpts({ serverUrl }, options);
      const result = await route('get_analyze_status', {}, opts);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // -------------------------------------------------------------------------
  //  Community summary / mapping tools (anytime-reverse-engineer skill 用)
  // -------------------------------------------------------------------------

  const roleEnum = z.enum(['primary', 'secondary', 'dependency']);

  server.registerTool(
    'list_communities',
    {
      description:
        'List code graph communities (communityId / label / name / summary / stableKey). mappingsJson (C4 role mappings, large) is omitted by default; pass includeMappings=true to include it (e.g. anytime-reverse-engineer cache lookup). stableKey is a content hash stable across re-analysis.' + META_NOTE,
      inputSchema: {
        includeMappings: z.boolean().default(false).describe('Include the large mappingsJson field (default false)'),
        ...commonParams,
      },
    },
    async ({ includeMappings, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('list_communities', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const raw = (await route('list_communities', { repoName }, opts)) as { communities?: RawCommunity[] };
      const result = projectCommunities(raw, includeMappings);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'list_community_nodes',
    {
      description:
        'List code graph nodes grouped by community, projected to { id, label, package }. Pass communityId to fetch one community (the full graph has ~1,900 nodes); nodeLimit caps nodes per community (adds nodeTotal when truncated). Returns empty array when no graph is stored.' + META_NOTE,
      inputSchema: {
        communityId: z.number().int().optional().describe('Restrict to a single community id'),
        nodeLimit: z.number().int().min(1).max(500).optional().describe('Max nodes per community'),
        ...commonParams,
      },
    },
    async ({ communityId, nodeLimit, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('list_community_nodes', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const raw = (await route('list_community_nodes', { repoName }, opts)) as {
        communities?: Array<{ communityId: number; nodes: unknown[] }>;
      };
      const result = filterCommunityNodes(raw, {
        ...(communityId !== undefined ? { communityId } : {}),
        ...(nodeLimit !== undefined ? { nodeLimit } : {}),
      });
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'upsert_community_summaries',
    { description: 'Upsert community name + summary pairs to activity_current_code_graph_communities. Used by anytime-reverse-engineer skill after AI generation. mappings_json is preserved.', inputSchema: {
      summaries: z
        .array(
          z.object({
            communityId: z.number().int().describe('community_id from activity_current_code_graphs.graph_json'),
            name: z.string().describe('Short name (3 words)'),
            summary: z.string().describe('One-sentence summary (max 60 chars)'),
            generatedBy: z
              .string()
              .min(1)
              .optional()
              .describe('Who wrote this summary (e.g. the model id). Optional; omitted = NULL, and a re-upsert without it does not keep the previous author (FR-40)'),
          }),
        )
        .describe('List of community summaries to upsert'),
      ...writeParams,
    }, },
    async ({ summaries, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const result = await route('upsert_community_summaries', { summaries }, opts);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'upsert_community_mappings',
    { description: 'Upsert C4 element role mappings (mappings_json) per community. Used by anytime-reverse-engineer skill after role determination. name/summary are preserved.', inputSchema: {
      mappings: z
        .array(
          z.object({
            communityId: z.number().int().describe('community_id'),
            mappings: z
              .array(
                z.object({
                  elementId: z.string().describe('C4 element id (e.g. pkg_trail-activity/coverage)'),
                  elementType: z.string().describe('C4 element type (component, container, etc.)'),
                  role: roleEnum.describe('primary / secondary / dependency'),
                }),
              )
              .describe('Per-element role mappings within this community'),
          }),
        )
        .describe('List of community mapping batches to upsert'),
      ...writeParams,
    }, },
    async ({ mappings, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const result = await route('upsert_community_mappings', { mappings }, opts);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // -------------------------------------------------------------------------
  //  Drift detection tools (trail-caravan-book)
  // -------------------------------------------------------------------------

  server.registerTool(
    'detect_drift',
    { description: 'Query persisted drift events with optional filters for severity, drift_type, subject entity, and time range. A database failure is an error, never an empty list', inputSchema: {
      unresolved_only: DetectDriftInputSchema.shape.unresolved_only,
      severity: DetectDriftInputSchema.shape.severity,
      drift_type: DetectDriftInputSchema.shape.drift_type,
      subject_id: DetectDriftInputSchema.shape.subject_id,
      since: DetectDriftInputSchema.shape.since,
      limit: DetectDriftInputSchema.shape.limit,
      workspacePath: DetectDriftInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleDetectDrift(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'explain_drift',
    { description: 'Return the 5-source (conversation/spec/code/bug_history/review) evidence for a specific drift event. null only when the event does not exist; a failure to read the event is an error. Sources that failed to read are listed in incomplete (section_failed)', inputSchema: { event_id: ExplainDriftInputSchema.shape.event_id, workspacePath: ExplainDriftInputSchema.shape.workspacePath } },
    async (args) => {
      const result = await handleExplainDrift(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'resolve_drift',
    { description: 'Mark a drift event as resolved with a resolution note. kind is required: fixed (corrected) or accepted_deviation (kept on purpose); detect_drift returns it as resolution_kind. Returns { resolved, event_id }: resolved is false only when no unresolved event has that id; a database failure is an error.', inputSchema: {
      event_id: ResolveDriftInputSchema.shape.event_id,
      resolution_note: ResolveDriftInputSchema.shape.resolution_note,
      kind: ResolveDriftInputSchema.shape.kind,
      resolved_at: ResolveDriftInputSchema.shape.resolved_at,
      workspacePath: ResolveDriftInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleResolveDrift(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // -------------------------------------------------------------------------
  //  Doctrine judgment tools (D1 並走記録: activity.db 直書き)
  // -------------------------------------------------------------------------

  server.registerTool(
    'record_doctrine_judgment',
    { description: 'Record the agent\'s doctrine-grounded judgment BEFORE asking a human for an intermediate (What) approval. Citations are resolution-checked (file exists + verbatim quote matches) and the per-citation result is stored; unresolved citations do not reject the record (D1 measures hallucinated-citation frequency). The coverage gate (DCT-10..12) evaluates whether the judgment may be delegated and stores the verdict; omitting target_paths, severity or operation_kind makes the verdict escalate (fail-closed), so always declare all three. Also declare underspecified_points (DCT-14): the points the human\'s instruction does not determine. Leaving it empty is a positive claim that the instruction alone fixes the outcome, and a non-empty array escalates — an approval whose content you had to invent is not delegable no matter how well grounded it is. D2 is ACTIVE (since 2026-08-05): act on the returned gate.verdict — if it is "delegable" AND your judgment is "approve", proceed WITHOUT asking the human and immediately call record_delegated_approval; otherwise ask the human and then call record_human_decision. Package add/update, destructive operations, remote push and production release always escalate — declare them via operation_kind so the gate enforces it rather than relying on prose. Re-recording the same session_id + subject overwrites and resets any recorded human decision and delegation. When the gate escalates with underspecified_instruction, ask the human the declared points, record their answers via resolve_underspecified_points, then re-record this judgment — points with recorded answers no longer escalate (DCT-19). The session must have declared its Flight Record instruction (record_instruction) first: a judgment from an undeclared session escalates with instruction_unknown and is never delegable, because there is no origin instruction to check the action scope against. For an always-irreversible tool call declare tool_name and action_scope so the per-instruction audit (list_instruction_judgments) shows what was about to be executed.', inputSchema: {
      session_id: RecordDoctrineJudgmentInputSchema.shape.session_id,
      subject: RecordDoctrineJudgmentInputSchema.shape.subject,
      judgment: RecordDoctrineJudgmentInputSchema.shape.judgment,
      coverage: RecordDoctrineJudgmentInputSchema.shape.coverage,
      citations: RecordDoctrineJudgmentInputSchema.shape.citations,
      target_paths: RecordDoctrineJudgmentInputSchema.shape.target_paths,
      severity: RecordDoctrineJudgmentInputSchema.shape.severity,
      operation_kind: RecordDoctrineJudgmentInputSchema.shape.operation_kind,
      underspecified_points: RecordDoctrineJudgmentInputSchema.shape.underspecified_points,
      tool_name: RecordDoctrineJudgmentInputSchema.shape.tool_name,
      action_scope: RecordDoctrineJudgmentInputSchema.shape.action_scope,
      model_id: RecordDoctrineJudgmentInputSchema.shape.model_id,
      judged_at: RecordDoctrineJudgmentInputSchema.shape.judged_at,
      workspacePath: RecordDoctrineJudgmentInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleRecordDoctrineJudgment(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // -------------------------------------------------------------------------
  //  Flight Record: 指示（instruction）の宣言
  // -------------------------------------------------------------------------

  server.registerTool(
    'list_instruction_judgments',
    {
      description: 'Return grounding judgments belonging to one Flight Record instruction in chronological order (subject / tool_name / action_scope / gate_verdict / human_decision / delegated_at). Lets humans audit whether MCP tool calls at the always stage stayed within the original instruction scope (DCT-13). Read-only.',
      inputSchema: { ...ListInstructionJudgmentsInputSchema.shape },
    },
    async (args) => {
      const result = await handleListInstructionJudgments(args);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'record_plan_snapshot',
    {
      description: 'Record a fingerprint of every heading section of a plan markdown file (sha256 per section) linked to this session\'s Flight Record instruction. Call it when you start executing a plan; before each task call verify_plan_snapshot and, if the human edited the plan since, stop and re-confirm the changed sections instead of continuing.',
      inputSchema: { ...RecordPlanSnapshotInputSchema.shape },
    },
    async (args) => {
      const result = await handleRecordPlanSnapshot(args);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'verify_plan_snapshot',
    {
      description: 'Compare the current plan markdown file with its latest recorded snapshot and return the sections the human changed / removed / added since (heading line + occurrence). recorded=false means no snapshot exists yet (distinct from an empty diff). Read-only.',
      inputSchema: { ...VerifyPlanSnapshotInputSchema.shape },
    },
    async (args) => {
      const result = await handleVerifyPlanSnapshot(args);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'list_open_instructions',
    { description: 'List instructions that are still open in this workspace, newest first. Call this at the start of a session, BEFORE record_instruction, to see whether the work you are about to do continues an existing instruction (a "keep going" / "next one" style prompt almost always does). Returns instruction_id, its one-line summary, the human\'s opening prompt and how many sessions it already spans.', inputSchema: {
      limit: ListOpenInstructionsInputSchema.shape.limit,
      workspacePath: ListOpenInstructionsInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleListOpenInstructions(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'record_instruction',
    { description: 'Declare which instruction (unit of work the human asked for) this session belongs to. Flight Record groups its rows by instruction, not by session, and ONLY this declaration creates that grouping — nothing infers it from the prompt text. Call it once per session, before doing the work: mode="continue" with the instruction_id from list_open_instructions when the session carries on earlier work, otherwise mode="new" with a one-line summary of what was asked. A session that never declares is shown as its own single-session instruction, so forgetting splits the work across rows rather than losing it. Use mode="close" when the instruction is finished so it stops being offered as a candidate. One session belongs to exactly one instruction; re-declaring moves it.', inputSchema: {
      mode: RecordInstructionInputSchema.shape.mode,
      session_id: RecordInstructionInputSchema.shape.session_id,
      instruction_id: RecordInstructionInputSchema.shape.instruction_id,
      summary: RecordInstructionInputSchema.shape.summary,
      origin_prompt: RecordInstructionInputSchema.shape.origin_prompt,
      workspacePath: RecordInstructionInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleRecordInstruction(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'record_human_decision',
    { description: "Record the human's actual decision for a previously recorded doctrine judgment (lookup by id, or by session_id + subject) and return the judgment id and the agreement result. Errors if no matching judgment exists.", inputSchema: {
      id: RecordHumanDecisionInputSchema.shape.id,
      session_id: RecordHumanDecisionInputSchema.shape.session_id,
      subject: RecordHumanDecisionInputSchema.shape.subject,
      decision: RecordHumanDecisionInputSchema.shape.decision,
      reason: RecordHumanDecisionInputSchema.shape.reason,
      premises: RecordHumanDecisionInputSchema.shape.premises,
      decided_at: RecordHumanDecisionInputSchema.shape.decided_at,
      workspacePath: RecordHumanDecisionInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleRecordHumanDecision(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_odd_policy',
    { description: "Resolve the ODD (Operational Design Domain) policy registry for the workspace and report where it came from: 'registry' (.anytime/trail/odd.json parsed), 'derived' (no registry file — built-in default, identical to pre-registry behaviour), or 'invalid' (the file exists but is broken). An invalid registry is NOT silently replaced by the default: a protection someone tried to add must not disappear because of a syntax error. Returns both `registry` (the resolved internal shape) and `registrySource` (the same policy in odd.json file format). Use `registrySource` — not `registry` — when seeding or editing .anytime/trail/odd.json: the internal shape differs at `narrowing` and `godNodePercentile`, and copying it produces a registry that is either rejected as invalid or silently falls back to the default percentile.", inputSchema: {
      workspacePath: GetOddPolicyInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = handleGetOddPolicy(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_threat_framework',
    { description: "Return the agentic threat framework (5 tactics, 17 techniques ADR.T0001-T0017) ported from Uber's ADR (Apache-2.0). Read-only static data compiled into trail-activity — no DB or network access. Use it to ground threat analysis of agent sessions: pass `tactic` to narrow to one tactic's techniques, omit it for the full framework. Each technique carries id / name / jaName / description.", inputSchema: {
      tactic: GetThreatFrameworkInputSchema.shape.tactic,
    }, },
    async (args) => {
      const result = handleGetThreatFramework(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'evaluate_approval_policy',
    { description: "Evaluate whether an operation is allow / confirm / deny under the ODD policy registry (Phase 7-A Approval Rule Engine). Rules, in order: broken registry, ODD boundary / restricted area, language outside ODD, dynamic narrowing (release freeze / incident), God Node impact, then the declared per-operation policy. An operation kind with no declared policy resolves to confirm, never allow. declaredVerdict reports what the registry said even when a higher rule overrode it.", inputSchema: {
      operation_kind: EvaluateApprovalPolicyInputSchema.shape.operation_kind,
      target_paths: EvaluateApprovalPolicyInputSchema.shape.target_paths,
      language: EvaluateApprovalPolicyInputSchema.shape.language,
      is_god_node: EvaluateApprovalPolicyInputSchema.shape.is_god_node,
      workspacePath: EvaluateApprovalPolicyInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = handleEvaluateApprovalPolicy(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'record_delegated_approval',
    { description: "Record that the agent delegated (auto-approved) a What approval under D2, instead of asking the human. Refuses unless the stored coverage gate verdict is 'delegable', the agent judgment is 'approve', and no human decision exists yet — a delegation record that could be fabricated after the fact would make both the agreement rate and the delegation rate useless for audit. The timestamp is always server-side now and cannot be supplied by the caller. Calling again on an already-delegated judgment is a no-op that returns the original timestamp (alreadyDelegated: true). A human may still record a decision afterwards as a sampling audit.", inputSchema: {
      id: RecordDelegatedApprovalInputSchema.shape.id,
      session_id: RecordDelegatedApprovalInputSchema.shape.session_id,
      subject: RecordDelegatedApprovalInputSchema.shape.subject,
      workspacePath: RecordDelegatedApprovalInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleRecordDelegatedApproval(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'resolve_underspecified_points',
    { description: "Record the human's answers to a judgment's declared underspecified_points (DCT-19), so a re-recorded judgment can pass coverage-gate rule 2.5 and become delegable. Each entry's `point` must match a declared point verbatim; `answer` must be the human's actual answer and cannot be empty — an answerless resolution would bypass the DCT-14 ratchet. Refuses (nothing is saved) if the judgment does not exist, a point was not declared, an answer is empty, or a human decision is already recorded. The declared underspecified_points themselves are never rewritten: resolution is additive and auditable. First record wins — re-resolving the same point is a no-op returning the original answer and timestamp (alreadyResolved: true); the timestamp is always server-side now. Typical flow: record_doctrine_judgment escalates with underspecified_instruction → ask the human the declared points → record their answers here → re-record the judgment (same session_id + subject) → if the gate now says delegable and your judgment is approve, delegate via record_delegated_approval.", inputSchema: {
      id: ResolveUnderspecifiedPointsInputSchema.shape.id,
      session_id: ResolveUnderspecifiedPointsInputSchema.shape.session_id,
      subject: ResolveUnderspecifiedPointsInputSchema.shape.subject,
      resolutions: ResolveUnderspecifiedPointsInputSchema.shape.resolutions,
      workspacePath: ResolveUnderspecifiedPointsInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleResolveUnderspecifiedPoints(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_doctrine_agreement',
    { description: 'Aggregate doctrine judgment metrics: agreement rate (covered + human-decided, escalate excluded), escalation rate, citation resolution rate, canon-grounded rate (covered judgments citing at least one approved clause), delegable rate (coverage gate verdicts that would have allowed delegation), delegated / delegatedAudited counts (D2 delegations and their sampling audits), and pending (neither decided nor delegated) count. Also instructionGapRate / underspecified (DCT-14 declarations of points the instruction did not determine; denominator = all judgments), underspecifiedResolved (judgments whose declared points are all resolved via resolve_underspecified_points — these re-enter the agreement-rate denominator, DCT-19) and unreadableDeclarations. Judgments recorded before 2026-08-07 were backfilled as empty declarations and stay in the agreement-rate denominator, so pass since="2026-08-07" when reading instructionGapRate as a live signal. A non-zero unreadableDeclarations means the other two rates are not yet interpretable. The result also carries sourceErrors: per-DB read failures (empty when both activity.db and caravan-book.db were readable). When sourceErrors is non-empty the metrics are degraded (built from the remaining source only) — treat zeros as unmeasurable, not as truth.', inputSchema: {
      since: GetDoctrineAgreementInputSchema.shape.since,
      until: GetDoctrineAgreementInputSchema.shape.until,
      workspacePath: GetDoctrineAgreementInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleGetDoctrineAgreement(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_acceptance_review',
    { description: 'Assemble acceptance-review material for optional session, commit, branch, or refs (DCT-13): delegated judgments with agent trust, cited clauses, artifact diff, escalations, verification ledger evidence, and all doctrine clauses. Partial read failures are reported in incomplete. Returns both structured data and a Markdown rendering meant to be pasted into the completion report. Read-only. The diff is taken from git directly (not the lagging activity_session_commits import); a git failure degrades to available=false with a reason instead of failing the whole call.', inputSchema: {
      session_id: GetAcceptanceReviewInputSchema.shape.session_id,
      commit: GetAcceptanceReviewInputSchema.shape.commit,
      branch: GetAcceptanceReviewInputSchema.shape.branch,
      base_ref: GetAcceptanceReviewInputSchema.shape.base_ref,
      head_ref: GetAcceptanceReviewInputSchema.shape.head_ref,
      include_diff: GetAcceptanceReviewInputSchema.shape.include_diff,
      workspacePath: GetAcceptanceReviewInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleGetAcceptanceReview(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'list_boundary_drift',
    { description: 'List architectural boundary drift warnings: communities that span many packages (boundary_spanning) or packages split across many communities (package_fragmentation). Sorted by severity. Defaults to each repository latest detection run. An empty result carries a reason: no-warnings (analyzed and healthy) vs no-detection (never analyzed).', inputSchema: {
      repoName: ListBoundaryDriftInputSchema.shape.repoName,
      kind: ListBoundaryDriftInputSchema.shape.kind,
      minSeverity: ListBoundaryDriftInputSchema.shape.minSeverity,
      includeHistory: ListBoundaryDriftInputSchema.shape.includeHistory,
      limit: ListBoundaryDriftInputSchema.shape.limit,
      workspacePath: ListBoundaryDriftInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleListBoundaryDrift(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // -------------------------------------------------------------------------
  //  Review agent tools (trail-caravan-book)
  // -------------------------------------------------------------------------

  server.registerTool(
    'list_review_target_hints',
    { description: 'List prioritized review target candidates based on drift events, recent bug fixes, and unreviewed files. A candidate route that failed to read is reported in meta.incomplete as section_failed (the other routes are still returned)' + META_NOTE, inputSchema: { limit: ListReviewTargetHintsInputSchema.shape.limit, exclude_trust: ListReviewTargetHintsInputSchema.shape.exclude_trust, workspacePath: ListReviewTargetHintsInputSchema.shape.workspacePath } },
    async (args) => {
      const meta = await readResponseMeta('list_review_target_hints', { workspacePath: args.workspacePath });
      const result = await handleListReviewTargetHints(args);
      return metaContent(result, meta);
    },
  );

  // -------------------------------------------------------------------------
  //  Bug history tools (trail-caravan-book)
  // -------------------------------------------------------------------------

  server.registerTool(
    'list_recurring_bugs',
    { description: 'List recurring bug groups for one of package, file path, or root-cause entity (one is required) within a time window. bugs is capped by limit (default 20) and bug_count keeps the full count; a cap is reported in meta.incomplete. A database failure is an error, never an empty list' + META_NOTE, inputSchema: {
      package: ListRecurringBugsInputSchema.shape.package,
      file_path: ListRecurringBugsInputSchema.shape.file_path,
      caused_by_entity_id: ListRecurringBugsInputSchema.shape.caused_by_entity_id,
      windowDays: ListRecurringBugsInputSchema.shape.windowDays,
      minCount: ListRecurringBugsInputSchema.shape.minCount,
      limit: ListRecurringBugsInputSchema.shape.limit,
      exclude_trust: ListRecurringBugsInputSchema.shape.exclude_trust,
      workspacePath: ListRecurringBugsInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const meta = await readResponseMeta('list_recurring_bugs', { workspacePath: args.workspacePath });
      const result = await handleListRecurringBugs(args);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'get_bug_history',
    { description: 'Retrieve bug fix history with affected file paths and root-cause entity references' + META_NOTE, inputSchema: {
      package: GetBugHistoryInputSchema.shape.package,
      file_path: GetBugHistoryInputSchema.shape.file_path,
      category: GetBugHistoryInputSchema.shape.category,
      limit: GetBugHistoryInputSchema.shape.limit,
      exclude_trust: GetBugHistoryInputSchema.shape.exclude_trust,
      workspacePath: GetBugHistoryInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const meta = await readResponseMeta('get_bug_history', { workspacePath: args.workspacePath });
      const result = await handleGetBugHistory(args);
      return metaContent(result, meta);
    },
  );

  // -------------------------------------------------------------------------
  //  Review tools (trail-caravan-book)
  // -------------------------------------------------------------------------

  server.registerTool(
    'list_unaddressed_review_findings',
    { description: 'List review findings that have not yet been addressed, with optional severity/age/category filters' + META_NOTE, inputSchema: {
      severity: ListUnaddressedReviewFindingsInputSchema.shape.severity,
      daysSinceMin: ListUnaddressedReviewFindingsInputSchema.shape.daysSinceMin,
      target_file_path: ListUnaddressedReviewFindingsInputSchema.shape.target_file_path,
      category: ListUnaddressedReviewFindingsInputSchema.shape.category,
      checklist_ref: ListUnaddressedReviewFindingsInputSchema.shape.checklist_ref,
      limit: ListUnaddressedReviewFindingsInputSchema.shape.limit,
      exclude_trust: ListUnaddressedReviewFindingsInputSchema.shape.exclude_trust,
      workspacePath: ListUnaddressedReviewFindingsInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const meta = await readResponseMeta('list_unaddressed_review_findings', { workspacePath: args.workspacePath });
      const result = await handleListUnaddressedReviewFindings(args);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'get_review_history',
    { description: 'Retrieve review history with findings, optionally including linked bug entities via precedes edges' + META_NOTE, inputSchema: {
      target_file_path: GetReviewHistoryInputSchema.shape.target_file_path,
      package: GetReviewHistoryInputSchema.shape.package,
      category: GetReviewHistoryInputSchema.shape.category,
      include_precedes_bugs: GetReviewHistoryInputSchema.shape.include_precedes_bugs,
      limit: GetReviewHistoryInputSchema.shape.limit,
      exclude_trust: GetReviewHistoryInputSchema.shape.exclude_trust,
      workspacePath: GetReviewHistoryInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const meta = await readResponseMeta('get_review_history', { workspacePath: args.workspacePath });
      const result = await handleGetReviewHistory(args);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'link_review_to_commit',
    { description: 'Mark a review finding as addressed by a specific commit, inserting an addresses edge (both in one transaction). Returns { linked: true, finding_id, edge_id } or { linked: false, finding_id, reason: not_found | already_linked }; a database failure is an error.', inputSchema: {
      finding_id: LinkReviewToCommitInputSchema.shape.finding_id,
      commit_sha: LinkReviewToCommitInputSchema.shape.commit_sha,
      addressed_at: LinkReviewToCommitInputSchema.shape.addressed_at,
      override_auto: LinkReviewToCommitInputSchema.shape.override_auto,
      workspacePath: LinkReviewToCommitInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleLinkReviewToCommit(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // -------------------------------------------------------------------------
  //  Reverse spec evaluation (markdown-eval-core)
  // -------------------------------------------------------------------------

  server.registerTool(
    'evaluate_reverse_spec',
    { description: 'Pair golden and candidate markdown design documents, compute heuristic scores (intent / design / completeness) and excerpts for downstream LLM scoring. Used by /anytime-reverse-spec evaluate=true. LLM 推論はこのツールでは行わず、呼び出し側 (スキル実行 Agent) が excerpt を読んで採点する。', inputSchema: {
      goldenFiles: EvaluateReverseSpecInputSchema.shape.goldenFiles,
      candidateDir: EvaluateReverseSpecInputSchema.shape.candidateDir,
      documentGlob: EvaluateReverseSpecInputSchema.shape.documentGlob,
      excludeGlobs: EvaluateReverseSpecInputSchema.shape.excludeGlobs,
      maxExcerptChars: EvaluateReverseSpecInputSchema.shape.maxExcerptChars,
    }, },
    async (args) => {
      const result = await handleEvaluateReverseSpec(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // -------------------------------------------------------------------------
  //  CaravanBook graph search (trail-caravan-book)
  // -------------------------------------------------------------------------

  server.registerTool(
    'search_caravan_book',
    { description: 'Keyword (BM25) search over the memory graph: entities, relationships, and episodes whose text matches the query. Include the identifiers or terms you expect to appear; paraphrases do not match. When `meta.incomplete` is present the result is degraded (e.g. an ingest pipeline in error), so an empty or sparse result does not mean "nothing recorded"' + META_NOTE, inputSchema: {
      query: SearchCaravanBookInputSchema.shape.query,
      entity_types: SearchCaravanBookInputSchema.shape.entity_types,
      since: SearchCaravanBookInputSchema.shape.since,
      limit: SearchCaravanBookInputSchema.shape.limit,
      hops: SearchCaravanBookInputSchema.shape.hops,
      detail: SearchCaravanBookInputSchema.shape.detail,
      exclude_trust: SearchCaravanBookInputSchema.shape.exclude_trust,
      workspacePath: SearchCaravanBookInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const meta = await readResponseMeta('search_caravan_book', { workspacePath: args.workspacePath });
      const result = await handleSearchCaravanBook(args);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'get_bug_causality',
    { description: 'Return causality cards for bug fixes (symptom → root cause from commit body → introduced commit (inferred) → precursor review findings → recurrence → related decisions). Retro-analysis entry point; resolve by commit_sha, file_path or symptom keywords (spec memory-core §7.6)' + META_NOTE, inputSchema: {
      query: GetBugCausalityInputSchema.shape.query,
      commit_sha: GetBugCausalityInputSchema.shape.commit_sha,
      file_path: GetBugCausalityInputSchema.shape.file_path,
      limit: GetBugCausalityInputSchema.shape.limit,
      exclude_trust: GetBugCausalityInputSchema.shape.exclude_trust,
      workspacePath: GetBugCausalityInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const meta = await readResponseMeta('get_bug_causality', { workspacePath: args.workspacePath });
      const result = await handleGetBugCausality(args);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'get_plan_context',
    { description: 'Pack the past context relevant to files you are about to change — unaddressed review findings, recurring bugs, decisions, must-constraints and cochange partners — into one token-budgeted response (default 2000). Planning entry point; dropped items are reported in `truncated`; sections that could not be read (activity.db not attached, ingest pipeline in error) are listed in `meta.incomplete` — an empty section is only "none" when `meta.incomplete` is absent (spec memory-core §7.7)' + META_NOTE, inputSchema: {
      target_paths: GetPlanContextInputSchema.shape.target_paths,
      token_budget: GetPlanContextInputSchema.shape.token_budget,
      exclude_trust: GetPlanContextInputSchema.shape.exclude_trust,
      workspacePath: GetPlanContextInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const meta = await readResponseMeta('get_plan_context', { workspacePath: args.workspacePath });
      const result = await handleGetPlanContext(args);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'list_caravan_communities',
    { description: 'List knowledge-graph (caravan-book) Louvain communities of the current layout with stable_key, member count and representative members. Use before assigning names/summaries (T-22 staged assignment; default min_size 10)' + META_NOTE, inputSchema: {
      min_size: ListCaravanCommunitiesInputSchema.shape.min_size,
      unsummarized_only: ListCaravanCommunitiesInputSchema.shape.unsummarized_only,
      sample_size: ListCaravanCommunitiesInputSchema.shape.sample_size,
      limit: ListCaravanCommunitiesInputSchema.shape.limit,
      workspacePath: ListCaravanCommunitiesInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const meta = await readResponseMeta('list_caravan_communities', { workspacePath: args.workspacePath });
      const result = await handleListCaravanCommunities(args);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'upsert_caravan_community_summaries',
    { description: 'Assign names/summaries to caravan-book knowledge-graph communities (idempotent upsert keyed by stable_key from list_caravan_communities). Keys not present in the current layout are skipped and reported', inputSchema: {
      summaries: UpsertCaravanCommunitySummariesInputSchema.shape.summaries,
      workspacePath: UpsertCaravanCommunitySummariesInputSchema.shape.workspacePath,
    }, },
    async (args) => {
      const result = await handleUpsertCaravanCommunitySummaries(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  server.registerTool(
    'get_verification_status',
    {
      description:
        'Check the verification ledger (activity.db, table activity_verification_runs): which verification kinds (unit/build/next-build/typecheck/lint/e2e/manual) already have a pass record for the current clean commit. Ledger answers "what has been run", never "what must run" — missing/dirty/no-db always falls back to needsRun. Records are written by scripts/run-verified.mjs.',
      inputSchema: {
        package: GetVerificationStatusInputSchema.shape.package,
        kinds: GetVerificationStatusInputSchema.shape.kinds,
        workspacePath: GetVerificationStatusInputSchema.shape.workspacePath,
      },
    },
    async (args) => {
      const result = await handleGetVerificationStatus(args);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
    },
  );

  // -------------------------------------------------------------------------
  //  Discovery tools (code graph)
  // -------------------------------------------------------------------------

  server.registerTool(
    'get_code_dependencies',
    {
      description:
        'Return the direct dependents (incoming) and dependencies (outgoing) of a code-graph node. Use to scope the blast radius of a change before editing, instead of grepping for imports. Returns { node, incoming, outgoing, incomingTotal, outgoingTotal, truncated } (depth 1; edges capped at `limit`, default 50). Pass detail="paths" to get only node ids and direction when you just need the file list. nodeId accepts a file path from get_important_files (e.g. packages/x/src/Foo.ts) or a raw node id (<repo>:<path-without-extension>); file paths resolve against repoName (default: the workspace repo).' + META_NOTE,
      inputSchema: {
        nodeId: z.string().describe('Code-graph node id or file path to inspect'),
        limit: z.number().int().min(1).max(500).default(50).describe('Max incoming/outgoing edges each (default 50)'),
        detail: z
          .enum(['full', 'paths'])
          .default('full')
          .describe('full (default) = node object and edge objects; paths = node ids only: { node, incoming: [dependent ids], outgoing: [dependency ids], ... }'),
        ...commonParams,
      },
    },
    async ({ nodeId, limit, detail, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('get_code_dependencies', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const resolvedId = toCodeGraphNodeId(resolveDefaultRepoName(opts), nodeId);
      const raw = (await route('get_code_dependencies', { nodeId: resolvedId }, opts)) as {
        node?: unknown;
        incoming?: unknown[];
        outgoing?: unknown[];
      };
      const capped = capDependencies(raw, limit);
      return metaContent(detail === 'paths' ? toDependencyPaths(capped) : capped, meta);
    },
  );

  server.registerTool(
    'get_important_files',
    {
      description:
        'List the most important files to read first, ranked by precomputed graph signals. Use at the start of discovery to decide where to look, instead of reading files blindly. Returns { items, meta } where items is up to `limit` rows of { rank, filePath, importanceScore, centralityScore, signals(object flags), reason }. filter: central|dead|barrel|risky (default = importance). limit default 10.' + META_NOTE,
      inputSchema: {
        limit: z.number().int().min(1).max(100).default(10).describe('Max rows (default 10)'),
        filter: z
          .enum(['central', 'dead', 'barrel', 'risky'])
          .optional()
          .describe('Ranking lens (default: overall importance)'),
        detail: z
          .enum(['summary', 'full'])
          .default('full')
          .describe('summary = rank/filePath/importanceScore only; full = include centralityScore/signals/reason'),
        ...commonParams,
      },
    },
    async ({ limit, filter, detail, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('get_important_files', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const raw = (await route('get_important_files', {}, opts)) as { entries: FileAnalysisEntry[] };
      const rows = selectImportantFiles(raw.entries ?? [], {
        limit,
        ...(filter ? { filter: filter as ImportantFilesFilter } : {}),
      });
      const out = detail === 'summary' ? toSummaryRows(rows) : rows;
      return metaContent(out, meta);
    },
  );

  server.registerTool(
    'check_alignment',
    {
      description:
        'Check whether spec documents kept up with code changes (Architectural Alignment). Maps changed files to C4 elements, reverse-looks-up the spec documents that declare those elements in c4Scope, and reports whether those specs were updated in the same change unit. Returns { scope, checkedFiles, skippedMinor, findings[] } where each finding is { status: stale|ok|undocumented|unknown, elementId, specPath, changedFiles, reason }. stale = code changed but its spec did not. undocumented = no spec declares that element. unknown = the spec repository commits needed for the judgement are not ingested into activity.db, so staleness cannot be determined (do not read this as an update omission; fix ingestion instead). scope: worktree (default; uncommitted changes) | session (sessionId required) | range (fromRef/toRef required). Repository paths come from the server (gitRoot and lep.json sources.docs.root) and cannot be passed in.',
      inputSchema: {
        scope: z
          .enum(['worktree', 'session', 'range'])
          .default('worktree')
          .describe('Comparison basis (default: worktree = uncommitted changes)'),
        sessionId: z.string().optional().describe('Required when scope=session'),
        fromRef: z.string().optional().describe('Required when scope=range'),
        toRef: z.string().optional().describe('Required when scope=range'),
        minAddedLines: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('Minimum added lines for a change to count as substantial (default 20)'),
        ...commonParams,
      },
    },
    async ({ scope, sessionId, fromRef, toRef, minAddedLines, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const report = await route(
        'check_alignment',
        {
          scope,
          ...(sessionId ? { sessionId } : {}),
          ...(fromRef ? { fromRef } : {}),
          ...(toRef ? { toRef } : {}),
          ...(minAddedLines === undefined ? {} : { minAddedLines }),
        },
        opts,
      );
      return { content: [{ type: 'text' as const, text: JSON.stringify(report, null, 2) }] };
    },
  );

  server.registerTool(
    'query_code_graph',
    {
      description:
        'Search the code graph for nodes whose id/label matches a keyword, ranked by importance. Use to LOCATE where a symbol/file lives. For dependency expansion use get_code_dependencies / find_code_path instead. Returns: summary (default) → { nodes, nodeTotal, truncated }; full → { nodes, edges, nodeTotal, edgeTotal, truncated }. detail=summary (default) returns matched nodes only (no edges); detail=full adds the induced edges among returned nodes. depth>0 expands neighbors (default 0 = matches only); nodes capped at `limit` (default 30).' + META_NOTE,
      inputSchema: {
        q: z.string().describe('Keyword to match against node id/label'),
        detail: z.enum(['summary', 'full']).default('summary').describe('summary = nodes only; full = include induced edges'),
        depth: z.number().int().min(0).max(3).default(0).describe('Neighbor hops (default 0 = matches only)'),
        limit: z.number().int().min(1).max(200).default(30).describe('Max nodes (default 30)'),
        ...commonParams,
      },
    },
    async ({ q, detail, depth, limit, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('query_code_graph', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const raw = (await route('query_code_graph', { q, depth }, opts)) as {
        nodes?: string[];
        edges?: Array<{ source: string; target: string }>;
      };
      const capped = capQueryResult(raw, limit);
      const result =
        detail === 'full'
          ? capped
          : { nodes: capped.nodes, nodeTotal: capped.nodeTotal, truncated: capped.truncated };
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'find_code_path',
    {
      description:
        'Find a dependency path between two code-graph nodes. Returns { found, path, hops }. from/to accept a file path (e.g. packages/x/src/Foo.ts) or a raw node id; file paths resolve against repoName (default: the workspace repo).' + META_NOTE,
      inputSchema: {
        from: z.string().describe('Start node id or file path'),
        to: z.string().describe('End node id or file path'),
        ...commonParams,
      },
    },
    async ({ from, to, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('find_code_path', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      const repo = resolveDefaultRepoName(opts);
      const resolvedFrom = toCodeGraphNodeId(repo, from);
      const resolvedTo = toCodeGraphNodeId(repo, to);
      const result = await route('find_code_path', { from: resolvedFrom, to: resolvedTo }, opts);
      return metaContent(result, meta);
    },
  );

  server.registerTool(
    'get_cochange_partners',
    {
      description:
        'List files that historically change together with the given file (git temporal coupling). Use to find related files a change should touch, that the import graph misses. Returns { items, meta } where items is up to top_n { partner, jaccard } sorted by jaccard. file is a repo-relative path (e.g. packages/x/src/Foo.ts).' + META_NOTE,
      inputSchema: {
        file: z.string().min(1).describe('Repo-relative file path'),
        top_n: z.number().int().min(1).max(100).default(10).describe('Max partners (default 10)'),
        windowDays: z.number().int().min(1).max(365).default(90).describe('History window in days (default 90)'),
        ...commonParams,
      },
    },
    async ({ file, top_n, windowDays, repoName, serverUrl }) => {
      const opts = buildRouteOpts({ repoName, serverUrl }, options);
      const meta = await readResponseMeta('get_cochange_partners', { repoName: opts.repoName, workspacePath: opts.workspacePath });
      // サーバーは file で絞ってから順位付けする（FR-33）。topK を 500 のままにし、クライアント側の絞り込みも
      // 残すのは、file を無視する古いサーバーでも従来どおり動かすため。
      const raw = (await route('get_cochange_partners', { opts: { windowDays, topK: 500, file } }, opts)) as {
        edges?: Array<{ source: string; target: string; jaccard?: number }>;
      };
      const result = filterCochangePartners(raw, file, top_n);
      return metaContent(result, meta);
    },
  );

  return server;
}
