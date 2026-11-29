import type { Database } from 'better-sqlite3';
import { ingestErrorsFromRows, oldestIngest, type PipelineStateRow } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath, resolveDbPath } from '../dbPath';
import { resolveDefaultRepoName, resolveRepoName } from '../repoName';
import { isHttpOnlyTool } from '../router';
import { openCaravanDb, openTrailDb } from '../sqlite/openDb';
import { all, get, tableExists } from '../sqlite/sqlJsUtil';
import { META_SOURCES, type AsOfSourceKind, type MetaToolName, type ResponseMeta } from './responseMeta';

export interface MetaContext {
  readonly workspacePath?: string;
  /** R3 の対象 repo。省略時はツール本体と同じ規則（resolveRepoName）で解決する */
  readonly repoName?: string;
}

function unavailable(source: AsOfSourceKind, asOfSource: string, detail: string): ResponseMeta {
  return { asOf: null, asOfSource, incomplete: [{ kind: 'as_of_unavailable', source, detail }] };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function readPipelineRows(db: Database): PipelineStateRow[] {
  if (!tableExists(db, 'caravan_pipeline_state')) return [];
  return all<PipelineStateRow>(
    db,
    `SELECT scope, status, COALESCE(last_processed_at, '') AS last_processed_at, COALESCE(error_detail, '') AS error_detail
       FROM caravan_pipeline_state ORDER BY scope`,
  );
}

async function withCaravanDb<T>(ctx: MetaContext, fn: (db: Database) => T): Promise<T> {
  const opened = await openCaravanDb(resolveCaravanDbPath({ workspacePath: ctx.workspacePath }), 'readonly');
  try {
    return fn(opened.db);
  } finally {
    opened.close();
  }
}

async function withTrailDb<T>(ctx: MetaContext, fn: (db: Database) => T): Promise<T> {
  const opened = await openTrailDb(resolveDbPath({ workspacePath: ctx.workspacePath }), 'readonly');
  try {
    return fn(opened.db);
  } finally {
    opened.close();
  }
}

function ingestMeta(db: Database, scopes: readonly string[]): ResponseMeta {
  const rows = readPipelineRows(db);
  const errors = ingestErrorsFromRows(rows, scopes);
  const oldest = oldestIngest(rows, scopes);
  if (oldest === null) {
    const none = unavailable('ingest', scopes.join(','), `no ingest recorded for scopes: ${scopes.join(', ')}`);
    return { ...none, incomplete: [...errors, ...(none.incomplete ?? [])] };
  }
  return errors.length > 0 ? { ...oldest, incomplete: errors } : oldest;
}

/**
 * ツール本体と同じ規則で対象 repo を決める。規則がずれると、本体と別の repo の時点を返すか、
 * 本体は完全なのに meta だけが失敗する（解析済み repo が複数ある既定構成で起きる）。
 */
function resolveToolRepo(tool: MetaToolName, ctx: MetaContext, db: Database): string {
  const opts = { repoName: ctx.repoName, workspacePath: ctx.workspacePath };
  return isHttpOnlyTool(tool) ? resolveDefaultRepoName(opts) : resolveRepoName(opts, db);
}

const REPO_ID_SQL = 'SELECT repo_id FROM activity_repos WHERE repo_name = ?';

function codeGraphMeta(db: Database, tool: MetaToolName, ctx: MetaContext): ResponseMeta {
  const repoName = resolveToolRepo(tool, ctx, db);
  const row = get<{ generated_at: string | null }>(
    db,
    `SELECT generated_at FROM activity_current_code_graphs WHERE repo_id = (${REPO_ID_SQL})`,
    [repoName],
  );
  if (!row?.generated_at) return unavailable('code_graph', 'code_graph', `code graph not analyzed for repo: ${repoName}`);
  return { asOf: row.generated_at, asOfSource: 'code_graph' };
}

function sessionCommitsMeta(db: Database, tool: MetaToolName, ctx: MetaContext): ResponseMeta {
  const repoName = resolveToolRepo(tool, ctx, db);
  const row = get<{ at: string | null }>(
    db,
    `SELECT MAX(committed_at) AS at FROM activity_session_commits WHERE repo_id = (${REPO_ID_SQL}) AND committed_at != ''`,
    [repoName],
  );
  if (!row?.at) return unavailable('session_commits', 'session_commits', `no commits recorded for repo: ${repoName}`);
  return { asOf: row.at, asOfSource: 'session_commits' };
}

function caravanLayoutMeta(db: Database): ResponseMeta {
  const row = tableExists(db, 'caravan_entity_layout')
    ? get<{ at: string | null }>(db, 'SELECT MAX(recorded_at) AS at FROM caravan_entity_layout')
    : undefined;
  if (!row?.at) return unavailable('caravan_layout', 'caravan_layout', 'knowledge-graph layout not computed');
  return { asOf: row.at, asOfSource: 'caravan_layout' };
}

/**
 * ツールの応答に付ける meta を読む（FR-04）。
 *
 * fail-open: 時点は応答本体の補助情報なので、読めなくても応答を止めない。代わりに asOf を null にし、
 * 理由を incomplete に載せる（時点を推測で埋めると、古いデータを新しく見せる方向に誤るため）。
 */
export async function readResponseMeta(tool: MetaToolName, ctx: MetaContext): Promise<ResponseMeta> {
  const source = META_SOURCES[tool];
  try {
    switch (source.kind) {
      case 'ingest':
        return await withCaravanDb(ctx, (db) => ingestMeta(db, source.scopes));
      case 'code_graph':
        return await withTrailDb(ctx, (db) => codeGraphMeta(db, tool, ctx));
      case 'session_commits':
        return await withTrailDb(ctx, (db) => sessionCommitsMeta(db, tool, ctx));
      case 'caravan_layout':
        return await withCaravanDb(ctx, caravanLayoutMeta);
      default: {
        const exhaustive: never = source;
        throw new Error(`Unhandled meta source: ${JSON.stringify(exhaustive)}`);
      }
    }
  } catch (err) {
    const detail = errorMessage(err);
    console.error(`[mcp-trail] response meta unavailable (tool=${tool}, source=${source.kind}): ${detail}`);
    const asOfSource = source.kind === 'ingest' ? source.scopes.join(',') : source.kind;
    return unavailable(source.kind, asOfSource, detail);
  }
}
