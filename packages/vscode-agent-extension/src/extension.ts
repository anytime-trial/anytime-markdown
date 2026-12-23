import * as fs from 'node:fs';
import * as path from 'node:path';

import type { GitActivityRow, WorkSnapshot } from '@anytime-markdown/agent-core';
import {
  AgentStatusClient,
  createWorkSnapshot,
  listWorkSnapshots,
  pruneWorkSnapshots,
  resolveRepoRoot,
  restoreCommand,
} from '@anytime-markdown/agent-core';
import { formatLocalDateTime } from '@anytime-markdown/vscode-common';
import * as vscode from 'vscode';

import { installAirspaceBundle } from './airspace/installAirspaceBundle';
import { registerHandoffSessionCommand } from './commands/handoffSession';
import { registerKillSwitchCommands } from './commands/killSwitch';
import { CodexSessionScanner } from './codex/CodexSessionScanner';
import { setupClaudeHooks } from './hooks/claudeHookSetup';
import { registerDocCheckHook } from './hooks/registerDocCheckHook';
import { SessionTreeItem } from './providers/AgentMappingItem';
import { AgentMappingProvider } from './providers/AgentMappingProvider';
import { AiNoteItem, AiNoteProvider } from './providers/AiNoteProvider';
import {
  type DestructiveOpWatermark,
  selectUnwarned,
  toWatermark,
} from './providers/destructiveOpWatermark';
import { GitActivityItem } from './providers/GitActivityItem';
import { recoveryCommand } from './providers/gitActivityModel';
import { buildSnapshotPickItems } from './providers/workSnapshotPickModel';
import { GitActivityProvider } from './providers/GitActivityProvider';
import {
  WorktreeOwnershipItem,
  WorktreeOwnershipProvider,
} from './providers/WorktreeOwnershipProvider';
import { registerMemoryLayer } from './memory/registerMemoryLayer';
import { latestNotePagePath, nextNotePageNumber } from './notes/notePages';
import { buildNotePageContent } from './notes/noteTemplate';
import { installClaudeMdGuidance } from './skills/claudeMdGuidance';
import { aiNoteSkillPath, installWorkspaceSkills } from './skills/installWorkspaceSkills';
import { ClaudeStatusWatcher } from './status/ClaudeStatusWatcher';
import { ClaudeUsageClient } from './usage/ClaudeUsageClient';
import { ClaudeUsageCoordinator } from './usage/ClaudeUsageCoordinator';
import { AgentLogger } from './utils/AgentLogger';
import {
  AgentStatusWorkerHost,
  resolveWorkerScriptPath,
} from './worker/AgentStatusWorkerHost';
import { normalizeSnapshotIntervalMs, retentionCutoffIso } from './workSnapshotSchedule';

/**
 * anytime-agent.addAiNotePage のコマンド引数。
 * 2.1.1 以前の Anytime Trail 拡張の「Agent Note に出力」が指定する（以後の版は呼び出さない）。
 * 省略時（サイドバーの「ページ追加」）は空ページを作成する。
 */
export interface AddAiNotePageArgs {
  readonly title?: string;
  readonly contextMarkdown?: string;
  readonly imageDataUrl?: string;
}

let agentStatusWorkerHost: AgentStatusWorkerHost | undefined;

const WARNED_GIT_OP_KEY = 'anytimeAgent.lastWarnedGitOp';
/** ID だけを覚えていた旧版のキー。新しいキーに記録が無いときだけ読む。 */
const LEGACY_WARNED_GIT_OP_KEY = 'anytimeAgent.lastWarnedGitActivityId';
const GIT_ACTIVITY_POLL_INTERVAL_MS = 3000;
/** 通知済みの記録が無いウィンドウで、過去の破壊的操作を一斉に警告しないための基準時刻。 */
const WATCH_STARTED_AT = new Date().toISOString();
/**
 * worktree 占有ビューの自動更新の間隔。クレームの生死はプロセスの終了で変わり、ファイルの変更を
 * 伴わないことがあるため、監視ではなく定期更新にする。ビューが見えているときだけ再計算する。
 */
