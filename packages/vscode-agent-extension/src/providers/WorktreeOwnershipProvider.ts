import { execFile } from 'node:child_process';
import { resolveGitExecutable } from '@anytime-markdown/process-core';
import { formatLocalDateTime } from '@anytime-markdown/vscode-common';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import type { AirspaceClaim } from '@anytime-markdown/agent-core';
import { isClaimLive } from '@anytime-markdown/agent-core';
import * as vscode from 'vscode';

import { AgentLogger } from '../utils/AgentLogger';
import {
  buildOwnershipRows,
  describeIdleSince,
  type OwnershipRow,
  parseWorktreeList,
  worktreeAddCommand,
} from './worktreeOwnershipModel';

const execFileAsync = promisify(execFile);
/** git の応答が無いときに、ビューの更新を諦めるまでの時間。 */
const GIT_TIMEOUT_MS = 5000;

type WorktreeOwnershipItemInput =
  | { readonly kind: 'row'; readonly row: OwnershipRow }
  | { readonly kind: 'error'; readonly message: string };

function errorDetail(error: unknown): string {
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAirspaceClaim(value: unknown): value is AirspaceClaim {
  if (!isRecord(value)) return false;
  return (
    typeof value.sessionId === 'string' &&
    typeof value.pid === 'number' &&
    Number.isInteger(value.pid) &&
    typeof value.starttime === 'string' &&
    typeof value.worktree === 'string' &&
    typeof value.branch === 'string' &&
    typeof value.file === 'string' &&
    typeof value.updatedAt === 'string'
  );
}

// 文言は兄弟ビュー（GitActivityItem）に合わせて日本語直書きにする。
// 同じサイドバーに並ぶビューで言語が食い違うと読み手が混乱するため。
function itemLabel(input: WorktreeOwnershipItemInput): string {
  if (input.kind === 'error') return '作業ツリーの占有状況を取得できません';
  if (input.row.orphan) return `孤立クレーム  ${input.row.worktreePath}`;
  const branch = input.row.branch ?? '(detached)';
  return `${input.row.state === 'occupied' ? '占有中' : '空き'}  ${branch}`;
}

function itemDescription(input: WorktreeOwnershipItemInput): string | undefined {
  if (input.kind === 'error') return 'Anytime Agent の出力を確認してください';
  if (input.row.state === 'free') return input.row.worktreePath;
  const base = `pid ${input.row.pid}  ${input.row.sessionId.slice(0, 8)}`;
  const idle = describeIdleSince(input.row.lastActivityAt, Date.now());
  return idle === null ? base : `${base}  ${idle}`;
}

function itemTooltip(row: OwnershipRow): string {
  const lines = [
    `作業ツリー: ${row.worktreePath}`,
    `ブランチ: ${row.branch ?? '(detached)'}`,
    `状態: ${row.state === 'occupied' ? '占有中' : '空き'}`,
  ];
  if (row.sessionId !== null) lines.push(`セッション: ${row.sessionId}`);
  if (row.pid !== null) lines.push(`pid: ${row.pid}`);
  if (row.editingFile !== null) lines.push(`編集中: ${row.editingFile}`);
  if (row.lastActivityAt !== null) {
    // 放置していても解放はしない（クレームの更新はツール実行時のみで、入力待ちの
    // 正常なセッションと区別できないため）。判断材料として経過だけ見せる。
    lines.push(`最終活動: ${formatLocalDateTime(row.lastActivityAt) ?? row.lastActivityAt}`);
  }
  if (row.orphan) lines.push('孤立: このクレームの作業ツリーは git worktree list に存在しない');
  return lines.join('\n');
}

export class WorktreeOwnershipItem extends vscode.TreeItem {
  readonly payload: WorktreeOwnershipItemInput;
  readonly worktreeCommand: string | null;

  constructor(input: WorktreeOwnershipItemInput) {
    super(itemLabel(input), vscode.TreeItemCollapsibleState.None);
    this.payload = input;
    this.description = itemDescription(input);

    if (input.kind === 'error') {
      this.tooltip = input.message;
      this.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('charts.red'));
      this.contextValue = 'worktreeOwnershipError';
      this.worktreeCommand = null;
      return;
    }

    this.tooltip = itemTooltip(input.row);
    this.contextValue = 'worktreeOwnershipRow';
    this.worktreeCommand = worktreeAddCommand(input.row.branch, input.row.head);
    this.iconPath =
      input.row.state === 'occupied'
        ? new vscode.ThemeIcon('lock', new vscode.ThemeColor('charts.yellow'))
        : new vscode.ThemeIcon('unlock');
  }
}

