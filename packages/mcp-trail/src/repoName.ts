import * as path from 'node:path';
import type { Database } from 'better-sqlite3';
import { all } from './sqlite/sqlJsUtil';

interface RepoNameOpts {
  repoName?: string;
  workspacePath?: string;
}

function explicitRepoName(opts: RepoNameOpts): string | undefined {
  return opts.repoName || process.env.TRAIL_REPO_NAME || undefined;
}

function workspaceBasename(opts: RepoNameOpts): string {
  return path.basename(opts.workspacePath ?? process.cwd());
}

/**
 * DB を開かずに repo 名を解決する（TrailDataServer 経由の HTTP 経路用）。
 * 優先順位: 引数 → TRAIL_REPO_NAME → workspacePath（無ければ cwd）の basename。
 * HTTP 経路で DB の単一 repo 推定を行わないのは、サーバー稼働中に DB を開くと拡張側の書込と競合し得るため。
 * workspacePath も TRAIL_REPO_NAME も無い構成（cwd の basename が repo 名と異なる worktree 等）では
 * 推定がずれ得る。読み取り系では従来も空文字で 400/404 だったため失敗の範囲は広がらない。
 * 書込系は推測を許さないため requireExplicitRepoName を使う。
 */
export function resolveDefaultRepoName(opts: RepoNameOpts): string {
  return explicitRepoName(opts) ?? workspaceBasename(opts);
}

/**
 * 永続データへ書き込む経路用（HTTP・直書きの両方）。推測（workspace の basename・DB の単一 repo）を許さず、引数か TRAIL_REPO_NAME を要求する。
 * 推測値で書くと、basename が repo 名と食い違う構成で別名の repo へ黙って書き込むため。
 */
export function requireExplicitRepoName(opts: RepoNameOpts): string {
  const explicit = explicitRepoName(opts);
  if (!explicit) {
    throw new Error('repoName is required for write tools (pass repoName or set TRAIL_REPO_NAME)');
  }
  return explicit;
}

export function resolveRepoName(opts: RepoNameOpts, db: Database): string {
  const explicit = explicitRepoName(opts);
  if (explicit) {
    return explicit;
  }

  try {
    // Phase H-3: repo_name は activity_current_code_graphs から撤去済。repos を JOIN して repo_name を引く。
    // 空名 sentinel repo (repo_name = '') は既定 repo として返さないため除外する。
    const rows = all<{ repo_name: string }>(
      db,
      "SELECT DISTINCT r.repo_name FROM activity_current_code_graphs g JOIN activity_repos r USING(repo_id) WHERE r.repo_name != ''",
    );

    if (rows.length === 1) {
      return rows[0].repo_name;
    }

    if (rows.length > 1) {
      const names = rows.map((r) => r.repo_name);
      throw new Error(`Multiple repos found, specify repoName: [${names.join(', ')}]`);
    }
    // 0 件 → 次の候補へ
  } catch (e) {
    // SQLite エラー (テーブル不在) は無視して次の候補へ
    // 独自 Error（Multiple repos）はそのまま再 throw
    if (e instanceof Error && e.message.startsWith('Multiple repos found')) {
      throw e;
    }
  }

  return workspaceBasename(opts);
}