const WORKTREE_OWNERSHIP_REFRESH_INTERVAL_MS = 10_000;

/**
 * ポーリングの多重実行ガード。
 *
 * warnOnDestructiveGitOps は「HTTP 取得 → 通知 → workspaceState へ通知済み ID を書く」の順で、
 * ID の更新が最後にある。HTTP がタイムアウト近くまで遅れると、次のティックが古い ID を読んで
 * 同じ行を再通知し、その true 返却が TreeView の再構築（同期 git 起動）まで巻き込む。
 */
let gitActivityPollInFlight = false;

/** TreeView の行から復元／救出コマンドを引く。**実行はしない。** 出せない行では null。 */
function commandForItem(item: GitActivityItem | undefined): string | null {
  if (item === undefined) return null;
  switch (item.payload.kind) {
    case 'snapshot':
      return restoreCommand(item.payload.snapshot);
    case 'git':
      return recoveryCommand(item.payload.row);
    case 'date':
    case 'error':
      return null;
  }
}

function commandForOwnershipItem(item: WorktreeOwnershipItem | undefined): string | null {
  return item?.worktreeCommand ?? null;
}

/**
 * 一覧の再描画が要るかを見分ける指紋（取得の成否・件数・最大 ID）。行の追加と、保持期間切れの削除の
 * 両方で変わる。成否を含めるのは、取得失敗と 0 件がどちらも空配列で、含めないとワーカーの復旧を
 * 見分けられず、一覧に取得失敗の表示が残るためである。
 */
function gitActivitySignatureOf(result: { readonly rows: readonly GitActivityRow[]; readonly failed: boolean }): string {
  const maxId = result.rows.reduce((max, r) => Math.max(max, r.id), 0);
  return `${result.failed ? 'failed' : 'ok'}:${result.rows.length}:${maxId}`;
}

