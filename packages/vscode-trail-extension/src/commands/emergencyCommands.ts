// Phase 5 S1 (Emergency Protocol): セーフポイント / 非破壊ロールバックのコマンド群。
//
// - Kill Switch のオン・オフは Agent 拡張のコマンド（anytime-agent.killSwitch）へ移した。
//   遮断フックを配る拡張と同じ所に置かないと、Trail 拡張だけの環境で「停止したのに遮断されない」
//   状態が起きるため。
// - ロールバックは非破壊（`git switch -c recover-<sha>`）。stash → reset --hard は
//   要件定義で却下済み（緊急時ほど誤操作被害が大きい）。未コミットの変更と既存ブランチは残るが、
//   チェックアウト中のブランチとファイルは切り替わる。確認文でそのことを明示する。
// - 記録（activity_safe_points / activity_emergency_log）は daemon の HTTP API へ POST する。ロールバックの
//   理由は聞かない（理由は log.md の `緊急操作` が正本。spec 31.trail/24 FR-JL-11）。
//   daemon 未起動時は主効果（台帳・ブランチ操作）を優先し、記録失敗は警告のみ。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveGitExecutable } from '@anytime-markdown/process-core';

import * as vscode from 'vscode';

import { TrailLogger } from '../utils/TrailLogger';

const execFileAsync = promisify(execFile);

const CREATE_LABEL = 'Create and Switch';
const SWITCH_LABEL = 'Switch';
/** 復旧ブランチ名の接尾辞を探す上限。超えるのは同じセーフポイントから 50 回やり直した場合だけ。 */
const MAX_RECOVERY_BRANCH_SUFFIX = 50;

interface EmergencyCommandDeps {
  getWorkspacePath: () => string | undefined;
  /** このウィンドウが使っている daemon の URL。未接続なら undefined。 */
  getServerUrl: () => string | undefined;
}

interface SafePointDto {
  id: number;
  createdAt: string;
  commitHash: string;
  branch: string;
  worktree: string;
  label: string;
  source: string;
  sessionId: string | null;
}

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync(resolveGitExecutable(), args, { cwd });
  return stdout.trim();
}

interface RecoveryBranch {
  readonly name: string;
  /** false なら、セーフポイントを指す同名のブランチが既にあり、作らずに切り替える。 */
  readonly create: boolean;
}

async function branchTip(name: string, cwd: string): Promise<string | null> {
  try {
    return await git(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], cwd);
  } catch {
    // --quiet の rev-parse は、ブランチが無いとき何も出さずに非 0 で終わる。無いことが期待どおりの経路。
    return null;
  }
}

/** 現在の worktree 以外でチェックアウトされているブランチ名。git はそれらへの switch を拒否する。 */
async function branchesCheckedOutElsewhere(cwd: string): Promise<Set<string>> {
  const here = await git(['rev-parse', '--show-toplevel'], cwd);
  const listing = await git(['worktree', 'list', '--porcelain'], cwd);
  const busy = new Set<string>();
  let worktreePath = '';
  for (const line of listing.split('\n')) {
    if (line.startsWith('worktree ')) {
      worktreePath = line.slice('worktree '.length);
    } else if (line.startsWith('branch refs/heads/') && worktreePath !== here) {
      busy.add(line.slice('branch refs/heads/'.length));
    }
  }
  return busy;
}

/**
 * 切り替え先の復旧ブランチを決める。`git switch -c` は既存の名前を拒否するため、同じセーフポイントへの
 * 2 回目以降は名前を決め直す。
 *
 * - 同名のブランチが無い: その名前で作る。
 * - 同名のブランチがセーフポイントを指している: 作らずにそこへ切り替える。
 * - 同名のブランチが先へ進んでいる: 動かさず、接尾辞を付けた別名で作る（非破壊の原則）。
 * - 同名のブランチを別の worktree が使っている: git が切り替えを拒否するため、別名で作る。
 */
async function resolveRecoveryBranch(commitHash: string, cwd: string): Promise<RecoveryBranch> {
  const base = `recover-${commitHash.slice(0, 8)}`;
  const busy = await branchesCheckedOutElsewhere(cwd);
  for (let n = 1; n <= MAX_RECOVERY_BRANCH_SUFFIX; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    const tip = await branchTip(name, cwd);
    if (tip === null) return { name, create: true };
    if (tip === commitHash && !busy.has(name)) return { name, create: false };
  }
  throw new Error(`too many recovery branches for ${base}`);
}

