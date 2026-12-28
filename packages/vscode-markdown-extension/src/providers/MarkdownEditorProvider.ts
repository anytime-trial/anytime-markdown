import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveLocale } from '@anytime-trial/vscode-common';
import { resolveRepositoryRoot, scanRepository, resolveDocPath } from '../noteGraph/scan';
import { addRelatedEntry, isSafeRelPath } from '../noteGraph/frontmatter';
import { coerceRelationType, type RelationType } from '../noteGraph/relations';
import { buildLinkCandidates } from '../utils/linkCandidates';
import { parseLinkHref } from '../utils/linkHref';
import { planLinkOpen } from '../utils/linkOpenTarget';
import {
  findOpenFileDocument,
  resolveLinkedMdCandidates,
  tokensMatch,
  type LinkedMdToken,
} from '../utils/linkedMdFs';
import { ClaudeLockTracker } from '../claude/ClaudeLockTracker';
import {
  findAgentEditLedger,
  parseAgentEditLedger,
  selectAgentEditTargets,
  type AgentEditTarget,
} from '../utils/agentEditLedger';
import { MarkdownLogger } from '../utils/MarkdownLogger';
import { hostLocale } from '../utils/hostLocale';
import { hostText, type HostTextKey } from '../utils/hostText';
import { CompareTargets, withLineEnding } from './compareTarget';
import { EditorSyncState } from './editorSyncState';
import { readIntactText, UndecodableTextError, type TextCodec } from './intactText';
import { FormattingBaseline, withTrailingNewline } from './formattingBaseline';
import { PanelStateRegistry, type PanelSettings } from './panelStateRegistry';
import { DiffDetectionSkips, isDiffEditorSide, scrollSyncTargets, type TabInfo } from './diffEditorDetection';
import { ExternalChangeNotice } from './externalChangeNotice';
import { buildWebviewCsp } from './webviewCsp';
import { overwriteExistingImageFile, writeNewImageFile } from './imageFileWriter';
import { parseImageDataUrl } from '../utils/imageDataUrl';
import { handleRenderPlantUmlMessage, notifyIfPlantUmlLocalSuppressed, plantUmlWebviewSettings } from '../plantuml/plantUmlHost';

/** Claude editing=false 観測からロック解除を確定するまでの遅延 (ms)。 */
const CLAUDE_UNLOCK_DELAY_MS = 3000;
/**
 * 保存の完了通知が届かない時に、保存中の扱いを打ち切るまでの時間 (ms)。保存の失敗・取り消しは
 * 通知されない。打ち切らないと、以後の外部変更を保存時の整形として扱い続ける。
 */
const SAVE_END_TIMEOUT_MS = 30_000;
const textCodec: TextCodec = {
  readFile: (filePath) => vscode.workspace.fs.readFile(vscode.Uri.file(filePath)),
  decode: (bytes, encoding) => vscode.workspace.decode(bytes, { encoding }),
  encode: (content, encoding) => vscode.workspace.encode(content, { encoding }),
};

/**
 * ファイルを編集するための文書を返す。開いていなければ画面に出さずに開く。
 * 文書を通して書くのは、元の文字コードと改行コードを VS Code に保たせるため。
 */
async function openFileDocument(filePath: string): Promise<vscode.TextDocument> {
  return findOpenFileDocument(vscode.workspace.textDocuments, filePath)
    ?? await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
}

