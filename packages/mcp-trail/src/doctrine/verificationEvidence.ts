/**
 * 受け入れ確認の検証結果（mcp-trail 提案 K6 / FR-41・FR-42）。activity.db の
 * activity_verification_runs（検証実施台帳）から、差分の対象パッケージの記録を読む。
 *
 * 台帳は dirty な作業ツリーで回した検証を「その時の HEAD（親コミット）+ dirty」で記録する。
 * head だけを見ると「検証してからコミットする」通常の流れで空になるため、merge-base と
 * base..head の各コミットの記録を集め、head で clean に pass したものだけを検証済みとする
 * （判定 #136）。get_verification_status が code_state_hash（clean の HEAD）で引くのと違い commit_hash で
 * 引くのは、dirty の記録も参考として出すため。読み取り専用で、台帳を作らない（スキーマ正本は
 * trail-activity の tables.ts）。
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { resolveGitExecutable } from '@anytime-markdown/trail-activity/gitExecutable';
import { resolveDbPath, resolveLedgerWorkspaceRoot } from '../tools/verificationStatus';
import type { GitDiffSummary } from './gitDiffSummary';

const execFileAsync = promisify(execFile);

/** git 実行のタイムアウト。gitDiffSummary と同じ上限 */
const GIT_TIMEOUT_MS = 10_000;

export interface VerificationRow {
  readonly package: string;
  readonly kind: string;
  readonly status: 'pass' | 'fail' | 'error';
  readonly commit_hash: string;
  readonly tree_state: 'clean' | 'dirty';
  readonly started_at: string;
  readonly command: string;
}

export interface VerificationRun {
  readonly package: string;
  readonly kind: string;
  readonly status: VerificationRow['status'];
  readonly commitHash: string;
  readonly treeState: VerificationRow['tree_state'];
  readonly startedAt: string;
  readonly command: string;
  /** 記録のコミットが head と一致する（dirty を含む） */
  readonly atHead: boolean;
  /** head のコミットで、clean な作業ツリーで pass した */
  readonly verifiedAtHead: boolean;
}

export type VerificationUnavailableReason =
  /** 差分を取れていない（include_diff=false・git 失敗）。対象パッケージを決められない */
  | 'diff_unavailable'
  /** 差分に packages/<dir>/ 配下のファイルが無い */
  | 'no_target_packages'
  /** head・merge-base・範囲のコミットを git で解けなかった */
  | 'git_failed'
  | 'no-db'
  | 'no-table'
  | 'read_failed';

export interface VerificationEvidence {
  readonly available: boolean;
  readonly reason: VerificationUnavailableReason | null;
  readonly headSha: string | null;
  readonly mergeBase: string | null;
  readonly packages: readonly string[];
  readonly packagesWithoutRuns: readonly string[];
  readonly runs: readonly VerificationRun[];
}

const PACKAGE_PATH = /^packages\/([^/]+)\//;