async function postJson(serverUrl: string | undefined, path: string, body: unknown): Promise<boolean> {
  if (serverUrl === undefined) {
    // 設定ポートへは送らない。別ウィンドウの daemon が使用中だと、記録がその DB に混ざる。
    TrailLogger.warn(`postJson skipped: ${path} (trail daemon is not connected)`);
    return false;
  }
  const url = `${serverUrl}${path}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        // 非 200 は例外にならないため catch に落ちない。ここで残さないとトーストが消えた後に
        // 何も追えなくなる（要件書 §16 の所見 → FR-S5-6）。
        TrailLogger.warn(`postJson rejected: ${url} (HTTP ${res.status})`);
      }
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    TrailLogger.error(`postJson failed: ${url}`, err);
    return false;
  }
}

/**
 * キャンセルされたことを明示する。
 *
 * S1 の実機受け入れ（要件書 §16）で、理由入力を Esc で閉じると通知もログも台帳も残らず
 * 「発動したつもり」の空振りが実際に起きた。緊急停止は「効いていないのに効いたと思う」のが
 * 最悪の失敗なので、キャンセル経路は必ず可視化する（FR-S5-5）。
 */
function notifyCancelled(operation: string): void {
  TrailLogger.info(`[emergency] ${operation} cancelled by user`);
  void vscode.window.showInformationMessage(`${operation} cancelled. Nothing was changed.`);
}

/**
 * イベントだけを記録する。理由は空にする: 理由の正本はタスクの log.md の `緊急操作` で、一覧 API が
 * 発生時刻で突き合わせる（spec 31.trail/24 FR-JL-11）。activity_emergency_log.reason は NOT NULL DEFAULT ''
 * のため、'' を「理由未記入」として読む。セーフポイントのラベルは理由ではないので detail に置く。
 */
async function recordEmergencyEvent(
  serverUrl: string | undefined,
  event: 'rollback_executed',
  detail: Record<string, unknown> = {},
): Promise<void> {
  const ok = await postJson(serverUrl, '/api/trail/emergency-log', {
    occurredAt: new Date().toISOString(),
    event,
    reason: '',
    actor: 'human',
    sessionId: null,
    detailJson: JSON.stringify(detail),
  });
  if (!ok) {
    void vscode.window.showWarningMessage(
      'Emergency log could not be recorded (trail daemon not running). The operation itself has completed.',
    );
  }
}

async function recordSafePointCommand(deps: EmergencyCommandDeps): Promise<void> {
  const wsRoot = deps.getWorkspacePath();
  if (!wsRoot) {
    void vscode.window.showErrorMessage('No workspace folder is open.');
    return;
  }
  const label = await vscode.window.showInputBox({
    prompt: 'Label for this safe point',
    placeHolder: 'e.g. before risky migration',
  });
  if (label === undefined) {
    notifyCancelled('Safe point recording');
    return;
  }

  let commitHash: string;
  let branch: string;
  try {
    commitHash = await git(['rev-parse', 'HEAD'], wsRoot);
    branch = await git(['rev-parse', '--abbrev-ref', 'HEAD'], wsRoot);
  } catch (err) {
    TrailLogger.error('recordSafePoint: git failed', err);
    void vscode.window.showErrorMessage(`Not a git repository: ${wsRoot}`);
    return;
  }
  const ok = await postJson(deps.getServerUrl(), '/api/trail/safe-points', {
    createdAt: new Date().toISOString(),
    commitHash,
    branch: branch === 'HEAD' ? '' : branch,
    worktree: wsRoot,
    label,
    source: 'manual',
    sessionId: null,
  });
  if (ok) {
    void vscode.window.showInformationMessage(
      `Safe point recorded: ${commitHash.slice(0, 8)} (${label})`,
    );
  } else {
    void vscode.window.showErrorMessage(
      'Failed to record safe point (trail daemon not running?).',
    );
  }
}

async function rollbackToSafePointCommand(deps: EmergencyCommandDeps): Promise<void> {
  const wsRoot = deps.getWorkspacePath();
  if (!wsRoot) {
    void vscode.window.showErrorMessage('No workspace folder is open.');
    return;
  }

  let safePoints: SafePointDto[];
  try {
    const serverUrl = deps.getServerUrl();
    if (serverUrl === undefined) throw new Error('trail daemon is not connected');
    const res = await fetch(`${serverUrl}/api/trail/safe-points?limit=50`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    safePoints = ((await res.json()) as { safePoints: SafePointDto[] }).safePoints;
  } catch (err) {
    TrailLogger.error('rollbackToSafePoint: list failed', err);
    void vscode.window.showErrorMessage(
      'Failed to list safe points (trail daemon not running?).',
    );
    return;
  }
  if (safePoints.length === 0) {
    void vscode.window.showInformationMessage('No safe points recorded yet.');
    return;
  }

  const picked = await vscode.window.showQuickPick(
    safePoints.map((p) => ({
      label: `${p.createdAt}  ${p.commitHash.slice(0, 8)}`,
      description: p.branch,
      detail: p.label || (p.source === 'stop_hook' ? '(auto: session end)' : ''),
      point: p,
    })),
    { placeHolder: 'Select a safe point to recover from' },
  );
  if (picked === undefined) {
    notifyCancelled('Rollback');
    return;
  }

  const shortSha = picked.point.commitHash.slice(0, 8);
  let recovery: RecoveryBranch;
  try {
    recovery = await resolveRecoveryBranch(picked.point.commitHash, wsRoot);
  } catch (err) {
    TrailLogger.error('rollbackToSafePoint: could not choose a recovery branch name', err);
    const message = err instanceof Error ? err.message : String(err);
    void vscode.window.showErrorMessage(
      `Could not choose a recovery branch for ${shortSha}: ${message}. Nothing was changed.`,
    );
    return;
  }
  const recoverBranch = recovery.name;
  const confirmLabel = recovery.create ? CREATE_LABEL : SWITCH_LABEL;
  const confirm = await vscode.window.showWarningMessage(
    recovery.create
      ? `Create recovery branch ${recoverBranch} and switch to it?`
      : `Recovery branch ${recoverBranch} already exists at this safe point. Switch to it?`,
    {
      modal: true,
      detail:
        `Files in ${wsRoot} will change to their state at ${shortSha}, for every session that uses this folder. ` +
        'Uncommitted changes are kept; if they conflict, Git refuses to switch and nothing changes. ' +
        'Existing branches and commits are not modified.',
    },
    confirmLabel,
  );
  if (confirm !== confirmLabel) {
    notifyCancelled('Rollback');
    return;
  }

  try {
    // GC 済み・DB にだけ残った sha を切り出そうとして失敗する前に実在検証する（何も変更しない）
    await git(['cat-file', '-e', `${picked.point.commitHash}^{commit}`], wsRoot);
  } catch {
    void vscode.window.showErrorMessage(
      `Commit ${shortSha} no longer exists in this repository.`,
    );
    return;
  }
  // 確認を待つ間に、別のセッションが既存の復旧ブランチを進めていないかを確かめ直す。
  // 進んでいると、切り替え先がセーフポイントでなくなる。
  if (!recovery.create && (await branchTip(recoverBranch, wsRoot)) !== picked.point.commitHash) {
    TrailLogger.warn(`[emergency] rollback aborted: ${recoverBranch} moved during confirmation`);
    void vscode.window.showErrorMessage(
      `Recovery branch ${recoverBranch} moved while waiting for confirmation. Nothing was changed; run the command again.`,
    );
    return;
  }
  try {
    await git(
      recovery.create ? ['switch', '-c', recoverBranch, picked.point.commitHash] : ['switch', recoverBranch],
      wsRoot,
    );
  } catch (err) {
    TrailLogger.error('rollbackToSafePoint: git switch failed', err);
    const message = err instanceof Error ? err.message : String(err);
    void vscode.window.showErrorMessage(
      `Failed to switch to recovery branch ${recoverBranch}: ${message}`,
    );
    return;
  }
  TrailLogger.info(`[emergency] rollback: ${recovery.create ? 'created' : 'reused'} ${recoverBranch} from ${picked.point.commitHash}`);
  await recordEmergencyEvent(deps.getServerUrl(), 'rollback_executed', {
    commitHash: picked.point.commitHash,
    recoverBranch,
    safePointLabel: picked.point.label,
  });
  void vscode.window.showInformationMessage(
    `Switched to recovery branch ${recoverBranch}.`,
  );
}

export function registerEmergencyCommands(
  context: vscode.ExtensionContext,
  deps: EmergencyCommandDeps,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('anytime-trail.recordSafePoint', () => recordSafePointCommand(deps)),
    vscode.commands.registerCommand('anytime-trail.rollbackToSafePoint', () => rollbackToSafePointCommand(deps)),
  );
}