async function warnOnDestructiveGitOps(
  rows: readonly GitActivityRow[],
  context: vscode.ExtensionContext,
  logger: Pick<typeof AgentLogger, 'warn'>,
  snapshotRepoRoot: string | null,
): Promise<boolean> {
  const lastWarned =
    context.workspaceState.get<DestructiveOpWatermark>(WARNED_GIT_OP_KEY) ??
    context.workspaceState.get<number>(LEGACY_WARNED_GIT_OP_KEY);
  const fresh = selectUnwarned(rows, lastWarned, WATCH_STARTED_AT);
  if (fresh.length === 0) return false;

  // 添え書きはループ不変。ループ内で引くと、未通知の破壊的操作が N 件あるたびに同期の
  // git for-each-ref が N 回走り、拡張ホストをその分ブロックする。
  let hint = '';
  if (snapshotRepoRoot !== null) {
    try {
      const latest = listWorkSnapshots(snapshotRepoRoot)[0];
      hint =
        latest === undefined
          ? ''
          : `（直近スナップショット: ${formatLocalDateTime(latest.createdAt) ?? '時刻不明'} / ${latest.fileCount} files）`;
    } catch (err) {
      // スナップショットの引き当て失敗で警告そのものを落とさない（警告こそが本来の目的）
      logger.warn(
        `[work-snapshot] hint lookup failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
      );
    }
  }

  for (const r of fresh) {
    const who =
      r.attribution === 'claude'
        ? `Claude セッション ${r.sessionId ?? '(不明)'}`
        : r.attribution === 'agent'
          ? `エージェント ${r.agentKind ?? '(不明)'}`
          : '人間（ターミナル / 別 IDE）';
    // push は pre-push フックで記録するため「成否が確定する前」の観測になる（--dry-run や
    // リモート拒否で実際には起きないことがある）。断定せず「試行」と表現する。
    const verb = r.opType === 'push' ? '試行' : '検知';
    const msg = `破壊的な git 操作を${verb}: ${r.opType} - ${r.refName}（実行者: ${who}）`;
    logger.warn(`[git-activity] ${msg} before=${r.beforeSha ?? '-'} after=${r.afterSha ?? '-'}`);
    void vscode.window.showWarningMessage(`${msg}${hint}`);
  }

  await context.workspaceState.update(WARNED_GIT_OP_KEY, toWatermark(fresh));
  return true;
}

/**
 * Claude Code のフックと airspace のバンドルを配置する。失敗しても例外を外へ出さない。
 * settings.json が読み取り専用（dotfiles 管理など）だと書き込みが例外になり、そのまま伝えると
 * activate が途中で止まって、ワーカー・各ビュー・Kill Switch が登録されない。
 */
function registerClaudeIntegration(workspacePath: string, extensionPath: string): void {
  try {
    const registered = setupClaudeHooks(workspacePath);
    AgentLogger.info(
      `Claude hooks setup: ${registered ? 'registered' : 'skipped (.claude not found, or settings.json unreadable / unexpected shape)'}`,
    );
  } catch (err) {
    AgentLogger.error('Claude hooks setup failed', err);
  }
  try {
    installAirspaceBundle(workspacePath, extensionPath, (message) => AgentLogger.info(message));
  } catch (err) {
    AgentLogger.error('airspace bundle install failed', err);
  }
}

/**
 * worktree 占有ビューを、見えている間だけ定期的に更新する。手動更新だけだと、表示は最初に描画した
 * 時点のまま古くなる（「空き」を見て同じ作業ツリーで始めて衝突する）。
 */
function autoRefreshWorktreeOwnership(
  treeView: vscode.TreeView<WorktreeOwnershipItem>,
  provider: WorktreeOwnershipProvider,
): vscode.Disposable[] {
  const timer = setInterval(() => {
    if (treeView.visible) provider.refreshIfIdle();
  }, WORKTREE_OWNERSHIP_REFRESH_INTERVAL_MS);
  timer.unref?.();
  return [
    { dispose: () => clearInterval(timer) },
    treeView.onDidChangeVisibility((e) => {
      if (e.visible) provider.refresh();
    }),
  ];
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  AgentLogger.info('Anytime Agent: activate');

  // === AiNote (Agent Note) === //
  // 格納先はワークスペース直下の .anytime/notes/。ワークスペース未開時のみ
  // globalStorage パスにフォールバックする。
  const workspaceRootForNotes = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const noteStorageDir = workspaceRootForNotes
    ? path.join(workspaceRootForNotes, '.anytime', 'notes')
    : context.globalStorageUri.fsPath;

  const aiNoteProvider = new AiNoteProvider(noteStorageDir);
  const aiNoteTreeView = vscode.window.createTreeView('anytimeAgent.aiNote', {
    treeDataProvider: aiNoteProvider,
  });

  const noteWatcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(noteStorageDir), 'anytime-note-*.md'),
  );
  noteWatcher.onDidCreate(() => aiNoteProvider.refresh());
  noteWatcher.onDidDelete(() => aiNoteProvider.refresh());

  /** ノートファイルをカスタムエディタで開く */
  async function openNoteFile(filePath: string): Promise<void> {
    const uri = vscode.Uri.file(filePath);
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const input = tab.input as { uri?: vscode.Uri } | undefined;
        if (input?.uri?.fsPath === uri.fsPath) {
          await vscode.window.tabGroups.close(tab, true);
        }
      }
    }
    try {
      await vscode.commands.executeCommand('vscode.openWith', uri, 'anytimeMarkdown');
    } catch {
      void vscode.window.showErrorMessage(`ノートファイルを開けませんでした: ${filePath}`);
    }
  }

  // ワークスペースの .claude/skills/ へ同梱スキルを配置する
  if (workspaceRootForNotes) {
    installWorkspaceSkills({
      workspaceRoot: workspaceRootForNotes,
      extensionPath: context.extensionUri.fsPath,
      noteStorageDir,
    });
    registerDocCheckHook(context, workspaceRootForNotes);
    // 開発指示の基本スキルを anytime-dev-cycle にする管理ブロックを CLAUDE.md へ upsert する
    const claudeMdGuidance = vscode.workspace
      .getConfiguration('anytimeAgent')
      .get<boolean>('claudeMdGuidance', true);
    if (claudeMdGuidance) {
      installClaudeMdGuidance({ workspaceRoot: workspaceRootForNotes });
    }
  }

  const openAiNote = vscode.commands.registerCommand(
    'anytime-agent.openAiNote',
    async () => {
      if (!fs.existsSync(noteStorageDir)) {
        fs.mkdirSync(noteStorageDir, { recursive: true });
      }
      const filePath = path.join(noteStorageDir, 'anytime-note-1.md');
      try {
        fs.writeFileSync(filePath, '', { encoding: 'utf-8', flag: 'wx' });
      } catch {
        // EEXIST: 既存ファイルは正常
      }
      aiNoteProvider.refresh();
      await openNoteFile(filePath);
    },
  );

  const openAiNoteSkill = vscode.commands.registerCommand(
    'anytime-agent.openAiNoteSkill',
    async () => {
      if (!workspaceRootForNotes) {
        void vscode.window.showWarningMessage('AI ノートのスキルは、フォルダを開くと使えます。');
        return;
      }
      const skillPath = aiNoteSkillPath(workspaceRootForNotes);
      if (!fs.existsSync(skillPath)) {
        void vscode.window.showWarningMessage(
          `AI ノートのスキルが見つかりません。ウィンドウを再読み込みすると配置されます: ${skillPath}`,
        );
        return;
      }
      await openNoteFile(skillPath);
    },
  );

  const copyAiNotePath = vscode.commands.registerCommand(
    'anytime-agent.copyAiNotePath',
    async () => {
      // 貼り付けて読ませる用途なので、実在するページを指す（最新＝番号が最大のページ）。
      const filePath = latestNotePagePath(noteStorageDir);
      if (filePath === null) {
        void vscode.window.showWarningMessage('コピーできるノートページがまだありません。');
        return;
      }
      await vscode.env.clipboard.writeText(filePath);
      void vscode.window.showInformationMessage(`Copied: ${filePath}`);
    },
  );

  const clearAiNote = vscode.commands.registerCommand(
    'anytime-agent.clearAiNote',
    async () => {
      const answer = await vscode.window.showWarningMessage(
        'すべてのノートページと画像を削除しますか？',
        { modal: true },
        'Delete',
      );
      if (answer !== 'Delete') return;
      if (fs.existsSync(noteStorageDir)) {
        for (const f of fs.readdirSync(noteStorageDir)) {
          if (f.startsWith('anytime-note') && f.endsWith('.md')) {
            fs.rmSync(path.join(noteStorageDir, f));
          }
        }
        const imagesDir = path.join(noteStorageDir, 'images');
        if (fs.existsSync(imagesDir)) {
          fs.rmSync(imagesDir, { recursive: true, force: true });
        }
      }
      aiNoteProvider.refresh();
      void vscode.window.showInformationMessage('ノートをクリアしました。');
    },
  );

  const addAiNotePage = vscode.commands.registerCommand(
    'anytime-agent.addAiNotePage',
    async (args?: AddAiNotePageArgs) => {
      if (!fs.existsSync(noteStorageDir)) {
        fs.mkdirSync(noteStorageDir, { recursive: true });
      }
      const nextNum = nextNotePageNumber(noteStorageDir);
      const fileName = `anytime-note-${nextNum}.md`;
      const filePath = path.join(noteStorageDir, fileName);

      // 引数なし（サイドバーの「ページ追加」）は従来どおり空ページを作成する
      let content = '';
      if (args && (args.title !== undefined || args.contextMarkdown !== undefined || args.imageDataUrl !== undefined)) {
        let imageRelPath: string | undefined;
        if (args.imageDataUrl) {
          try {
            const matched = /^data:image\/png;base64,(.+)$/.exec(args.imageDataUrl);
            if (matched) {
              const imagesDir = path.join(noteStorageDir, 'images');
              fs.mkdirSync(imagesDir, { recursive: true });
              fs.writeFileSync(path.join(imagesDir, `note-${nextNum}-graph.png`), Buffer.from(matched[1], 'base64'));
              imageRelPath = `images/note-${nextNum}-graph.png`;
            }
          } catch (err) {
            // 画像保存失敗はテキストのみのページ作成に縮退する（note-page-export 仕様 §3.4 Fail-open）
            AgentLogger.error('[addAiNotePage] image save failed', err);
          }
        }
        content = buildNotePageContent({
          title: args.title ?? fileName,
          contextMarkdown: args.contextMarkdown ?? '',
          imageRelPath,
          imageAlt: args.title,
          dateIso: new Date().toISOString().slice(0, 10),
        });
      }
      fs.writeFileSync(filePath, content, { encoding: 'utf-8' });
      aiNoteProvider.refresh();
      await openNoteFile(filePath);
    },
  );

  const deleteAiNotePage = vscode.commands.registerCommand(
    'anytime-agent.deleteAiNotePage',
    async (item: AiNoteItem | undefined) => {
      // ツリーの行から呼ぶ前提。キーバインド等で引数なしに呼ばれても落とさない。
      if (item === undefined) {
        void vscode.window.showWarningMessage('削除するノートページを AI ノートの一覧から選んでください。');
        return;
      }
      const answer = await vscode.window.showWarningMessage(
        `"${item.label as string}" を削除しますか？`,
        { modal: true },
        'Delete',
      );
      if (answer !== 'Delete') return;
      if (fs.existsSync(item.filePath)) {
        fs.rmSync(item.filePath);
      }
      aiNoteProvider.refresh();
    },
  );

  const openAiNotePage = vscode.commands.registerCommand(
    'anytime-agent.openAiNotePage',
    async (filePath: string | undefined) => {
      if (typeof filePath !== 'string') return;
      await openNoteFile(filePath);
    },
  );

  context.subscriptions.push(
    aiNoteTreeView,
    noteWatcher,
    openAiNote,
    openAiNoteSkill,
    copyAiNotePath,
    clearAiNote,
    addAiNotePage,
    deleteAiNotePage,
    openAiNotePage,
  );

  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  const workspacePath = workspaceFolder?.uri.fsPath ?? process.cwd();

  // Claude Code hook を ~/.claude/settings.json に自動登録
  if (workspaceFolder) {
    registerClaudeIntegration(workspacePath, context.extensionPath);
  }

  registerMemoryLayer(context);

  // セッション保持期間（Claude worker prune と Codex スキャンの recency 絞り込みで共有）。
  const sessionRetentionDays = vscode.workspace
    .getConfiguration('anytimeAgent')
    .get<number>('sessionRetentionDays', 7);
  const gitActivityRetentionDays = vscode.workspace
    .getConfiguration('anytimeAgent')
    .get<number>('gitActivityRetentionDays', 90);

  // agent-status ワーカーを起動（owner は agent 拡張のみ）。既存ワーカーがいれば接続のみ。
  // SQLite を import するのはこのワーカーバンドルだけ。拡張ホストは HTTP クライアント経由で読む。
  if (workspaceFolder) {
    agentStatusWorkerHost = new AgentStatusWorkerHost({
      workspaceRoot: workspacePath,
      workerScriptPath: resolveWorkerScriptPath(context.extensionPath),
      logger: AgentLogger,
      sessionRetentionDays,
      gitActivityRetentionDays,
    });
    agentStatusWorkerHost.start();
  }

  // Agent Mapping view
  // watcher のデータ源は agent-status ワーカーの HTTP（agent-status.db）。旧 claude-code-status.json は廃止。
  const agentStatusClient = new AgentStatusClient({ workspaceRoot: workspacePath });

  // snapshotRepoRoot は warnOnDestructiveGitOps 呼び出し（下記 gitActivityTimer 内）より前に
  // 宣言する。workspacePath はサブディレクトリの可能性があるため、実際の git リポジトリルートを解決する。
  // フォルダを開いていないウィンドウでは null にする。workspacePath は process.cwd() へ縮退しており、
  // そのまま解決すると、拡張ホストの cwd が属する無関係なリポジトリ（dotfiles 管理のホーム等）へ
  // スナップショットを取り続ける。
  const snapshotRepoRoot = workspaceFolder ? resolveRepoRoot(workspacePath) : null;

  const gitActivityProvider = new GitActivityProvider(agentStatusClient, snapshotRepoRoot);
  const gitActivityTreeView = vscode.window.createTreeView('anytimeAgent.gitActivity', {
    treeDataProvider: gitActivityProvider,
    showCollapseAll: true,
  });
  context.subscriptions.push(gitActivityTreeView);

  const worktreeOwnershipProvider = new WorktreeOwnershipProvider(snapshotRepoRoot);
  const worktreeOwnershipTreeView = vscode.window.createTreeView('anytimeAgent.worktreeOwnership', {
    treeDataProvider: worktreeOwnershipProvider,
  });
  context.subscriptions.push(worktreeOwnershipTreeView);

  // リポジトリが無いウィンドウには、更新する対象が無い。
  if (snapshotRepoRoot !== null) {
    context.subscriptions.push(...autoRefreshWorktreeOwnership(worktreeOwnershipTreeView, worktreeOwnershipProvider));
  }

  let gitActivitySignature: string | null = null;
  const gitActivityTimer = setInterval(() => {
    // フォルダ未オープンのウィンドウには監視する対象が無い。
    if (!workspaceFolder) return;
    // 前回のティックが終わる前に次を走らせない（通知済み ID の更新が最後にあるため、重なると
    // 同じ行を二重通知し、TreeView の再構築まで二重に走る）。
    if (gitActivityPollInFlight) return;
    gitActivityPollInFlight = true;

    void agentStatusClient
      .getGitActivityResult()
      .then(async (result) => {
        const notified = await warnOnDestructiveGitOps(result.rows, context, AgentLogger, snapshotRepoRoot);
        // 通常のコミットなど、警告の対象でない行が増えたときも一覧へ反映する。最初の取得でも更新する
        // （一覧の最初の描画はワーカーの起動前に走ることがあり、そのときの取得失敗の表示を消すため）。
        const signature = gitActivitySignatureOf(result);
        const changed = gitActivitySignature !== signature;
        gitActivitySignature = signature;
        if (notified || changed) gitActivityProvider.refresh();
      })
      .catch((err) => {
        AgentLogger.warn(
          `[git-activity] destructive operation polling failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
        );
      })
      .finally(() => {
        gitActivityPollInFlight = false;
      });
  }, GIT_ACTIVITY_POLL_INTERVAL_MS);
  gitActivityTimer.unref?.();
  context.subscriptions.push({ dispose: () => clearInterval(gitActivityTimer) });

  // === 未コミット作業の非破壊スナップショット === //
  // 作業ツリーにも index にも書き込まない（agent-core の createWorkSnapshot が保証する）。
  // Fail-open: git の失敗はログのみで、拡張の動作は止めない。
  const snapshotIntervalMs = normalizeSnapshotIntervalMs(
    vscode.workspace
      .getConfiguration('anytimeAgent')
      .get<number>('workSnapshotIntervalMinutes', 15),
  );

  const takeWorkSnapshot = (): void => {
    if (snapshotRepoRoot === null) return;
    try {
      const nowIso = new Date().toISOString();
      const result = createWorkSnapshot(snapshotRepoRoot, nowIso);
      if (result.snapshot !== null) {
        AgentLogger.info(
          `[work-snapshot] created ${result.snapshot.ref} (${result.snapshot.fileCount} files)`,
        );
        gitActivityProvider.refresh();
      }
      const retentionDays = vscode.workspace
        .getConfiguration('anytimeAgent')
        .get<number>('workSnapshotRetentionDays', 7);
      const removed = pruneWorkSnapshots(
        snapshotRepoRoot,
        retentionCutoffIso(nowIso, retentionDays),
      );
      if (removed > 0) AgentLogger.info(`[work-snapshot] pruned ${removed} snapshot(s)`);
    } catch (err) {
      AgentLogger.warn(
        `[work-snapshot] snapshot failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
      );
    }
  };

  if (snapshotRepoRoot === null) {
    AgentLogger.info('[work-snapshot] disabled (not a git repository)');
  } else if (snapshotIntervalMs === null) {
    AgentLogger.info('[work-snapshot] disabled by configuration');
  } else {
    takeWorkSnapshot();
    const snapshotTimer = setInterval(takeWorkSnapshot, snapshotIntervalMs);
    snapshotTimer.unref?.();
    context.subscriptions.push({ dispose: () => clearInterval(snapshotTimer) });
    AgentLogger.info(`[work-snapshot] enabled (interval=${snapshotIntervalMs / 60000}min)`);
  }

  const showWorkSnapshots = vscode.commands.registerCommand(
    'anytime-agent.showWorkSnapshots',
    async () => {
      if (snapshotRepoRoot === null) {
        void vscode.window.showWarningMessage('Git リポジトリが開かれていません。');
        return;
      }
      let snapshots: readonly WorkSnapshot[];
      try {
        snapshots = listWorkSnapshots(snapshotRepoRoot);
      } catch (err) {
        AgentLogger.warn(
          `[work-snapshot] list failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
        );
        void vscode.window.showErrorMessage(
          '作業スナップショットの一覧取得に失敗しました。詳細は出力パネルを参照してください。',
        );
        return;
      }
      if (snapshots.length === 0) {
        void vscode.window.showInformationMessage('作業スナップショットはまだありません。');
        return;
      }

      const picked = await vscode.window.showQuickPick(buildSnapshotPickItems(snapshots), {
        title: '作業スナップショット（復元コマンドをコピーします）',
        placeHolder: '復元したい時点を選択',
      });
      if (picked === undefined) return;

      // 復元は作業ツリーを上書きする破壊的操作のため、ここでは実行しない。コマンドを渡すだけに留める。
      const cmd = restoreCommand(picked.snapshot);
      await vscode.env.clipboard.writeText(cmd);
      void vscode.window.showInformationMessage(
        `復元コマンドをコピーしました（実行はしていません）: ${cmd}`,
      );
    },
  );
  context.subscriptions.push(showWorkSnapshots);

  context.subscriptions.push(
    vscode.commands.registerCommand('anytime-agent.gitActivity.refresh', () => {
      gitActivityProvider.refresh();
    }),
    // フィルタのミューテータは provider 側で refresh するため、ここでは呼ばない（二重発火の回避）。
    vscode.commands.registerCommand('anytime-agent.gitActivity.toggleDestructiveOnly', () => {
      gitActivityProvider.toggleDestructiveOnly();
    }),
    vscode.commands.registerCommand('anytime-agent.gitActivity.setAttribution', async () => {
      const picked = await vscode.window.showQuickPick(
        [
          { label: 'すべて', attribution: 'all' as const },
          { label: 'claude', attribution: 'claude' as const },
          { label: 'agent', attribution: 'agent' as const },
          { label: 'human', attribution: 'human' as const },
        ],
        {
          title: 'Git Activity の実行者フィルター',
          placeHolder: '表示する実行者を選択',
        },
      );
      if (picked === undefined) return;
      gitActivityProvider.setAttribution(picked.attribution);
    }),
    vscode.commands.registerCommand('anytime-agent.gitActivity.setDays', async () => {
      const picked = await vscode.window.showQuickPick(
        [
          { label: '7 日', days: 7 },
          { label: '30 日', days: 30 },
          { label: 'すべて', days: null },
        ],
        {
          title: 'Git Activity の期間フィルター',
          placeHolder: '表示する期間を選択',
        },
      );
      if (picked === undefined) return;
      gitActivityProvider.setDays(picked.days);
    }),
    vscode.commands.registerCommand('anytime-agent.gitActivity.copyCommand', async (item: GitActivityItem | undefined) => {
      const cmd = commandForItem(item);
      if (cmd === null) {
        void vscode.window.showWarningMessage('この行から復元できるコマンドはありません。');
        return;
      }
      await vscode.env.clipboard.writeText(cmd);
      void vscode.window.showInformationMessage(
        `コマンドをコピーしました（実行はしていません）: ${cmd}`,
      );
    }),
    vscode.commands.registerCommand('anytime-agent.worktreeOwnership.refresh', () => {
      worktreeOwnershipProvider.refresh();
    }),
    vscode.commands.registerCommand(
      'anytime-agent.worktreeOwnership.copyCommand',
      async (item: WorktreeOwnershipItem | undefined) => {
        const cmd = commandForOwnershipItem(item);
        if (cmd === null) {
          void vscode.window.showWarningMessage('この行からコピーできる worktree コマンドはありません。');
          return;
        }
        await vscode.env.clipboard.writeText(cmd);
        void vscode.window.showInformationMessage(
          `worktree コマンドをコピーしました（実行はしていません）: ${cmd}`,
        );
      },
    ),
  );

  const watcher = new ClaudeStatusWatcher(agentStatusClient);
  // Codex セッションは rollout .jsonl の読み取り専用スキャン（worker DB 非対象）。保持期間は Claude と共有。
  const codexScanner = new CodexSessionScanner({
    retentionDays: sessionRetentionDays,
    logger: (m) => AgentLogger.warn(m),
  });
  // 使用量 API は共有トークンバケットで厳しくレート制限される。globalStorage の共有キャッシュ・TTL・
  // 指数バックオフで再取得の頻度を抑える（排他ロックは持たないため、複数ウィンドウが同時に TTL 切れを
  // 踏めば同時に fetch し得る。既知の上限は ClaudeUsageCoordinator の SHORTCUT を参照）。
  const usageCoordinator = new ClaudeUsageCoordinator({
    cachePath: vscode.Uri.joinPath(context.globalStorageUri, 'claude-usage-cache.json').fsPath,
    client: new ClaudeUsageClient(),
  });
  const mappingProvider = new AgentMappingProvider(
    watcher,
    workspacePath,
    codexScanner,
    context.extensionUri,
    usageCoordinator,
  );
  const mappingTreeView = vscode.window.createTreeView('anytimeAgent.mapping', {
    treeDataProvider: mappingProvider,
    showCollapseAll: true,
  });
  context.subscriptions.push(mappingProvider, mappingTreeView, watcher);
  if (agentStatusWorkerHost) {
    context.subscriptions.push({ dispose: () => agentStatusWorkerHost?.dispose() });
  }
  void vscode.commands.executeCommand('setContext', 'anytimeAgent.mapping.filterActive', false);

  registerHandoffSessionCommand(context);
  registerKillSwitchCommands(context, {
    getWorkspacePath: () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
  });

  context.subscriptions.push(
    vscode.commands.registerCommand('anytime-agent.mapping.refresh', () => {
      mappingProvider.refresh();
    }),
    vscode.commands.registerCommand('anytime-agent.mapping.cleanupStale', () => {
      mappingProvider.cleanupStale();
    }),
    vscode.commands.registerCommand('anytime-agent.mapping.toggleStale', () => {
      mappingProvider.toggleStale();
      void vscode.commands.executeCommand(
        'setContext',
        'anytimeAgent.mapping.filterActive',
        !mappingProvider.showStale,
      );
    }),
    // ツリーの行から呼ぶ前提。キーバインド等で引数なしに呼ばれても落とさない。
    vscode.commands.registerCommand('anytime-agent.mapping.copySessionId', (item: SessionTreeItem | undefined) => {
      const sessionId = item?.session?.sessionId;
      if (!sessionId) return;
      void vscode.env.clipboard.writeText(sessionId);
    }),
    vscode.commands.registerCommand('anytime-agent.mapping.deleteStatusFile', (item: SessionTreeItem | undefined) => {
      const sessionId = item?.session?.sessionId;
      if (!sessionId) return;
      void mappingProvider.deleteSessionFile(sessionId);
    }),
  );

  void path.resolve;
}

export function deactivate(): void {
  // context.subscriptions による dispose とは別に、deactivate でも確実にワーカーを止める。
  agentStatusWorkerHost?.dispose();
  agentStatusWorkerHost = undefined;
  AgentLogger.dispose();
}
