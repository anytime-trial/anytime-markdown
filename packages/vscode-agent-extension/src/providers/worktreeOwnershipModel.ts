import type { AirspaceClaim } from '@anytime-markdown/agent-core';

export interface WorktreeInfo {
  readonly path: string;
  readonly head: string | null;
  readonly branch: string | null;
  readonly detached: boolean;
  readonly bare: boolean;
}

export type OwnershipRow =
  | {
      readonly worktreePath: string;
      readonly branch: string | null;
      /** 作業ツリーの HEAD のコミット ID。孤立クレームでは null。 */
      readonly head: string | null;
      readonly sessionId: string;
      readonly pid: number;
      readonly editingFile: string | null;
      readonly lastActivityAt: string;
      readonly state: 'occupied';
      readonly orphan: false;
    }
  | {
      readonly worktreePath: string;
      readonly branch: string | null;
      /** 作業ツリーの HEAD のコミット ID。孤立クレームでは null。 */
      readonly head: string | null;
      readonly sessionId: null;
      readonly pid: null;
      readonly editingFile: null;
      readonly lastActivityAt: null;
      readonly state: 'free';
      readonly orphan: false;
    }
  | {
      readonly worktreePath: string;
      readonly branch: string | null;
      /** 作業ツリーの HEAD のコミット ID。孤立クレームでは null。 */
      readonly head: string | null;
      readonly sessionId: string;
      readonly pid: number;
      readonly editingFile: string | null;
      readonly lastActivityAt: string;
      readonly state: 'occupied';
      readonly orphan: true;
    };

/** これ未満の放置は通常の応答待ちと区別できないため表示しない。 */
const IDLE_DISPLAY_THRESHOLD_MS = 30 * 60 * 1000;

/**
 * クレームの最終活動からの経過を表示用文字列にする。解放判定には使わない。
 *
 * `updatedAt` はツール実行フックでしか更新されないため「最終ツール実行時刻」であって
 * 生存時刻ではない。これを TTL 失効に使うと、プロンプトで入力待ちしている正常なセッションの
 * クレームが消え、衝突ゲートが無言で fail-open する。放置の可視化は表示に留める。
 */
export function describeIdleSince(updatedAt: string, nowMs: number): string | null {
  const updatedMs = Date.parse(updatedAt);
  if (Number.isNaN(updatedMs)) return null;

  const elapsedMs = nowMs - updatedMs;
  if (elapsedMs < IDLE_DISPLAY_THRESHOLD_MS) return null;

  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60) return `最終活動 ${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `最終活動 ${hours}時間前`;
  return `最終活動 ${Math.floor(hours / 24)}日前`;
}

function emptyWorktree(): WorktreeInfo {
  return {
    path: '',
    head: null,
    branch: null,
    detached: false,
    bare: false,
  };
}

function finishWorktree(current: WorktreeInfo, worktrees: WorktreeInfo[]): void {
  if (current.path !== '') {
    worktrees.push(current);
  }
}

export function parseWorktreeList(porcelainOutput: string): WorktreeInfo[] {
  const worktrees: WorktreeInfo[] = [];
  let current = emptyWorktree();

  for (const line of porcelainOutput.split(/\r?\n/)) {
    if (line === '') {
      finishWorktree(current, worktrees);
      current = emptyWorktree();
      continue;
    }
    if (line.startsWith('worktree ')) {
      finishWorktree(current, worktrees);
      current = { ...emptyWorktree(), path: line.slice('worktree '.length) };
    } else if (line.startsWith('HEAD ')) {
      current = { ...current, head: line.slice('HEAD '.length) };
    } else if (line.startsWith('branch refs/heads/')) {
      current = { ...current, branch: line.slice('branch refs/heads/'.length) };
    } else if (line === 'detached') {
      current = { ...current, detached: true };
    } else if (line === 'bare') {
      current = { ...current, bare: true };
    }
  }

  finishWorktree(current, worktrees);
  return worktrees;
}

export function buildOwnershipRows(
  worktrees: readonly WorktreeInfo[],
  claims: readonly AirspaceClaim[],
): OwnershipRow[] {
  const matchedClaims = new Set<string>();
  const rows: OwnershipRow[] = [];

  for (const worktree of worktrees) {
    const owners = claims.filter((claim) => claim.worktree === worktree.path);
    if (owners.length === 0) {
      rows.push({
        worktreePath: worktree.path,
        branch: worktree.branch,
        head: worktree.head,
        sessionId: null,
        pid: null,
        editingFile: null,
        lastActivityAt: null,
        state: 'free',
        orphan: false,
      });
      continue;
    }

    for (const owner of owners) {
      matchedClaims.add(owner.sessionId);
      rows.push({
        worktreePath: worktree.path,
        branch: worktree.branch ?? owner.branch,
        head: worktree.head,
        sessionId: owner.sessionId,
        pid: owner.pid,
        editingFile: owner.file === '' ? null : owner.file,
        lastActivityAt: owner.updatedAt,
        state: 'occupied',
        orphan: false,
      });
    }
  }

  for (const claim of claims) {
    if (matchedClaims.has(claim.sessionId)) continue;
    rows.push({
      worktreePath: claim.worktree,
      branch: claim.branch === '' ? null : claim.branch,
      head: null,
      sessionId: claim.sessionId,
      pid: claim.pid,
      editingFile: claim.file === '' ? null : claim.file,
      lastActivityAt: claim.updatedAt,
      state: 'occupied',
      orphan: true,
    });
  }

  return rows;
}

/** コミット ID（SHA-1 は 40 桁、SHA-256 は 64 桁）。16 進数だけなので、どのシェルでも解釈されない。 */
const COMMIT_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/**
 * 隣に worktree を作るコマンドを組み立てる。**実行はしない**（クリップボードへ渡すだけ）。
 *
 * git の ref 名は `;` `$()` `|` バッククォートを許し、孤立クレームではクレームの JSON の値がそのまま来る。
 * 貼り付けた先のシェルで解釈されないよう、名前は安全な文字へ置き換える。引用符で囲む方法は採らない
 * （貼り付け先が bash か PowerShell か cmd.exe か分からず、引用の規則が揃わないため）。
 *
 * 基点はその行の HEAD のコミット ID にする。省くと貼り付けた先の HEAD から枝分かれし、ブランチ名で
 * 書くと日本語や `+` を含む名前を書けず、同名のタグがあると曖昧になる。コミット ID が分からない行
 * （孤立クレーム）では基点を付けない。
 */
export function worktreeAddCommand(branch: string | null, head: string | null): string {
  const sanitized = (branch ?? '').replaceAll(/[^A-Za-z0-9._-]/g, '-').replace(/^[-.]+/, '');
  const name = sanitized === '' ? 'new-work' : `${sanitized}-next`;
  const base = head !== null && COMMIT_ID.test(head) ? ` ${head}` : '';
  return `git worktree add .worktrees/${name} -b ${name}${base}`;
}