export class WorktreeOwnershipProvider implements vscode.TreeDataProvider<WorktreeOwnershipItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  /** 構築中の件数。定期更新が、前の構築（git の応答待ち）に重ならないようにする。 */
  private _building = 0;
  /** 出力済みの警告。定期更新のたびに同じ行を書き、他のログを埋もれさせないようにする。 */
  private readonly _warned = new Set<string>();

  constructor(private readonly repoRoot: string | null) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  /** 定期更新用。前の構築が終わっていなければ何もしない。 */
  refreshIfIdle(): void {
    if (this._building === 0) this.refresh();
  }

  private _warnOnce(message: string): void {
    if (this._warned.has(message)) return;
    this._warned.add(message);
    AgentLogger.warn(message);
  }

  getTreeItem(element: WorktreeOwnershipItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: WorktreeOwnershipItem): vscode.ProviderResult<WorktreeOwnershipItem[]> {
    if (element !== undefined) return [];
    return this._buildRoot();
  }

  private async _buildRoot(): Promise<WorktreeOwnershipItem[]> {
    const repoRoot = this.repoRoot;
    if (repoRoot === null) {
      const message = '[worktree-ownership] disabled: not a git repository';
      this._warnOnce(message);
      return [new WorktreeOwnershipItem({ kind: 'error', message })];
    }

    this._building += 1;
    try {
      // 同期の git は、応答が遅い環境で拡張ホスト全体を止める。非同期にしてタイムアウトを付ける。
      const [worktreeList, commonDir] = await Promise.all([
        this._git(repoRoot, ['worktree', 'list', '--porcelain']),
        this._resolveGitCommonDir(repoRoot),
      ]);
      const claims = this._loadClaims(commonDir);
      return buildOwnershipRows(parseWorktreeList(worktreeList), claims).map(
        (row) => new WorktreeOwnershipItem({ kind: 'row', row }),
      );
    } catch (error: unknown) {
      const message = `[worktree-ownership] failed to load ownership rows: ${errorDetail(error)}`;
      AgentLogger.warn(message);
      return [new WorktreeOwnershipItem({ kind: 'error', message })];
    } finally {
      this._building -= 1;
    }
  }

  private async _git(repoRoot: string, args: readonly string[]): Promise<string> {
    const { stdout } = await execFileAsync(resolveGitExecutable(), [...args], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
    });
    return stdout;
  }

  private async _resolveGitCommonDir(repoRoot: string): Promise<string> {
    const raw = (await this._git(repoRoot, ['rev-parse', '--git-common-dir'])).trim();
    if (raw === '') {
      throw new Error(`git common dir is empty for ${repoRoot}`);
    }
    return isAbsolute(raw) ? raw : resolve(repoRoot, raw);
  }

  private _loadClaims(commonDir: string): AirspaceClaim[] {
    const claimsDir = join(commonDir, 'anytime', 'claims');
    if (!existsSync(claimsDir)) return [];
    const claims: AirspaceClaim[] = [];

    for (const name of readdirSync(claimsDir)) {
      if (!name.endsWith('.json')) continue;
      const filePath = join(claimsDir, name);
      try {
        const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
        if (isAirspaceClaim(parsed)) {
          if (isClaimLive(parsed)) {
            claims.push(parsed);
          } else {
            this._warnOnce(`[worktree-ownership] ignored stale claim: ${filePath}`);
          }
        } else {
          this._warnOnce(`[worktree-ownership] ignored invalid claim: ${filePath}`);
        }
      } catch (error: unknown) {
        AgentLogger.warn(`[worktree-ownership] failed to read claim ${filePath}: ${errorDetail(error)}`);
      }
    }

    return claims;
  }
}