/** 差分ファイルの `packages/<dir>/` から対象パッケージを出す（昇順・重複なし） */
export function deriveTargetPackages(diff: Pick<GitDiffSummary, 'available' | 'files'>): string[] {
  if (!diff.available) {
    return [];
  }
  const names = new Set<string>();
  for (const file of diff.files) {
    const match = PACKAGE_PATH.exec(file.path);
    if (match !== null) {
      names.add(match[1]);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * (package, kind) ごとに started_at が最新の 1 件を選ぶ。同時刻は先に来た行を残すため、
 * 呼び出し側は `ORDER BY started_at DESC, id DESC` で渡す（後から記録した方を優先する）。
 */
export function selectLatestRuns(rows: readonly VerificationRow[], headSha: string): VerificationRun[] {
  const latest = new Map<string, VerificationRow>();
  for (const row of rows) {
    const key = JSON.stringify([row.package, row.kind]);
    const previous = latest.get(key);
    if (previous === undefined || row.started_at > previous.started_at) {
      latest.set(key, row);
    }
  }
  return [...latest.values()]
    .sort((a, b) => a.package.localeCompare(b.package) || a.kind.localeCompare(b.kind))
    .map((row) => {
      const atHead = row.commit_hash === headSha;
      return {
        package: row.package,
        kind: row.kind,
        status: row.status,
        commitHash: row.commit_hash,
        treeState: row.tree_state,
        startedAt: row.started_at,
        command: row.command,
        atHead,
        verifiedAtHead: atHead && row.tree_state === 'clean' && row.status === 'pass',
      };
    });
}

interface RevisionRange {
  readonly headSha: string;
  readonly mergeBase: string;
  readonly hashes: readonly string[];
}

async function resolveRevisionRange(cwd: string, baseRef: string, headRef: string): Promise<RevisionRange> {
  const git = async (args: readonly string[]): Promise<string> => {
    const { stdout } = await execFileAsync(resolveGitExecutable(), [...args], { cwd, timeout: GIT_TIMEOUT_MS });
    return stdout.trim();
  };
  // ^{commit} で注釈付きタグをコミットへ剥がす（タグオブジェクトの SHA は台帳の commit_hash と一致しない）。
  // 以降は解決済みの SHA だけを渡し、ref の文字列を git の引数へ再び入れない
  const peel = (ref: string): Promise<string> => git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
  const headSha = await peel(headRef);
  const baseSha = await peel(baseRef);
  const mergeBase = await git(['merge-base', baseSha, headSha]);
  const range = (await git(['rev-list', `${baseSha}..${headSha}`])).split('\n').filter((line) => line !== '');
  return { headSha, mergeBase, hashes: [...new Set([headSha, mergeBase, ...range])] };
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(',');
}

/**
 * 対象パッケージの検証記録を読む。取れない場合は例外にせず reason で返す（受け入れ確認の
 * 他の要素を失わせない）。読み取りの例外だけは onError へ渡し、呼び出し側が incomplete に載せる。
 */
export async function readVerificationEvidence(
  workspacePath: string,
  diff: GitDiffSummary,
  onError: (error: unknown) => void = () => {},
): Promise<VerificationEvidence> {
  const packages = deriveTargetPackages(diff);
  const empty: VerificationEvidence = {
    available: false,
    reason: null,
    headSha: null,
    mergeBase: null,
    packages,
    packagesWithoutRuns: packages,
    runs: [],
  };
  if (!diff.available) {
    return { ...empty, reason: 'diff_unavailable' };
  }
  if (packages.length === 0) {
    return { ...empty, reason: 'no_target_packages' };
  }

  let range: RevisionRange;
  try {
    range = await resolveRevisionRange(workspacePath, diff.baseRef, diff.headRef);
  } catch (error) {
    // 範囲が解けないのは ref の指定誤りが主で、読み取りの失敗ではない。reason で返し、詳細はログに残す
    console.error(
      `[${new Date().toISOString()}] [ERROR] [mcp-trail] get_acceptance_review: git range resolution failed (workspace=${workspacePath}, ${diff.baseRef}..${diff.headRef})`,
      error instanceof Error ? error.stack : error,
    );
    return { ...empty, reason: 'git_failed' };
  }
  const resolved = { ...empty, headSha: range.headSha, mergeBase: range.mergeBase };

  try {
    const dbPath = resolveDbPath(await resolveLedgerWorkspaceRoot(workspacePath));
    if (!existsSync(dbPath)) {
      return { ...resolved, reason: 'no-db' };
    }
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      const table = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'activity_verification_runs'")
        .get();
      if (table === undefined) {
        return { ...resolved, reason: 'no-table' };
      }
      // コミットはパッケージと違い範囲の長さだけ増え、SQL 変数の上限（32766）を超え得るため、
      // IN 句に入れず読んだ後に絞る
      const rows = db
        .prepare(
          `SELECT package, kind, status, commit_hash, tree_state, started_at, command
             FROM activity_verification_runs
            WHERE package IN (${placeholders(packages.length)})
            ORDER BY started_at DESC, id DESC`,
        )
        .all(...packages) as unknown as VerificationRow[];
      const inRange = new Set(range.hashes);
      const runs = selectLatestRuns(
        rows.filter((row) => inRange.has(row.commit_hash)),
        range.headSha,
      );
      const withRuns = new Set(runs.map((run) => run.package));
      return {
        ...resolved,
        available: true,
        runs,
        packagesWithoutRuns: packages.filter((name) => !withRuns.has(name)),
      };
    } finally {
      db.close();
    }
  } catch (error) {
    onError(error);
    return { ...resolved, reason: 'read_failed' };
  }
}