export class MarkdownEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
  public static readonly viewType = 'anytimeMarkdown';

  private static instance: MarkdownEditorProvider | null = null;
  private activePanel: vscode.WebviewPanel | null = null;
  /** 比較モードの右側の出どころ（保存先ファイル、または保存先の無い内容）。 */
  public readonly compareTargets = new CompareTargets<vscode.Uri>();
  public activeDocumentUri: vscode.Uri | null = null;
  public onHeadingsChanged?: (headings: unknown[]) => void;
  public onCommentsChanged?: (comments: unknown[]) => void;
  public onStatusChanged?: (status: { line: number; col: number; charCount: number; lineCount: number; lineEnding: string; encoding: string }) => void;
  public compareModeActive = false;
  /** 差分判定を省く文書（コミットとの比較で開く文書）。 */
  public readonly diffDetectionSkips = new DiffDetectionSkips();
  /** 差分の片側と判定したパネルの URI から、ファイルのパスへの対応。 */
  private readonly diffSidePaths = new Map<string, string>();
  private readonly panelStates = new PanelStateRegistry<vscode.WebviewPanel>();
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private readonly readyPanels = new Set<string>();
  private readonly readyResolvers = new Map<string, Array<() => void>>();

  public static getInstance(): MarkdownEditorProvider | null {
    return MarkdownEditorProvider.instance;
  }

  public postMessageToActivePanel(message: unknown): void {
    this.activePanel?.webview.postMessage(message);
  }

  /** エディタモードを切り替え、webview に通知する */
  public switchMode(mode: string): void {
    const active = this.panelStates.active;
    if (!active) { return; }
    this.updatePanelState(active.uri, { editorMode: mode });
    this.postMessageToActivePanel({ type: 'setMode', mode });
  }

  /** autoReload の状態を切り替え、webview に通知する */
  public toggleAutoReload(): boolean {
    const active = this.panelStates.active;
    if (!active) { return true; }
    const next = !active.autoReload;
    this.updatePanelState(active.uri, { autoReload: next });
    this.postMessageToActivePanel({ type: 'setAutoReload', enabled: next });
    return next;
  }

  private syncActivePanelState(): void {
    const active = this.panelStates.active;
    if (!active) { return; }
    this.activePanel = active.panel;
    this.activeDocumentUri = vscode.Uri.parse(active.uri);
    this.compareModeActive = active.compareModeActive;
    vscode.commands.executeCommand('setContext', 'anytimeMarkdown.autoReload', active.autoReload);
    vscode.commands.executeCommand('setContext', 'anytimeMarkdown.editorMode', active.editorMode);
    vscode.commands.executeCommand('setContext', 'anytimeMarkdown.compareModeActive', active.compareModeActive);
  }

  private updatePanelState(uri: string, settings: Partial<PanelSettings>): void {
    const state = this.panelStates.update(uri, settings);
    // 非表示パネルの通知で、ユーザーが操作しているタブのコンテキストを上書きしない。
    if (state && state === this.panelStates.active) { this.syncActivePanelState(); }
  }

  public waitForReady(uri: vscode.Uri): Promise<void> {
    const key = uri.toString();
    if (this.readyPanels.has(key)) {
      return Promise.resolve();
    }
    return new Promise(resolve => {
      const resolvers = this.readyResolvers.get(key) ?? [];
      resolvers.push(resolve);
      this.readyResolvers.set(key, resolvers);
    });
  }

  public hasPanel(uri: vscode.Uri): boolean {
    return this.panels.has(uri.toString());
  }

  public postMessageToPanel(uri: vscode.Uri, message: unknown): boolean {
    const panel = this.panels.get(uri.toString());
    if (panel) {
      panel.webview.postMessage(message);
      return true;
    }
    return false;
  }

  /**
   * Claude Code 編集ロックのファイル別状態。解除は「対象ファイルのパネル」へ直接配信する
   * （`retainContextWhenHidden` のため非表示パネルにも届く）。アクティブパネル限定だと、
   * 解除確定の瞬間に別ファイルへ切り替えているとバナーが残る不具合があった。
   */
  private readonly claudeLock = new ClaudeLockTracker({
    unlockDelayMs: CLAUDE_UNLOCK_DELAY_MS,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    onLockChange: (filePath, locked) => this.postClaudeLock(filePath, locked),
  });

  /** 指定ファイルのパネルへロック状態を送る（存在しなければ no-op）。 */
  private postClaudeLock(filePath: string, locked: boolean): void {
    const panel = this.panels.get(vscode.Uri.file(filePath).toString());
    panel?.webview.postMessage({ type: 'setTheme', claudeLocked: locked });
  }

  public handleClaudeStatus(editing: boolean, filePath: string): void {
    this.claudeLock.setStatus(editing, filePath);
  }

  public static register(
    context: vscode.ExtensionContext,
    logLine?: (line: string) => void,
  ): vscode.Disposable {
    const provider = new MarkdownEditorProvider(context, logLine);
    MarkdownEditorProvider.instance = provider;
    return vscode.Disposable.from(
      provider,
      vscode.window.registerCustomEditorProvider(
        MarkdownEditorProvider.viewType,
        provider,
        { supportsMultipleEditorsPerDocument: false, webviewOptions: { retainContextWhenHidden: true } }
      ),
    );
  }

  private constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly logLine?: (line: string) => void,
  ) {}

  /** 保留中の Claude 編集ロック解除タイマーを破棄する（register() の Disposable 経路から呼ばれる）。 */
  public dispose(): void {
    this.claudeLock.dispose();
  }

  /** webview のエディタエラーバウンダリから転送された描画エラーを Output へ記録する */
  private handleEditorError(message: { [key: string]: unknown }): void {
    const ts = new Date().toISOString();
    const msg = typeof message.message === 'string' ? message.message : '';
    const stack = typeof message.stack === 'string' ? message.stack : '';
    const componentStack = typeof message.componentStack === 'string' ? message.componentStack : '';
    this.logLine?.(
      `[${ts}] [ERROR] [Editor] ${msg}\n${stack}\nComponent stack:${componentStack}`
    );
  }

  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    const localResourceRoots = [
      vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
      vscode.Uri.joinPath(this.context.extensionUri, 'images'),
    ];

    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (workspaceFolder) {
      localResourceRoots.push(workspaceFolder.uri);
    } else {
      const docDir = vscode.Uri.file(path.dirname(document.uri.fsPath));
      localResourceRoots.push(docDir);
    }

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots,
    };
    webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);

    const docDirUri = vscode.Uri.file(path.dirname(document.uri.fsPath));
    const baseUri = webviewPanel.webview.asWebviewUri(docDirUri).toString();

    const panelKey = document.uri.toString();
    const panelState = this.panelStates.register(panelKey, webviewPanel);
    this.panels.set(panelKey, webviewPanel);
    // ウィンドウ復元では複数のパネルが順に resolve される。最後に resolve したパネルではなく、
    // 表示中のパネルをアクティブにする。アクティブが未定の時は、変化イベントが来ない場合に備えて仮に採る
    if (webviewPanel.active || this.panelStates.active === null) {
      this.panelStates.activate(panelKey);
      this.syncActivePanelState();
    }
    const viewStateSubscription = webviewPanel.onDidChangeViewState(e => {
      if (e.webviewPanel.active) {
        this.panelStates.activate(panelKey);
        this.syncActivePanelState();
      }
    });

    // 省略の指定は resolve で取り出し、このパネルの ready まで保持する。
    const skipDiffDetection = this.diffDetectionSkips.consume(panelKey);

    // 自分の変更と外部の変更を、版番号と内容で見分ける（時刻の窓は使わない。editorSyncState.ts 参照）
    const sync = new EditorSyncState();
    // 自動整形がオフの時に、編集していない箇所の元の表記を残すための控え
    const formatting = new FormattingBaseline();
    const formatOnOpen = (): boolean =>
      vscode.workspace.getConfiguration('anytimeMarkdown').get<boolean>('formatOnOpen', false);
    /** webview へ送る本文の版を進め、整形前の文書として控える。 */
    const nextRevision = (docText: string, sentContent: string = docText): number => {
      const revision = sync.markSentToWebview(docText, sentContent);
      formatting.reset(revision, sentContent);
      return revision;
    };
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    const isLargeFile = () => document.getText().length > 100 * 1024;

    const resolveThemeMode = (): 'light' | 'dark' => {
      const config = vscode.workspace.getConfiguration('anytimeMarkdown');
      const mode = config.get<string>('themeMode', 'auto');
      if (mode === 'light' || mode === 'dark') { return mode; }
      return vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light
        || vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.HighContrastLight
        ? 'light' : 'dark';
    };

    const resolveLanguage = hostLocale;
    const text = (key: HostTextKey, ...args: Array<string | number>): string =>
      hostText(resolveLanguage(), key, ...args);

    const sendTheme = () => {
      if (disposed) { return; }
      webviewPanel.webview.postMessage({
        type: 'setTheme',
        themeMode: resolveThemeMode(),
      });
    };

    const sendSettings = () => {
      if (disposed) { return; }
      notifyIfPlantUmlLocalSuppressed();
      const config = vscode.workspace.getConfiguration('anytimeMarkdown');
      webviewPanel.webview.postMessage({
        type: 'setSettings',
        settings: {
          fontSize: config.get<number>('fontSize', 0),
          measure: config.get<string>('measure', 'standard'),
          language: resolveLanguage(),
          themeMode: resolveThemeMode(),
          themePreset: config.get<string>('themePreset', 'handwritten'),
          ...plantUmlWebviewSettings(),
        },
      });
    };

    const updateWebview = () => {
      if (disposed) { return; }
      webviewPanel.webview.postMessage({
        type: 'setBaseUri',
        baseUri,
      });
      const docText = document.getText();
      const msg: { type: string; content: string; revision: number; compareContent?: string } = {
        type: 'setContent',
        content: docText,
        revision: nextRevision(docText),
      };
      const compareContent = this.compareTargets.for(panelKey).takePendingContent();
      if (compareContent !== null) {
        msg.compareContent = compareContent;
      }
      webviewPanel.webview.postMessage(msg);
    };

    /** 外部変更の内容を webview へ送る。content はディスクから読んだ内容のこともある。 */
    const sendExternalContent = (content: string) => {
      webviewPanel.webview.postMessage({ type: 'setBaseUri', baseUri });
      webviewPanel.webview.postMessage({
        type: 'setContent',
        content,
        revision: nextRevision(document.getText(), content),
        agentEdits: collectAgentEdits(),
      });
    };

    const isThisDocument = (d: vscode.TextDocument) => d.uri.toString() === document.uri.toString();

    const docChangeSubscription = vscode.workspace.onDidChangeTextDocument((e) => {
      if (!isThisDocument(e.document) || e.contentChanges.length === 0) { return; }
      // Undo/Redo はこの文書に対するユーザー操作の結果なので通知なしで反映する
      const isUndoRedo = e.reason === vscode.TextDocumentChangeReason.Undo
        || e.reason === vscode.TextDocumentChangeReason.Redo;
      if (sync.classifyDocumentChange(document.getText(), isUndoRedo) === 'synced') { return; }
      if (isUndoRedo) {
        updateWebview();
      } else {
        showExternalChangeNotification(document.getText());
      }
    });

    // 保存時の整形（formatOnSave など）は保存の中で文書を変える。保存の始まりと終わりで挟み、
    // 外部変更と取り違えない。
    let saveEndTimer: ReturnType<typeof setTimeout> | undefined;
    const willSaveSubscription = vscode.workspace.onWillSaveTextDocument((e) => {
      if (!isThisDocument(e.document)) { return; }
      sync.beginSave();
      if (saveEndTimer) { clearTimeout(saveEndTimer); }
      saveEndTimer = setTimeout(() => finishSave(), SAVE_END_TIMEOUT_MS);
    });
    /** 保存の終わり（失敗を含む）。完了通知、保存を呼んだ側、打ち切りのタイマーから呼ぶ。 */
    const finishSave = () => {
      if (saveEndTimer) {
        clearTimeout(saveEndTimer);
        saveEndTimer = undefined;
      }
      // 整形後の本文を送り直すのは自動再読込の時だけ。webview には未送信の入力がありうるので、
      // 再読込を切っているパネルの本文を黙って置き換えない
      if (sync.endSave(document.getText()) === 'reformatted' && panelState.autoReload) { updateWebview(); }
    };

    // 自分の保存の全文を覚え、遅れて届くウォッチャー通知を外部変更と取り違えないようにする
    const saveSubscription = vscode.workspace.onDidSaveTextDocument((d) => {
      if (!isThisDocument(d)) { return; }
      sync.markSaved(d.getText());
      finishSave();
    });

    // AI 編集台帳（mcp-markdown の agent-edits.jsonl）の照合。開いた時刻より後の
    // mcp-markdown 経由の書込を、再読込時に識別表示の対象として webview へ渡す（共用 UI 優先 3）
    let agentEditsSince = new Date().toISOString();
    const collectAgentEdits = (): AgentEditTarget[] => {
      try {
        const ledger = findAgentEditLedger(document.uri.fsPath, (candidate) => fs.existsSync(candidate));
        if (ledger === null) { return []; }
        const entries = parseAgentEditLedger(fs.readFileSync(ledger.ledgerPath, 'utf8'));
        const selected = selectAgentEditTargets(entries, {
          rootDir: ledger.rootDir,
          documentFsPath: document.uri.fsPath,
          since: agentEditsSince,
        });
        if (selected.latestAt !== null) { agentEditsSince = selected.latestAt; }
        return selected.targets;
      } catch (err) {
        // 台帳の障害で外部変更の反映を止めない
        MarkdownLogger.error(`collectAgentEdits: failed to read ledger for ${document.uri.fsPath}`, err);
        return [];
      }
    };

    // 外部変更検知（Claude Code、git 操作、他のエディタなど）
    const externalNotice = new ExternalChangeNotice();
    const showExternalChangeNotification = (content: string) => {
      if (disposed) { return; }
      // 反映待ちの編集があれば黙って捨てず、どちらを残すかを選ばせる
      const pendingEdit = sync.takePendingContent();
      if (pendingEdit !== null) {
        if (debounceTimer) {
          clearTimeout(debounceTimer);
          debounceTimer = undefined;
        }
        promptConflict(pendingEdit, () => sendExternalContent(content));
        return;
      }
      // 自動再読み込みモード: 通知なしで即座にコンテンツを更新
      if (panelState.autoReload) {
        sendExternalContent(content);
        return;
      }
      // 通知の表示中に届いた変更は、通知を増やさずに内容だけを差し替える
      if (!externalNotice.offer(content)) { return; }
      const fileName = path.basename(document.uri.fsPath);
      const locale = resolveLanguage();
      const reloadLabel = hostText(locale, 'reload');
      vscode.window.showInformationMessage(
        hostText(locale, 'externalChange', fileName),
        reloadLabel,
      ).then((selection) => {
        const latest = externalNotice.close();
        if (selection === reloadLabel && !disposed && latest !== null) {
          sendExternalContent(latest);
        }
      });
    };

    const fileWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(document.uri.fsPath)), path.basename(document.uri.fsPath))
    );
    // 監視とポーリングの両方から呼ばれ、読み込みは完了順が前後しうる。後から始めた確認がある時は、
    // 先の結果（古い内容）を捨てる
    let diskCheckGeneration = 0;
    const checkDiskContent = async () => {
      if (disposed) { return; }
      diskCheckGeneration += 1;
      const generation = diskCheckGeneration;
      try {
        const bytes = await vscode.workspace.fs.readFile(document.uri);
        // 文書と同じエンコーディングで復号する。UTF-8 に決め打ちすると、Shift_JIS などの文書で
        // 自分の保存が外部変更に見え、文字化けした内容を読み込む
        const diskContent = await vscode.workspace.decode(bytes, { encoding: document.encoding });
        if (generation !== diskCheckGeneration) { return; }
        if (diskContent === document.getText()) { return; }
        // 自分の保存の通知が、次の編集の反映後に遅れて届いた（文書は先へ進んでいる）
        if (sync.isOwnSave(diskContent)) { return; }
        showExternalChangeNotification(diskContent);
      } catch (err) {
        MarkdownLogger.error(`checkDiskContent: failed to read ${document.uri.fsPath}`, err);
      }
    };
    fileWatcher.onDidChange(checkDiskContent);
    // アトミック書き込み（一時ファイル→リネーム）対応
    fileWatcher.onDidCreate(checkDiskContent);

    // フォールバック: FileSystemWatcher がイベントを取りこぼす環境（WSL2 等）向け
    // mtime ベースのポーリングで外部変更を検知
    let lastMtime = 0;
    const pollInterval = setInterval(async () => {
      if (disposed) { return; }
      try {
        const stat = await vscode.workspace.fs.stat(document.uri);
        if (lastMtime === 0) {
          lastMtime = stat.mtime;
          return;
        }
        if (stat.mtime === lastMtime) { return; }
        lastMtime = stat.mtime;
        await checkDiskContent();
      } catch (err) {
        MarkdownLogger.error(`pollInterval: failed to stat ${document.uri.fsPath}`, err);
      }
    }, 3000);

    const configChangeSubscription = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('anytimeMarkdown')) {
        sendSettings();
      }
    });
    // 制限モードではローカル描画を無効にしているため、信頼された時点で描画方式を送り直す。
    const trustGrantSubscription = vscode.workspace.onDidGrantWorkspaceTrust(() => {
      sendSettings();
    });

    const themeChangeSubscription = vscode.window.onDidChangeActiveColorTheme(() => {
      sendTheme();
    });

    // --- Message handler context shared by all handlers ---
    interface MessageHandlerContext {
      webviewPanel: vscode.WebviewPanel;
      document: vscode.TextDocument;
      baseUri: string;
      updateWebview: () => void;
      sendSettings: () => void;
      sendTheme: () => void;
      isLargeFile: () => boolean;
      getDisposed: () => boolean;
    }

    const ctx: MessageHandlerContext = {
      webviewPanel,
      document,
      baseUri,
      updateWebview,
      sendSettings,
      sendTheme,
      isLargeFile,
      getDisposed: () => disposed,
    };

    const handleReady = (message: Record<string, unknown>) => {
      ctx.updateWebview();
      ctx.sendSettings();
      ctx.sendTheme();
      // ロック中ファイルを開いた/再読込した直後に現在のロック状態を反映する
      // （sendTheme は claudeLocked を載せないため、ここで明示同期する）。
      ctx.webviewPanel.webview.postMessage({
        type: 'setTheme',
        claudeLocked: this.claudeLock.isLocked(ctx.document.uri.fsPath),
      });
      // resolve 時点ではタブ一覧に新しい通常タブがまだ載っていない場合がある。
      const isDiffView = !skipDiffDetection && isDiffEditorSide(
        vscode.window.tabGroups.all.flatMap(group => group.tabs.map((tab): TabInfo => {
          const input = tab.input;
          return input instanceof vscode.TabInputCustom
            ? { kind: 'custom', uri: input.uri.toString(), viewType: input.viewType }
            : { kind: 'other' };
        })),
        panelKey,
        MarkdownEditorProvider.viewType,
      );
      if (isDiffView) {
        // 他のパネルへは送らない。通常のタブのエディタまでランディングに置き換わる
        this.diffSidePaths.set(panelKey, ctx.document.uri.path);
        ctx.webviewPanel.webview.postMessage({ type: 'setLanding', landing: true });
      }
      const key = ctx.document.uri.toString();
      this.readyPanels.add(key);
      const resolvers = this.readyResolvers.get(key);
      if (resolvers) {
        this.readyResolvers.delete(key);
        resolvers.forEach(r => r());
      }
    };

    const handleScrollChanged = (message: Record<string, unknown>) => {
      const ratio = (message as { type: string; ratio: number }).ratio;
      for (const uri of scrollSyncTargets(panelKey, this.diffSidePaths)) {
        this.panels.get(uri)?.webview.postMessage({ type: 'syncScroll', ratio });
      }
    };

    const handleCompareModeChanged = (message: Record<string, unknown>) => {
      this.updatePanelState(panelKey, { compareModeActive: !!message.active });
      if (!message.active) { this.compareTargets.for(panelKey).clearSaveDestination(); }
    };

    /** 右側がドロップやファイル選択で別の内容に差し替わった。前の保存先はもう右側の出どころではない。 */
    const handleCompareFileReplaced = () => {
      this.compareTargets.for(panelKey).clearSaveDestination();
    };

    const handleHeadingsChanged = (message: Record<string, unknown>) => {
      if (message.headings) { this.onHeadingsChanged?.(message.headings as unknown[]); }
    };

    const handleCommentsChanged = (message: Record<string, unknown>) => {
      if (message.comments) { this.onCommentsChanged?.(message.comments as unknown[]); }
    };

    const handleStatusChanged = (message: Record<string, unknown>) => {
      if (!message.status) { return; }
      const status = message.status as { line: number; col: number; charCount: number; lineCount: number; lineEnding: string; encoding: string };
      // webview は改行を LF で扱うので、改行コードは文書から取る。
      const lineEnding = ctx.document.eol === vscode.EndOfLine.CRLF ? 'CRLF' : 'LF';
      this.onStatusChanged?.({ ...status, lineEnding });
    };

    const handleSaveCompareFile = async (message: Record<string, unknown>) => {
      const compareTarget = this.compareTargets.for(panelKey);
      const destination = compareTarget.getSaveDestination();
      const encoding = compareTarget.getSaveEncoding();
      if (destination === null) {
        vscode.window.showInformationMessage(text('compareNoDestination'));
        return;
      }
      if (typeof message.content === 'string') {
        try {
          // 読み込んだ時のエンコーディングで書く。保存先の設定から推すと、設定と違うエンコーディングの
          // ファイル（BOM 付き UTF-16 など）が保存で変わる
          const content = withLineEnding(message.content, compareTarget.getSaveEol());
          const bytes = encoding === null
            ? await vscode.workspace.encode(content, { uri: destination })
            : await vscode.workspace.encode(content, { encoding });
          await vscode.workspace.fs.writeFile(destination, bytes);
        } catch (err) {
          vscode.window.showErrorMessage(text('compareSaveFailed', err instanceof Error ? err.message : String(err)));
        }
      }
    };

    let conflictPromptVisible = false;

    /** 反映待ちの外部変更と webview の編集が競合した。どちらを残すかをユーザーに選ばせる。 */
    const promptConflict = (content: string, reload: () => void = ctx.updateWebview) => {
      if (conflictPromptVisible) {
        sync.requeue(content);
        return;
      }
      const fileName = path.basename(ctx.document.uri.fsPath);
      if (ctx.getDisposed()) {
        // パネルを閉じた後は選び直す画面が無い。外部変更を残し、編集を保存しなかったことを知らせる
        MarkdownLogger.warn(`contentChanged: dropped an edit that conflicts with an external change on close: ${ctx.document.uri.fsPath}`);
        vscode.window.showWarningMessage(text('conflictOnClose', fileName));
        return;
      }
      conflictPromptVisible = true;
      const locale = resolveLanguage();
      const overwriteLabel = hostText(locale, 'overwrite');
      const reloadLabel = hostText(locale, 'reload');
      vscode.window.showWarningMessage(
        hostText(locale, 'saveConflict', fileName),
        overwriteLabel,
        reloadLabel,
      ).then((selection) => {
        conflictPromptVisible = false;
        if (selection === overwriteLabel) {
          sync.acceptDocument(ctx.document.getText());
          sync.requeue(content);
          void flushPendingEdit();
        } else if (selection === reloadLabel && !ctx.getDisposed()) {
          reload();
        } else {
          // 閉じた場合は選び直せるように保留へ戻す（次の編集が届けば新しい方が優先される）
          sync.requeue(content);
        }
      });
    };

    /** 保留中の webview の編集を文書へ反映して保存する。パネルを閉じた後も呼ばれる（最後の編集を残すため）。 */
    const flushPendingEdit = async () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      // getText() はバッファ全体をコピーするため、同一同期コンテキストで1回だけ取得し再利用する
      const currentText = ctx.document.getText();
      const decision = sync.takeApply(currentText);
      if (decision.kind === 'noop') { return; }
      if (decision.kind === 'conflict') {
        promptConflict(decision.content);
        return;
      }
      const edit = new vscode.WorkspaceEdit();
      const fullRange = new vscode.Range(
        ctx.document.positionAt(0),
        ctx.document.positionAt(currentText.length)
      );
      edit.replace(ctx.document.uri, fullRange, decision.content);
      try {
        const success = await vscode.workspace.applyEdit(edit);
        if (!success) {
          sync.markApplyFailed();
          vscode.window.showWarningMessage(text('applyEditFailed'));
          return;
        }
        sync.markApplied(ctx.document.getText());
        if (!this.claudeLock.isLocked(ctx.document.uri.fsPath)) {
          try {
            await ctx.document.save();
          } finally {
            finishSave();
          }
        }
      } catch (err) {
        sync.markApplyFailed();
        vscode.window.showErrorMessage(text('saveChangesFailed', err instanceof Error ? err.message : String(err)));
      }
    };

    const handleContentChanged = (message: Record<string, unknown>) => {
      if (typeof message.content !== 'string' || typeof message.baseRevision !== 'number') {
        MarkdownLogger.warn(`contentChanged: ignored a message without content or baseRevision: ${ctx.document.uri.fsPath}`);
        return;
      }
      let newContent = withTrailingNewline(message.content);
      const userEdit = message.userEdit === true;
      if (userEdit) {
        newContent = formatting.resolveEdit(newContent, message.baseRevision, formatOnOpen(), message.sourceMode === true);
      }
      const decision = sync.receiveWebviewContent(
        { content: newContent, baseRevision: message.baseRevision, userEdit },
        ctx.document.getText(),
      );
      if (decision.kind === 'normalization') {
        // 読込時の正規化（操作の無い変更）は文書へ書かない。自動整形がオンなら、次の編集の保存で入る
        if (decision.first && formatOnOpen()) {
          const fileName = path.basename(ctx.document.uri.fsPath);
          vscode.window.showInformationMessage(text('formattingPending', fileName));
        }
        return;
      }
      if (decision.kind === 'stale') {
        // 外部変更を送った後に届いた、それより前の内容に基づく編集。webview は送った内容で置き換わる
        MarkdownLogger.info(`contentChanged: dropped an edit made on an older revision: ${ctx.document.uri.fsPath}`);
        return;
      }
      if (decision.kind !== 'schedule') { return; }

      if (debounceTimer) { clearTimeout(debounceTimer); }
      const delay = ctx.isLargeFile() ? 800 : 300;
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined;
        void flushPendingEdit();
      }, delay);
    };

    /** エディタが本文を読み込んだ（ソースモードの本文を読み直した）直後の、整形だけが入った本文を控える。 */
    const handleFormattingBaseline = (message: Record<string, unknown>) => {
      if (typeof message.content !== 'string' || typeof message.baseRevision !== 'number') {
        MarkdownLogger.warn(`formattingBaseline: ignored a message without content or baseRevision: ${ctx.document.uri.fsPath}`);
        return;
      }
      const source = typeof message.source === 'string' ? message.source : undefined;
      formatting.setBaseline(message.content, message.baseRevision, source);
    };

    const handleWriteClipboard = async (message: Record<string, unknown>) => {
      const text = typeof message.text === 'string' ? message.text : '';
      await vscode.env.clipboard.writeText(text);
    };

    const handleReadClipboard = async () => {
      const text = await vscode.env.clipboard.readText();
      ctx.webviewPanel.webview.postMessage({ type: 'pasteMarkdown', text });
    };

    const handleReadClipboardForCodeBlock = async () => {
      const cbText = await vscode.env.clipboard.readText();
      ctx.webviewPanel.webview.postMessage({ type: 'pasteCodeBlock', text: cbText });
    };

    const handleSaveClipboardImage = (message: Record<string, unknown>) => {
      const imgData = typeof message.dataUrl === 'string' ? message.dataUrl : '';
      const imgFileName = typeof message.fileName === 'string' ? message.fileName : '';
      // 保存結果(imageSaved)を発信元ノードに紐付けるための任意 ID（GIF ノード等が使用）
      const requestId = typeof message.requestId === 'string' ? message.requestId : undefined;
      if (!imgData || !imgFileName) return;
      if (imgFileName.includes('/') || imgFileName.includes('\\') || imgFileName.startsWith('.')) {
        vscode.window.showErrorMessage(text('invalidFilename'));
        return;
      }
      const docDir = path.dirname(ctx.document.uri.fsPath);
      const imagesDir = path.join(docDir, 'images');
      try {
        if (!fs.existsSync(imagesDir)) {
          fs.mkdirSync(imagesDir, { recursive: true });
        }
        const parsed = parseImageDataUrl(imgData);
        if (!parsed) {
          vscode.window.showErrorMessage(text('invalidImageData'));
          return;
        }
        const buffer = Buffer.from(parsed.base64, 'base64');
        const filePath = path.join(imagesDir, imgFileName);
        if (!filePath.startsWith(imagesDir + path.sep) && filePath !== imagesDir) {
          vscode.window.showErrorMessage(text('pathTraversal'));
          return;
        }
        const savedName = writeNewImageFile(imagesDir, imgFileName, buffer);
        const relativePath = `images/${savedName}`;
        const webviewUri = ctx.webviewPanel.webview.asWebviewUri(vscode.Uri.file(path.join(imagesDir, savedName))).toString();
        ctx.webviewPanel.webview.postMessage({ type: 'imageSaved', path: relativePath, webviewUri, requestId });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(text('imageSaveFailed', msg));
      }
    };

    const handleDownloadImage = async (message: Record<string, unknown>) => {
      const url = typeof message.url === 'string' ? message.url : '';
      if (!url) return;

      const docDir = path.dirname(ctx.document.uri.fsPath);
      const imagesDir = path.join(docDir, 'images');

      // data:image URL の場合: base64 をデコードしてローカル保存
      if (url.startsWith('data:')) {
        const parsedImage = parseImageDataUrl(url);
        if (!parsedImage) {
          vscode.window.showErrorMessage(text('invalidImageData'));
          return;
        }
        try {
          if (!fs.existsSync(imagesDir)) {
            fs.mkdirSync(imagesDir, { recursive: true });
          }
          const ext = parsedImage.extension;
          const buffer = Buffer.from(parsedImage.base64, 'base64');
          if (buffer.byteLength > 10 * 1024 * 1024) return;
          const now = new Date();
          const ts = [
            now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'),
            String(now.getDate()).padStart(2, '0'), '-',
            String(now.getHours()).padStart(2, '0'), String(now.getMinutes()).padStart(2, '0'),
            String(now.getSeconds()).padStart(2, '0'),
          ].join('');
          const fileName = `dl-${ts}.${ext}`;
          const savedName = writeNewImageFile(imagesDir, fileName, buffer);
          ctx.webviewPanel.webview.postMessage({
            type: 'imageDownloaded', originalUrl: url, localPath: `images/${savedName}`,
          });
        } catch (err) {
          MarkdownLogger.error(`handleDownloadImage: failed to save data URL image for ${ctx.document.uri.fsPath}`, err);
        }
        return;
      }

      // スキーム検証: https / http のみ許可
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return;
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;

      try {
        const { fetchRemoteImage } = await import('./embedFetchHelpers.js');
        const image = await fetchRemoteImage(url);
        if (!image) return;
        const now = new Date();
        const ts = [
          now.getFullYear(),
          String(now.getMonth() + 1).padStart(2, '0'),
          String(now.getDate()).padStart(2, '0'),
          '-',
          String(now.getHours()).padStart(2, '0'),
          String(now.getMinutes()).padStart(2, '0'),
          String(now.getSeconds()).padStart(2, '0'),
        ].join('');
        const fileName = `dl-${ts}.${image.ext}`;
        const filePath = path.join(imagesDir, fileName);

        // パス走査防止: 解決後のパスが imagesDir 内であることを検証
        if (!path.resolve(filePath).startsWith(path.resolve(imagesDir))) return;

        fs.mkdirSync(imagesDir, { recursive: true });
        const savedName = writeNewImageFile(imagesDir, fileName, image.data);

        const relativePath = `images/${savedName}`;
        ctx.webviewPanel.webview.postMessage({
          type: 'imageDownloaded',
          originalUrl: url,
          localPath: relativePath,
        });
      } catch (err) {
        MarkdownLogger.error(`handleDownloadImage: failed to download ${url}`, err);
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(text('imageDownloadFailed', msg));
      }
    };

    const handleOverwriteImage = (message: Record<string, unknown>) => {
      const imgPath = typeof message.path === 'string' ? message.path : '';
      const imgDataUrl = typeof message.dataUrl === 'string' ? message.dataUrl : '';
      if (!imgPath || !imgDataUrl) return;
      try {
        const parsed = parseImageDataUrl(imgDataUrl);
        if (!parsed) {
          vscode.window.showErrorMessage(text('invalidImageData'));
          return;
        }
        const buffer = Buffer.from(parsed.base64, 'base64');
        overwriteExistingImageFile(path.dirname(ctx.document.uri.fsPath), imgPath, buffer);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(text('imageOverwriteFailed', msg));
      }
    };

    /**
     * リンクの解決と脱出判定の基準。文書が属するワークスペースフォルダを使う。
     * 先頭のフォルダに決め打ちすると、マルチルートの 2 番目以降の文書でリンクを解決できない。
     */
    const documentWorkspaceRoot = (): string | undefined =>
      vscode.workspace.getWorkspaceFolder(ctx.document.uri)?.uri.fsPath;

    const tryOpenCandidate = async (candidate: string, line: number | null, anchor: string | null): Promise<boolean> => {
      const uri = vscode.Uri.file(candidate);
      const plan = planLinkOpen(candidate, line);
      try {
        if (plan.kind === 'customEditor') {
          // md は Anytime Markdown カスタムエディタ（WYSIWYG）で開く。
          await vscode.commands.executeCommand('vscode.openWith', uri, plan.viewType);
          if (anchor) {
            // 開いた後の準備完了を待ってから見出しへ送る。リンクを開く処理そのものは準備完了を待たない
            void this.waitForReady(uri).then(() => {
              this.postMessageToPanel(uri, { type: 'scrollToAnchor', slug: anchor });
            });
          }
        } else if (plan.kind === 'textEditorAtLine') {
          const doc = await vscode.workspace.openTextDocument(uri);
          await vscode.window.showTextDocument(doc, { selection: new vscode.Range(plan.line, 0, plan.line, 0) });
        } else {
          await vscode.commands.executeCommand('vscode.open', uri);
        }
        return true;
      } catch {
        return false;
      }
    };

    const handleOpenLink = async (message: Record<string, unknown>) => {
      const rawHref = (message as { type: string; href?: string }).href;
      if (typeof rawHref !== 'string') return;
      const { path: filePath, line, anchor } = parseLinkHref(rawHref);
      const docDir = path.dirname(ctx.document.uri.fsPath);
      const workspaceRoot = documentWorkspaceRoot();
      const candidates = buildLinkCandidates(filePath, docDir, workspaceRoot);
      if (!candidates) {
        vscode.window.showWarningMessage(text('invalidFilePath', filePath));
        return;
      }
      let opened = false;
      for (const candidate of candidates) {
        opened = await tryOpenCandidate(candidate, line, anchor);
        if (opened) break;
      }
      if (!opened) {
        vscode.window.showWarningMessage(text('cannotOpenFile', rawHref));
      }
    };

    const handleSave = async () => {
      try {
        await ctx.document.save();
      } catch (err) {
        vscode.window.showErrorMessage(text('fileSaveFailed', err instanceof Error ? err.message : String(err)));
      } finally {
        finishSave();
      }
    };

    const handleFetchOgp = async (message: Record<string, unknown>) => {
      const requestId = typeof message.requestId === 'string' ? message.requestId : '';
      const url = typeof message.url === 'string' ? message.url : '';
      if (!requestId || !url) return;
      try {
        const { fetchOgp } = await import('./embedFetchHelpers.js');
        const data = await fetchOgp(url);
        ctx.webviewPanel.webview.postMessage({ type: 'ogpResult', requestId, data });
      } catch (err) {
        const error = err instanceof Error ? err.message : 'fetch-failed';
        ctx.webviewPanel.webview.postMessage({ type: 'ogpResult', requestId, error });
      }
    };

    const handleFetchWebPage = async (message: Record<string, unknown>) => {
      const requestId = typeof message.requestId === 'string' ? message.requestId : '';
      const url = typeof message.url === 'string' ? message.url : '';
      if (!requestId || !url) return;
      try {
        const { safeFetch } = await import('./embedFetchHelpers.js');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10_000);
        try {
          const res = await safeFetch(url, {
            signal: controller.signal,
            headers: { 'User-Agent': 'anytime-markdown-webimport/1.0' },
          });
          if (!res.ok) throw new Error(`upstream-${res.status}`);
          const ct = res.headers.get('content-type') ?? '';
          if (!ct.includes('html')) throw new Error('unsupported-content');
          const declaredLen = Number(res.headers.get('content-length'));
          if (Number.isFinite(declaredLen) && declaredLen > 2 * 1024 * 1024) throw new Error('too-large');
          const buf = await res.arrayBuffer();
          if (buf.byteLength > 2 * 1024 * 1024) throw new Error('too-large');
          const html = new TextDecoder().decode(Buffer.from(buf));
          ctx.webviewPanel.webview.postMessage({
            type: 'fetchWebPageResult',
            requestId,
            html,
            finalUrl: res.url,
            contentType: ct,
          });
        } finally {
          clearTimeout(timeout);
        }
      } catch (err) {
        const error = err instanceof Error ? err.message : 'fetch-failed';
        this.logLine?.(`[${new Date().toISOString()}] [WARN] [webImport] fetch failed: ${url} ${error}`);
        ctx.webviewPanel.webview.postMessage({ type: 'fetchWebPageResult', requestId, error });
      }
    };

    const handleCreateWebImportDocument = async (message: Record<string, unknown>) => {
      const markdown = typeof message.markdown === 'string' ? message.markdown : '';
      const title = typeof message.title === 'string' ? message.title : '';
      if (!markdown) {
        this.logLine?.(`[${new Date().toISOString()}] [WARN] [webImport] create document rejected: empty markdown`);
        return;
      }
      try {
        const doc = await vscode.workspace.openTextDocument({
          language: 'markdown',
          content: markdown,
        });
        await vscode.window.showTextDocument(doc);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.logLine?.(`[${new Date().toISOString()}] [WARN] [webImport] create document failed${title ? `: ${title}` : ''} ${error}`);
        void vscode.window.showErrorMessage(text('webImportCreateFailed', error));
      }
    };

    const tokenFromStats = (stats: fs.Stats): LinkedMdToken => ({
      mtimeMs: stats.mtimeMs,
      size: stats.size,
    });

    const findExistingLinkedMd = async (candidates: string[]): Promise<string | null> => {
      for (const candidate of candidates) {
        try {
          const stats = await fs.promises.stat(candidate);
          if (stats.isFile()) return candidate;
        } catch (err) {
          const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
          if (code !== 'ENOENT' && code !== 'ENOTDIR') {
            throw err;
          }
        }
      }
      return null;
    };

    const isLinkedMdToken = (value: unknown): value is LinkedMdToken => {
      if (typeof value !== 'object' || value === null) return false;
      const record = value as Record<string, unknown>;
      return typeof record.mtimeMs === 'number' && typeof record.size === 'number';
    };

    const handleFetchLinkedMd = async (message: Record<string, unknown>) => {
      const requestId = typeof message.requestId === 'string' ? message.requestId : '';
      const href = typeof message.href === 'string' ? message.href : '';
      if (!requestId) return;

      const respondError = (error: string): void => {
        ctx.webviewPanel.webview.postMessage({
          type: 'linkedMdContent',
          requestId,
          content: '',
          resolvedPath: '',
          token: { mtimeMs: 0, size: 0 },
          error,
        });
      };

      if (!href) {
        respondError('missing-href');
        return;
      }

      try {
        const docDir = path.dirname(ctx.document.uri.fsPath);
        const workspaceRoot = documentWorkspaceRoot();
        const candidates = resolveLinkedMdCandidates(href, docDir, workspaceRoot);
        if (candidates.length === 0) {
          respondError('no-candidates');
          return;
        }

        const selected = await findExistingLinkedMd(candidates);
        if (!selected) {
          respondError('not-found');
          return;
        }

        const [content, stats] = await Promise.all([
          openFileDocument(selected).then((doc) => readIntactText(selected, doc.encoding, textCodec)),
          fs.promises.stat(selected),
        ]);
        ctx.webviewPanel.webview.postMessage({
          type: 'linkedMdContent',
          requestId,
          content,
          resolvedPath: selected,
          token: tokenFromStats(stats),
        });
      } catch (err) {
        if (err instanceof UndecodableTextError) {
          MarkdownLogger.warn(`[linkedMd] ${err.message}`);
          respondError(text('linkedMdUndecodable', err.encoding));
          return;
        }
        const error = err instanceof Error ? err.message : String(err);
        respondError(`fetch-failed: ${error}`);
      }
    };

    /** 開いている文書の全文を置き換える（保存はしない）。 */
    const applyToOpenDocument = async (opened: vscode.TextDocument, content: string): Promise<void> => {
      const edit = new vscode.WorkspaceEdit();
      const currentText = opened.getText();
      edit.replace(
        opened.uri,
        new vscode.Range(opened.positionAt(0), opened.positionAt(currentText.length)),
        content,
      );
      const success = await vscode.workspace.applyEdit(edit);
      if (!success) {
        throw new Error('apply-edit-failed');
      }
    };

    /** 開いている文書を保存する。この文書の保存なら、失敗しても保存中の扱いを終える。 */
    const saveOpenDocument = async (opened: vscode.TextDocument): Promise<void> => {
      try {
        const saved = await opened.save();
        // 変更の無い文書も false を返すので、変更が残っているときだけ失敗とする
        if (!saved && opened.isDirty) { throw new Error('document-save-failed'); }
      } finally {
        if (isThisDocument(opened)) { finishSave(); }
      }
    };

    const replaceFileText = async (targetPath: string, content: string): Promise<void> => {
      const target = await openFileDocument(targetPath);
      await applyToOpenDocument(target, content);
      await saveOpenDocument(target);
    };

    const handleSaveLinkedMd = async (message: Record<string, unknown>) => {
      const requestId = typeof message.requestId === 'string' ? message.requestId : '';
      const href = typeof message.href === 'string' ? message.href : '';
      const content = typeof message.content === 'string' ? message.content : null;
      const baseToken = isLinkedMdToken(message.baseToken) ? message.baseToken : null;
      if (!requestId) return;

      const respond = (payload: {
        token: LinkedMdToken | null;
        conflict: boolean;
        error?: string;
      }): void => {
        ctx.webviewPanel.webview.postMessage({
          type: 'linkedMdSaved',
          requestId,
          ...payload,
        });
      };

      if (!href || content === null || !baseToken) {
        respond({ token: null, conflict: false, error: 'invalid-save-request' });
        return;
      }

      try {
        const docDir = path.dirname(ctx.document.uri.fsPath);
        const workspaceRoot = documentWorkspaceRoot();
        const candidates = resolveLinkedMdCandidates(href, docDir, workspaceRoot);
        if (candidates.length === 0) {
          respond({ token: null, conflict: false, error: 'no-candidates' });
          return;
        }

        const existing = await findExistingLinkedMd(candidates);
        const target = existing ?? candidates[0];

        if (existing) {
          const currentToken = tokenFromStats(await fs.promises.stat(existing));
          if (!tokensMatch(currentToken, baseToken)) {
            respond({ token: currentToken, conflict: true });
            return;
          }
          if (findOpenFileDocument(vscode.workspace.textDocuments, existing)?.isDirty) {
            respond({ token: currentToken, conflict: true });
            return;
          }
        }

        if (existing) {
          await replaceFileText(existing, content);
        } else {
          await fs.promises.writeFile(target, content, 'utf8');
        }
        const nextToken = tokenFromStats(await fs.promises.stat(target));
        respond({ token: nextToken, conflict: false });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        respond({ token: null, conflict: false, error: `save-failed: ${error}` });
      }
    };

    const handleFetchOembed = async (message: Record<string, unknown>) => {
      const requestId = typeof message.requestId === 'string' ? message.requestId : '';
      const url = typeof message.url === 'string' ? message.url : '';
      if (!requestId || !url) return;
      try {
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          throw new Error('invalid-url');
        }
        const allowed = new Set(['twitter.com', 'x.com', 'www.twitter.com', 'www.x.com']);
        if (!allowed.has(parsed.hostname)) throw new Error('host-not-allowed');
        const endpoint = new URL('https://publish.twitter.com/oembed');
        endpoint.searchParams.set('url', url);
        endpoint.searchParams.set('omit_script', 'true');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5_000);
        const res = await fetch(endpoint.toString(), {
          signal: controller.signal,
          headers: { 'User-Agent': 'anytime-markdown-oembed/1.0' },
        });
        clearTimeout(timeout);
        if (!res.ok) throw new Error(`upstream-${res.status}`);
        const body = (await res.json()) as { html?: string; author_name?: string };
        if (typeof body.html !== 'string') throw new Error('no-html');
        const data = {
          url,
          provider: 'twitter' as const,
          // webview 側で sanitizeTweetHtml にかけて描画するため、ここでは生 HTML を返す
          html: body.html,
          authorName: body.author_name ?? null,
        };
        ctx.webviewPanel.webview.postMessage({ type: 'oembedResult', requestId, data });
      } catch (err) {
        const error = err instanceof Error ? err.message : 'fetch-failed';
        ctx.webviewPanel.webview.postMessage({ type: 'oembedResult', requestId, error });
      }
    };

    const handleFetchRss = async (message: Record<string, unknown>) => {
      const requestId = typeof message.requestId === 'string' ? message.requestId : '';
      const feedUrl = typeof message.feedUrl === 'string' ? message.feedUrl : '';
      if (!requestId || !feedUrl) return;
      try {
        const { fetchRssLatest } = await import('./rssFetch.js');
        const data = await fetchRssLatest(feedUrl);
        ctx.webviewPanel.webview.postMessage({ type: 'rssResult', requestId, data });
      } catch (err) {
        const error = err instanceof Error ? err.message : 'fetch-failed';
        ctx.webviewPanel.webview.postMessage({ type: 'rssResult', requestId, error });
      }
    };

    // === ノート網パネル（エディタ右パネル）の host 配線 ======================
    const noteGraphRoot = (): string | null => {
      const configPath =
        vscode.workspace.getConfiguration('anytimeMarkdown').get<string>('docsRoot', '') ?? '';
      return resolveRepositoryRoot(configPath, path.dirname(document.uri.fsPath));
    };
    /** `[ISO8601] [LEVEL]` を自動付与して logLine へ委譲する（ログ書式規約: 全行に時刻+レベル）。 */
    const ngLog = (level: 'INFO' | 'WARN' | 'ERROR', line: string): void => {
      this.logLine?.(`[${new Date().toISOString()}] [${level}] ${line}`);
    };
    /** scanRepository は自前で `[ISO8601] [LEVEL]` を付与済みのため、素通しのシンクを渡す。 */
    const rawNgLog = (line: string): void => this.logLine?.(line);
    const sendNoteGraphDocs = async (): Promise<void> => {
      const root = noteGraphRoot();
      if (!root) return;
      try {
        const docs = await scanRepository(root, rawNgLog);
        // 中心表示用に現在のドキュメントの root 相対パスを渡す
        const currentPath = path.relative(root, document.uri.fsPath).split(path.sep).join('/');
        webviewPanel.webview.postMessage({ type: 'setNoteGraphDocs', docs, currentPath });
      } catch (err) {
        ngLog('ERROR', `[noteGraph] scan failed: ${String(err)}`);
      }
    };
    const openNoteGraphDoc = async (relPath: string): Promise<void> => {
      const root = noteGraphRoot();
      if (!root) return;
      let uri: vscode.Uri;
      try {
        uri = vscode.Uri.file(resolveDocPath(root, relPath));
      } catch (err) {
        ngLog('WARN', `[noteGraph] openDoc rejected: ${relPath} ${String(err)}`);
        return;
      }
      try {
        await vscode.commands.executeCommand('vscode.openWith', uri, MarkdownEditorProvider.viewType);
      } catch (err) {
        ngLog('WARN', `[noteGraph] openWith failed (falling back): ${relPath} ${String(err)}`);
        await vscode.window.showTextDocument(uri).then(undefined, (e) =>
          ngLog('ERROR', `[noteGraph] openDoc failed: ${relPath} ${String(e)}`),
        );
      }
    };
    /**
     * 関係を足した全文を、開いている文書へ反映する。未保存の内容があった文書は保存しない。
     * 文書の変更は、開いているパネルが外部変更として受け取る。反映の最中に届いた入力との競合も、
     * その経路が確認を出す。
     */
    const writeRelationToOpenDocument = async (opened: vscode.TextDocument, next: string): Promise<void> => {
      const wasDirty = opened.isDirty;
      await applyToOpenDocument(opened, next);
      if (!wasDirty) { await saveOpenDocument(opened); }
    };

    const connectNoteGraph = async (from: string, to: string, relationType: RelationType): Promise<void> => {
      if (from === to) return;
      // `to` は frontmatter に書き込むため、リポジトリ外/不正パス（YAML 破壊・traversal）を拒否
      if (!isSafeRelPath(to)) {
        ngLog('WARN', `[noteGraph] connect rejected (invalid to): ${to}`);
        return;
      }
      const root = noteGraphRoot();
      if (!root) return;
      let fromPath: string;
      try {
        fromPath = resolveDocPath(root, from);
      } catch (err) {
        ngLog('WARN', `[noteGraph] connect rejected: ${from} ${String(err)}`);
        return;
      }
      try {
        // 開いている文書はディスクではなく文書を読み書きする。ディスクへ直接書くと、未保存の内容を
        // 無視して古い内容へ関係を足し、文書と食い違う
        const opened = await openFileDocument(fromPath);
        const ownDocument = isThisDocument(opened);
        if (ownDocument) {
          await flushPendingEdit();
          if (sync.hasPending() || conflictPromptVisible) {
            ngLog('WARN', `[noteGraph] connect skipped (unresolved edit conflict): ${from}`);
            void vscode.window.showWarningMessage(text('noteGraphConflict', from));
            return;
          }
        }
        await readIntactText(fromPath, opened.encoding, textCodec);
        const content = opened.getText();
        const next = addRelatedEntry(content, to, (message) => ngLog('WARN', `[noteGraph] ${message}`), relationType);
        if (next !== content) {
          await writeRelationToOpenDocument(opened, next);
        }
        await sendNoteGraphDocs();
      } catch (err) {
        ngLog('ERROR', `[noteGraph] connect failed: ${from} -> ${to} ${String(err)}`);
        void vscode.window.showErrorMessage(text('noteGraphLinkFailed', from));
      }
    };

    webviewPanel.webview.onDidReceiveMessage(async (message: { type: string; [key: string]: unknown }) => {
      switch (message.type) {
        case 'ready': handleReady(message); break;
        case 'editorError': this.handleEditorError(message); break;
        case 'scrollChanged': handleScrollChanged(message); break;
        case 'compareModeChanged': handleCompareModeChanged(message); break;
        case 'compareFileReplaced': handleCompareFileReplaced(); break;
        case 'headingsChanged': handleHeadingsChanged(message); break;
        case 'commentsChanged': handleCommentsChanged(message); break;
        case 'statusChanged': handleStatusChanged(message); break;
        case 'saveCompareFile': await handleSaveCompareFile(message); break;
        case 'contentChanged': handleContentChanged(message); break;
        case 'formattingBaseline': handleFormattingBaseline(message); break;
        case 'writeClipboard': await handleWriteClipboard(message); break;
        case 'readClipboard': await handleReadClipboard(); break;
        case 'readClipboardForCodeBlock': await handleReadClipboardForCodeBlock(); break;
        case 'saveClipboardImage': handleSaveClipboardImage(message); break;
        case 'overwriteImage': handleOverwriteImage(message); break;
        case 'downloadImage': await handleDownloadImage(message); break;
        case 'openLink': await handleOpenLink(message); break;
        case 'setAutoReload':
          this.updatePanelState(panelKey, { autoReload: !!message.enabled });
          break;
        case 'modeChanged':
          if (typeof message.mode === 'string') {
            this.updatePanelState(panelKey, { editorMode: message.mode });
          }
          break;
        case 'save': await handleSave(); break;
        case 'fetchOgp': await handleFetchOgp(message); break;
        case 'fetchWebPage': await handleFetchWebPage(message); break;
        case 'createWebImportDocument': await handleCreateWebImportDocument(message); break;
        case 'fetchLinkedMd': await handleFetchLinkedMd(message); break;
        case 'saveLinkedMd': await handleSaveLinkedMd(message); break;
        case 'fetchOembed': await handleFetchOembed(message); break;
        case 'fetchRss': await handleFetchRss(message); break;
        case 'renderPlantUml': await handleRenderPlantUmlMessage(message, webviewPanel.webview, resolveLanguage(), document.uri); break;
        case 'requestNoteGraphDocs': await sendNoteGraphDocs(); break;
        case 'noteGraphOpenDoc':
          if (typeof message.path === 'string') await openNoteGraphDoc(message.path);
          break;
        case 'noteGraphConnect':
          if (typeof message.from === 'string' && typeof message.to === 'string') {
            // relationType は webview 由来の未検証値。未知/欠落は references へフォールバック。
            await connectNoteGraph(
              message.from,
              message.to,
              coerceRelationType(message.relationType, (msg) => ngLog('WARN', `[noteGraph] ${msg}`)),
            );
          }
          break;
      }
    });

    webviewPanel.onDidDispose(() => {
      disposed = true;
      const key = document.uri.toString();
      this.panelStates.remove(key);
      this.compareTargets.remove(key);
      this.panels.delete(key);
      this.diffSidePaths.delete(key);
      this.readyPanels.delete(key);
      const resolvers = this.readyResolvers.get(key);
      if (resolvers) {
        this.readyResolvers.delete(key);
        resolvers.forEach(r => r());
      }
      if (this.activePanel === webviewPanel) {
        this.activePanel = null;
        this.activeDocumentUri = null;
        this.compareModeActive = false;
        vscode.commands.executeCommand('setContext', 'anytimeMarkdown.compareModeActive', false);
      }
      docChangeSubscription.dispose();
      viewStateSubscription.dispose();
      willSaveSubscription.dispose();
      saveSubscription.dispose();
      configChangeSubscription.dispose();
      trustGrantSubscription.dispose();
      themeChangeSubscription.dispose();
      fileWatcher.dispose();
      clearInterval(pollInterval);
      if (saveEndTimer) { clearTimeout(saveEndTimer); }
      // 入力直後に閉じても最後の編集を捨てない。文書はパネルを閉じた後も残る
      if (sync.hasPending()) {
        void flushPendingEdit();
      } else if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
    });
  }

  private async getRelativePath(uri: vscode.Uri): Promise<string | null> {
    const gitExtension = vscode.extensions.getExtension<{ getAPI(version: 1): { getRepository(uri: vscode.Uri): { rootUri: vscode.Uri } | null } }>('vscode.git');
    if (!gitExtension) { return null; }
    if (!gitExtension.isActive) { await gitExtension.activate(); }
    const repo = gitExtension.exports.getAPI(1).getRepository(uri);
    if (!repo) { return null; }
    return path.relative(repo.rootUri.fsPath, uri.fsPath).replaceAll("\\", '/');
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js')
    );
    const logoUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'images', 'camel_markdown-320.png')
    );
    const nonce = randomBytes(16).toString('hex');

    return `<!DOCTYPE html>
<html lang="${resolveLocale(undefined, vscode.env.language)}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="${buildWebviewCsp({ cspSource: webview.cspSource, nonce })}">
    <title>Markdown Editor</title>
    <style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; font-size: 16px; }
      #root > .MuiBox-root { padding: 0 !important; }
      #root > .MuiBox-root > .MuiBox-root:empty { display: none !important; margin: 0 !important; }
    </style>
</head>
<body>
    <div id="root"></div>
    <script nonce="${nonce}">window.__LOGO_URI__ = "${logoUri}";</script>
    <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
