/**
 * webview vanilla bootstrap（旧 `App.tsx`（React + MUI）の脱 React 置換）。
 *
 * 役割:
 * - localStorage ブリッジ（`STORAGE_KEY_CONTENT` を VS Code `contentChanged` へ転送）
 * - extension host とのメッセージ配線（setContent / setTheme / setSettings / compare / コメント等）
 * - vanilla orchestrator（`mountVanillaRichMarkdownEditor`）の mount / live update / 再 mount
 *   （locale 変更・履歴比較は React 期の editorKey remount と同じく destroy → 再 mount）
 * - ランディング画面・Claude 編集中バナー・スクロール同期・リンク横取り
 *
 * テーマは `applyEditorThemeCssVars`（CSS 変数）+ body 背景色のみ（MUI ThemeProvider/CssBaseline 廃止）。
 * 確認ダイアログは orchestrator 既定の vanilla 確認、embed の外部 fetch は
 * `setEmbedProviders(createVsCodeEmbedProviders())` で注入する。
 */

import {
  createMarkdownT,
  DEFAULT_SETTINGS,
  setPlantUmlRenderer,
  setWebImportProvider,
  type EditorSettings,
  STORAGE_KEY_CONTENT,
  STORAGE_KEY_SETTINGS,
  type ThemePresetName,
} from '@anytime-markdown/markdown-editor';
import {
  MEASURE_PRESETS,
  type MeasurePreset,
} from '@anytime-markdown/markdown-editor/utils/measure-preset';
import { detectLocale } from '@anytime-markdown/markdown-editor/i18n/translator';
import { setEmbedProviders } from '@anytime-markdown/markdown-editor/embed-providers';
import type {
  VanillaMarkdownEditorHandle,
  VanillaMarkdownEditorUpdatePatch,
} from '@anytime-markdown/markdown-editor/host/mount';
import { diffLivePatch } from '@anytime-markdown/markdown-editor/host/live-update-diff';
import { mountVanillaRichMarkdownEditor } from '@anytime-markdown/markdown-rich-editor/src/vanilla/mountVanillaRichMarkdownEditor';

import { getVsCodeApi } from './vscodeApi';
import { buildWebviewFileHandlers } from './fileHandlers';
import { isInternalLink, shouldOpenInternalLink, type LinkClickMode } from './linkClick';
import { createVsCodeEmbedProviders } from './vscodeEmbedProviders';
import { applyWebviewTheme } from './webviewTheme';
import { createContentOrigin, USER_ACTION_EVENTS } from './contentOrigin';
import { createWebImportBridgeProvider } from './webImportBridge';
import { createPlantUmlBridge, createPlantUmlRendererSwitch, type PlantUmlRendererSettings } from './plantUmlBridge';
import { createNoteGraphPanel, type NoteGraphPanelHandle } from '@anytime-trial/graph-core';

const vscode = getVsCodeApi();
// markdown-core の EditorContextMenu 等から VS Code API にアクセスするため公開
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__vscode = vscode;

// スクロール同期の無限ループ防止フラグ
let isSyncingScroll = false;

// Claude Code 編集中フラグ（localStorage bridge で contentChanged 送信を抑止）
let isClaudeEditing = false;

// localStorage bridge: intercept content key to sync with VS Code
const CONTENT_KEY = STORAGE_KEY_CONTENT;
let currentContent: string | null = null;
// 本文変更に添える「元の版」と「ユーザー操作の後か」。ホストはこれで古い変更と読込時の正規化を除く
const contentOrigin = createContentOrigin();

const originalSetItem = localStorage.setItem.bind(localStorage);
const originalGetItem = localStorage.getItem.bind(localStorage);
const originalRemoveItem = localStorage.removeItem.bind(localStorage);

localStorage.setItem = (key: string, value: string) => {
  if (key === CONTENT_KEY) {
    currentContent = value;
    if (!isClaudeEditing) {
      vscode.postMessage({
        type: 'contentChanged', content: value, sourceMode: currentMode === 'source', ...contentOrigin.stamp(),
      });
    }
    return;
  }
  originalSetItem(key, value);
};

localStorage.getItem = (key: string): string | null => {
  if (key === CONTENT_KEY) {
    return currentContent;
  }
  return originalGetItem(key);
};

localStorage.removeItem = (key: string) => {
  if (key === CONTENT_KEY) {
    currentContent = '';
    return;
  }
  originalRemoveItem(key);
};

// VS Code extension: force showTitle off
const SETTINGS_KEY = STORAGE_KEY_SETTINGS;
try {
  const saved = localStorage.getItem(SETTINGS_KEY);
  const obj = saved ? JSON.parse(saved) : {};
  obj.showTitle = false;
  originalSetItem(SETTINGS_KEY, JSON.stringify(obj));
} catch { /* settings 強制は失敗しても編集機能に影響しないため握りつぶす（初期化前の JSON 破損のみ） */ }

// --- Message handler helpers ---

/** 許可するスキームのホワイトリスト（VS Code WebView リソース解決専用） */
const ALLOWED_BASE_URI_SCHEMES = new Set(['https:', 'vscode-webview-resource:', 'vscode-webview:']);

/**
 * VS Code 拡張ホストから送信される baseUri を `<base href>` に設定する。
 * 画像の相対パス解決に使用。外部リダイレクトには使用しない。
 *
 * セキュリティ対策:
 * - URL パース + スキームホワイトリストで不正な値を排除
 * - URL.href で正規化し、XSS/オープンリダイレクトを防止
 * - javascript: / data: 等の危険なスキームをブロック
 */
function handleSetBaseUri(message: { baseUri: string }) {
  const raw = message.baseUri;
  if (typeof raw !== 'string' || raw.length === 0) return;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return;
  }
  // スキーム検証: ホワイトリスト以外は拒否
  if (!ALLOWED_BASE_URI_SCHEMES.has(parsed.protocol)) return;

  // URL.href で正規化（ユーザー入力を直接使わない）
  const safeHref = parsed.origin + parsed.pathname;
  const normalized = safeHref.endsWith('/') ? safeHref : safeHref + '/';
  let baseEl = document.querySelector('base');
  if (!baseEl) {
    baseEl = document.createElement('base');
    document.head.appendChild(baseEl);
  }
  baseEl.setAttribute('href', normalized);
}

function handleSyncScroll(message: { ratio: number }) {
  isSyncingScroll = true;
  const el = document.querySelector('textarea') ?? document.querySelector('.tiptap');
  if (el) {
    el.scrollTop = message.ratio * (el.scrollHeight - el.clientHeight);
  }
  requestAnimationFrame(() => { isSyncingScroll = false; });
}

function dispatchCustomEvent(eventName: string, detail: unknown) {
  window.dispatchEvent(new CustomEvent(eventName, { detail }));
}

// --- アプリ状態（React useState 相当の closure 変数） ---

interface AppState {
  ready: boolean;
  landing: boolean;
  themeMode: 'light' | 'dark';
  presetName: ThemePresetName;
  locale: string;
  claudeEditing: boolean;
  autoReload: boolean;
  compareContent: string | null;
  /** VS Code 設定 anytimeMarkdown.fontSize（px・0 = VS Code 既定を使用）。 */
  fontSize: number;
  /** VS Code 設定 anytimeMarkdown.measure（本文幅プリセット）。 */
  measure: MeasurePreset;
}

const state: AppState = {
  ready: false,
  landing: false,
  themeMode: 'dark',
  presetName: 'handwritten',
  locale: detectLocale(),
  claudeEditing: false,
  autoReload: true,
  compareContent: null,
  fontSize: 0,
  measure: DEFAULT_SETTINGS.measure,
};

/** fontSize 設定を実値へ解決する（0 = 既定値を使用）。 */
function resolveFontSize(): number {
  return state.fontSize > 0 ? state.fontSize : DEFAULT_SETTINGS.fontSize;
}

/**
 * VS Code 設定（measure / fontSize）を反映した full EditorSettings を組む。
 * 拡張は歯車パネル非表示で他の設定変更源がないため、measure/fontSize 以外は常に
 * DEFAULT_SETTINGS（用紙サイズは off）。host は mount・live patch とも full settings を扱う。
 */
function buildEditorSettings(): EditorSettings {
  return { ...DEFAULT_SETTINGS, measure: state.measure, fontSize: resolveFontSize() };
}

let rootEl: HTMLElement | null = null;
let editorHandle: VanillaMarkdownEditorHandle | null = null;
// 直前に送った live props。pushLiveUpdate はこれとの差分のみ送る（冪等でない sink の不要発火防止）。
let lastSentLivePatch: VanillaMarkdownEditorUpdatePatch = {};
let bannerEl: HTMLElement | null = null;
// 履歴比較フロー（loadHistoryContent → compareModeChanged(active) で remount）の一時保持
let latestContent: string | null = null;
let historicalContent: string | null = null;

/**
 * テーマ（CSS 変数 + body 背景）を反映する。
 * 実体は `webviewTheme.ts`。Google Fonts を読まない不変条件をテストで守るため分離している。
 */
function applyTheme(): void {
  applyWebviewTheme(state.presetName, state.themeMode);
}

// --- Claude 編集中バナー ---

const CLAUDE_BANNER_STYLE_ID = 'am-claude-banner-style';

function ensureClaudeBannerStyle(): void {
  if (document.getElementById(CLAUDE_BANNER_STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = CLAUDE_BANNER_STYLE_ID;
  s.textContent = '@keyframes claude-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }';
  document.head.appendChild(s);
}

function syncClaudeBanner(container: HTMLElement): void {
  if (!state.claudeEditing) {
    bannerEl?.remove();
    bannerEl = null;
    return;
  }
  if (bannerEl) return;
  ensureClaudeBannerStyle();
  const isDark = state.themeMode === 'dark';
  const isJa = state.locale.startsWith('ja');
  const banner = document.createElement('div');
  banner.style.cssText =
    'position:absolute;top:0;left:0;right:0;z-index:9999;display:flex;align-items:center;' +
    'justify-content:center;gap:8px;padding:4px 16px;backdrop-filter:blur(4px);font-size:12px;' +
    `background-color:${isDark ? 'rgba(30,30,30,0.85)' : 'rgba(255,255,255,0.85)'};` +
    `border-bottom:2px solid ${isDark ? 'rgba(255,180,0,0.5)' : 'rgba(255,160,0,0.5)'};` +
    `color:${isDark ? 'rgba(255,200,100,0.9)' : 'rgba(160,100,0,0.9)'};pointer-events:none;`;
  const gear = document.createElement('span');
  gear.style.cssText = 'font-size:14px;animation:claude-spin 2s linear infinite;';
  gear.textContent = '⚙';
  const label = document.createElement('span');
  label.textContent = isJa ? 'Claude Code が編集中です' : 'Claude Code is editing';
  banner.append(gear, label);
  container.appendChild(banner);
  bannerEl = banner;
}

// --- ランディング画面（旧 LandingPage の素 DOM 版） ---

function renderLanding(container: HTMLElement): void {
  const isDark = state.themeMode === 'dark';
  const logoUri = (window as unknown as { __LOGO_URI__?: string }).__LOGO_URI__;
  const isJa = state.locale.startsWith('ja');

  const wrap = document.createElement('div');
  wrap.style.cssText =
    'display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;' +
    `background-color:${isDark ? '#1e1e1e' : '#ffffff'};color:${isDark ? '#cccccc' : '#333333'};` +
    "font-family:var(--vscode-font-family, sans-serif);gap:24px;";

  if (logoUri) {
    const img = document.createElement('img');
    img.src = logoUri;
    img.alt = 'Anytime Markdown';
    img.style.cssText = 'width:64px;height:64px;opacity:0.8;';
    wrap.appendChild(img);
  }

  const text = document.createElement('div');
  text.style.cssText = 'font-size:14px;text-align:center;line-height:1.8;';
  if (isJa) {
    text.append('差分は、サイドバー「Anytime Markdown」の', document.createElement('br'), 'タイムラインで確認してください。');
  } else {
    const strong = document.createElement('strong');
    strong.textContent = 'Timeline';
    text.append('To view diffs, use ', strong, ' in the', document.createElement('br'), '"Anytime Markdown" sidebar.');
  }
  wrap.appendChild(text);

  const button = document.createElement('button');
  button.textContent = isJa ? 'Anytime Markdown で編集' : 'Open in Anytime Markdown';
  button.style.cssText =
    'padding:8px 24px;font-size:13px;cursor:pointer;border:none;border-radius:4px;' +
    `background-color:${isDark ? '#0e639c' : '#007acc'};color:#ffffff;`;
  button.addEventListener('click', () => {
    state.landing = false;
    renderApp();
  });
  wrap.appendChild(button);

  container.appendChild(wrap);
}

// --- エディタ mount / 再 mount ---

let currentMode: LinkClickMode = 'wysiwyg';

/**
 * mode 文字列通知（vanilla の ToolbarModeState → React 期の mode 文字列へ変換）。
 *
 * hostReadOnly（Claude 編集中の強制ロック）は readonlyMode とは独立に立つため、両者を見て
 * "readonly" を報告する。優先順位は EditorToolbar の currentMode() と揃える。
 */
function handleVanillaModeChange(modeState: {
  sourceMode?: boolean;
  reviewMode?: boolean;
  readonlyMode?: boolean;
  hostReadOnly?: boolean;
}): void {
  let mode: LinkClickMode = 'wysiwyg';
  if (modeState.hostReadOnly || modeState.readonlyMode) mode = 'readonly';
  else if (modeState.reviewMode) mode = 'review';
  else if (modeState.sourceMode) mode = 'source';
  currentMode = mode;
  vscode.postMessage({ type: 'modeChanged', mode });
}

// 比較モードを開いているか。エディタを作り直す時に、ホストへ終了を知らせるために持つ
let compareModeOpen = false;

function handleCompareModeChange(active: boolean): void {
  compareModeOpen = active;
  vscode.postMessage({ type: 'compareModeChanged', active });
  if (active && historicalContent != null && latestContent != null) {
    // 比較モード切替: 左=最新、右=選択コミット。再 mount 時の再トリガーを防ぐためクリアする。
    const latest = latestContent;
    const commit = historicalContent;
    historicalContent = null;
    latestContent = null;
    currentContent = latest;
    state.compareContent = commit;
    remountEditor();
  }
}

// ノート網パネル（エディタ右パネル・ホスト所有）。remount をまたいで再利用する。
let noteGraphPanel: NoteGraphPanelHandle | null = null;
function getNoteGraphPanel(): NoteGraphPanelHandle {
  if (!noteGraphPanel) {
    noteGraphPanel = createNoteGraphPanel({
      t: createMarkdownT('MarkdownEditor', state.locale),
      onOpenDoc: (path) => vscode.postMessage({ type: 'noteGraphOpenDoc', path }),
      onConnect: (from, to, relationType) =>
        vscode.postMessage({ type: 'noteGraphConnect', from, to, relationType }),
      onRefresh: () => vscode.postMessage({ type: 'requestNoteGraphDocs' }),
    });
  }
  return noteGraphPanel;
}

/**
 * 編集前のエディタの書き出し結果をホストへ知らせる。ホストは、自動整形がオフの時に、これを使って
 * 整形による差分と編集を見分ける。
 * @param source 読み込ませた本文。ホストが送った本文そのものなら省く
 */
function postFormattingBaseline(content: string, source?: string): void {
  const { baseRevision } = contentOrigin.stamp();
  vscode.postMessage({ type: 'formattingBaseline', content, baseRevision, source });
}

/** orchestrator の mount オプション（旧 VanillaMarkdownEditorMount の JSX props 相当）。 */
function buildMountOptions() {
  return {
    t: createMarkdownT('MarkdownEditor', state.locale),
    locale: state.locale,
    vscodeApi: vscode,
    hideToolbar: true,
    sideToolbar: true,
    // Ctrl+S を host の `document.save()` へ配線。未設定だと orchestrator が
    // onDownload（blob ダウンロード）にフォールバックし「名前を付けて保存」ダイアログが出る。
    fileHandlers: buildWebviewFileHandlers((message) => vscode.postMessage(message)),
    // ピン留め中は別ファイルを開いた初期表示でもパネルを開いた状態にする
    defaultNoteGraphOpen: getNoteGraphPanel().isPinned(),
    noteGraph: {
      element: getNoteGraphPanel().element,
      onOpen: () => vscode.postMessage({ type: 'requestNoteGraphDocs' }),
      onClose: () => noteGraphPanel?.resetInteraction(),
      isPinned: () => noteGraphPanel?.isPinned() ?? false,
    },
    // explorer: VS Code 側のエクスプローラを使うため、webview 内に explorerOpen を消費する
    // パネルは存在しない。トグルを出すと何も起きないボタンになるため抑止する。
    hide: { settings: true, explorer: true },
    hideStatusBar: true,
    readOnly: state.claudeEditing,
    externalCompareContent: state.compareContent,
    onCompareModeChange: handleCompareModeChange,
    onHeadingsChange: (headings: Array<{ level: number; text: string; pos: number; kind: string }>) =>
      vscode.postMessage({ type: 'headingsChanged', headings }),
    onCommentsChange: (comments: Array<{ id: string; text: string; resolved: boolean; createdAt: string; targetText: string; pos: number; isPoint: boolean }>) =>
      vscode.postMessage({ type: 'commentsChanged', comments }),
    onStatusChange: (status: { line: number; col: number; charCount: number; lineCount: number; lineEnding: string; encoding: string }) =>
      vscode.postMessage({ type: 'statusChanged', status }),
    autoReload: state.autoReload,
    onSourceSynced: postFormattingBaseline,
    onModeChange: handleVanillaModeChange,
    themeMode: state.themeMode,
    presetName: state.presetName,
    showFrontmatter: true,
    persistDraft: true,
    // 初期 mount は full settings 必須（host は current.settings を全置換で読むため）。
    // 用紙サイズは DEFAULT_SETTINGS の off のまま。measure/fontSize のみ VS Code 設定で上書きする。
    settings: buildEditorSettings(),
  };
}

/**
 * エディタを mount する。失敗時は旧 EditorErrorBoundary 相当のフォールバック
 * （再読み込みボタン + console / `editorError` 転送）を表示する。
 */
function mountEditor(container: HTMLElement): void {
  try {
    editorHandle = mountVanillaRichMarkdownEditor(container, buildMountOptions());
    // mount 直後の live props を基準値として記録し、最初の pushLiveUpdate での全キー再送を防ぐ。
    lastSentLivePatch = currentLiveProps();
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    // eslint-disable-next-line no-console
    console.error(`[${new Date().toISOString()}] [webview] エディタの mount でエラーが発生`, err, err.stack ?? '');
    vscode.postMessage({ type: 'editorError', message: err.message, stack: err.stack ?? '', componentStack: '' });
    container.replaceChildren();
    const fallback = document.createElement('div');
    fallback.setAttribute('role', 'alert');
    fallback.style.cssText =
      'display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:40vh;gap:16px;padding:32px;';
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:700;font-size:1.25rem;';
    title.textContent = 'エディタでエラーが発生しました';
    const detail = document.createElement('div');
    detail.style.cssText = 'max-width:480px;text-align:center;white-space:pre-wrap;font-size:0.875rem;';
    detail.textContent = err.message;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '再読み込み';
    retry.addEventListener('click', () => {
      renderApp();
    });
    fallback.append(title, detail, retry);
    container.appendChild(fallback);
  }
}

/** エディタを破棄して mount し直す（React 期の editorKey remount 相当）。 */
function remountEditor(): void {
  const source = currentContent;
  renderApp();
  // 作り直したエディタは、編集の途中の本文を読み直して整形する
  if (editorHandle && source !== null) { postFormattingBaseline(editorHandle.getMarkdown(), source); }
}

/** ルート DOM を状態に基づき再構築する。 */
function renderApp(): void {
  if (!rootEl) return;
  // エディタの破棄は比較ビューを閉じるが、終了は通知されない。知らせないと、ホストに前の保存先が
  // 残り、開き直した空の比較の保存がそのファイルを上書きする
  if (compareModeOpen) {
    compareModeOpen = false;
    vscode.postMessage({ type: 'compareModeChanged', active: false });
  }
  editorHandle?.destroy();
  editorHandle = null;
  bannerEl = null;
  rootEl.replaceChildren();

  if (!state.ready) return;

  if (state.landing) {
    renderLanding(rootEl);
    return;
  }

  const container = document.createElement('div');
  container.style.cssText = 'position:relative;width:100%;height:100%;';
  rootEl.appendChild(container);
  mountEditor(container);
  syncClaudeBanner(container);
}

/** 現在の live props（update 可能なキーのみ）。mount オプションと同じ値を返す。 */
function currentLiveProps(): VanillaMarkdownEditorUpdatePatch {
  return {
    readOnly: state.claudeEditing,
    themeMode: state.themeMode,
    presetName: state.presetName,
    autoReload: state.autoReload,
    externalCompareContent: state.compareContent,
    // host 側で settings をマージ → applyAllSettings。measure/fontSize を反映する。
    settings: buildEditorSettings(),
  };
}

/**
 * live props を orchestrator へ反映する（remount 不要な変更）。
 * 変化したキーのみを送る差分 patch。autoReload 等の冪等でない sink が
 * 不変値で再発火し、変更 gutter マーカーが消える回帰を防ぐ。
 */
function pushLiveUpdate(): void {
  const next = currentLiveProps();
  const diff = diffLivePatch(lastSentLivePatch, next);
  lastSentLivePatch = next;
  if (Object.keys(diff).length === 0) return;
  editorHandle?.update(diff);
}

// --- メッセージ配線 ---

function handleSetContent(message: {
  content: string;
  revision?: unknown;
  compareContent?: string;
  agentEdits?: Array<{ heading: string; occurrence?: number }>;
}): void {
  const isInitial = !state.ready;
  contentOrigin.onHostContent(message.revision);
  currentContent = message.content;
  if (isInitial) {
    if (typeof message.compareContent === 'string') {
      state.compareContent = message.compareContent;
    }
    state.ready = true;
    renderApp();
  } else {
    dispatchCustomEvent('vscode-set-content', message.content);
    // 外部変更のうち mcp-markdown 経由の書込（AI 編集台帳）は、本文適用後に識別表示へ渡す
    if (Array.isArray(message.agentEdits) && message.agentEdits.length > 0) {
      editorHandle?.setAgentEdits(message.agentEdits);
    }
  }
  if (editorHandle) { postFormattingBaseline(editorHandle.getMarkdown()); }
}

function handleLoadHistoryContent(message: { content: string }): void {
  latestContent = currentContent;
  historicalContent = message.content;
  currentContent = message.content;
  dispatchCustomEvent('vscode-set-content', message.content);
}

/** 設定の plantumlRenderer に合わせて PlantUML のローカル描画レンダラを登録・解除する。startApp で生成する。 */
let applyPlantUmlRendererSettings: ((settings: PlantUmlRendererSettings) => boolean) | null = null;

function handleSetSettings(s: {
  themeMode?: string;
  themePreset?: string;
  language?: string;
  fontSize?: number;
  measure?: string;
} & PlantUmlRendererSettings): void {
  // 描画方式が変わったら、表示中の PlantUML 図を新しい方式で描き直すため再 mount する。
  let needsRemount = applyPlantUmlRendererSettings?.(s) ?? false;
  let themeChanged = false;
  if (s.themeMode === 'light' || s.themeMode === 'dark') {
    state.themeMode = s.themeMode;
    themeChanged = true;
  }
  if (s.themePreset === 'handwritten' || s.themePreset === 'professional') {
    state.presetName = s.themePreset;
    themeChanged = true;
  }
  if (themeChanged) {
    applyTheme();
    pushLiveUpdate();
    // バナー配色はテーマ依存のため作り直す
    if (bannerEl) {
      const container = bannerEl.parentElement;
      bannerEl.remove();
      bannerEl = null;
      if (container) syncClaudeBanner(container);
    }
  }
  // 本文幅(measure) / フォントサイズ(fontSize) は host の settings 部分パッチでライブ反映する。
  let editorSettingsChanged = false;
  if (typeof s.fontSize === 'number' && s.fontSize !== state.fontSize) {
    state.fontSize = s.fontSize;
    editorSettingsChanged = true;
  }
  if (
    typeof s.measure === 'string' &&
    (MEASURE_PRESETS as readonly string[]).includes(s.measure) &&
    s.measure !== state.measure
  ) {
    state.measure = s.measure as MeasurePreset;
    editorSettingsChanged = true;
  }
  if (editorSettingsChanged) {
    pushLiveUpdate();
  }
  if (s.language === 'en' || s.language === 'ja') {
    document.documentElement.lang = s.language;
    if (state.locale !== s.language) {
      state.locale = s.language;
      // locale / t は orchestrator の mount 時固定（live patch 対象外）のため再 mount で反映する。
      needsRemount = true;
    }
  }
  if (needsRemount) remountEditor();
}

/** VS Code 側の UI（コメント一覧・コマンド・クリップボード・画像保存）を経由したユーザー操作を、webview の操作と同じく扱う。 */
function markHostRelayedUserAction(): void {
  contentOrigin.onUserAction();
}

function handleMessage(event: MessageEvent): void {
  // VS Code webview のメッセージは origin が空文字列または vscode-webview:// スキーム
  if (event.origin && !event.origin.startsWith('vscode-webview://')) return;
  const message = event.data;
  if (!message?.type) return;

  switch (message.type) {
    case 'setTheme':
      if (message.themeMode === 'light' || message.themeMode === 'dark') {
        state.themeMode = message.themeMode;
        applyTheme();
        pushLiveUpdate();
      }
      if (typeof message.claudeLocked === 'boolean') {
        isClaudeEditing = message.claudeLocked;
        state.claudeEditing = message.claudeLocked;
        pushLiveUpdate();
        const container = rootEl?.firstElementChild as HTMLElement | null;
        if (container) syncClaudeBanner(container);
      }
      return;
    case 'setSettings':
      if (message.settings) handleSetSettings(message.settings);
      return;
    case 'setLanding':
      if (message.landing === true) {
        state.landing = true;
        renderApp();
      }
      return;
    case 'loadCompareFile':
      if (typeof message.content === 'string') dispatchCustomEvent('vscode-load-compare-file', message.content);
      return;
    case 'exitCompareMode':
      dispatchCustomEvent('vscode-exit-compare-mode', undefined);
      return;
    case 'syncScroll':
      if (typeof message.ratio === 'number') handleSyncScroll(message);
      return;
    case 'toggleSectionNumbers':
      if (typeof message.show === 'boolean') {
        markHostRelayedUserAction();
        dispatchCustomEvent('vscode-toggle-section-numbers', message.show);
      }
      return;
    case 'scrollToHeading':
      if (typeof message.pos === 'number') dispatchCustomEvent('vscode-scroll-to-heading', message.pos);
      return;
    case 'scrollToAnchor':
      if (typeof message.slug === 'string') dispatchCustomEvent('vscode-scroll-to-anchor', message.slug);
      return;
    case 'scrollToComment':
      if (typeof message.pos === 'number') dispatchCustomEvent('vscode-scroll-to-comment', message.pos);
      return;
    case 'resolveComment':
      if (typeof message.id === 'string') {
        markHostRelayedUserAction();
        dispatchCustomEvent('vscode-resolve-comment', message.id);
      }
      return;
    case 'unresolveComment':
      if (typeof message.id === 'string') {
        markHostRelayedUserAction();
        dispatchCustomEvent('vscode-unresolve-comment', message.id);
      }
      return;
    case 'deleteComment':
      if (typeof message.id === 'string') {
        markHostRelayedUserAction();
        dispatchCustomEvent('vscode-delete-comment', message.id);
      }
      return;
    case 'loadHistoryContent':
      if (typeof message.content === 'string') handleLoadHistoryContent(message);
      return;
    case 'setBaseUri':
      if (typeof message.baseUri === 'string') handleSetBaseUri(message);
      return;
    case 'imageSaved':
      // 画像の保存はユーザーの貼り付け・保存操作の結果。requestId 付きでも発信元ノードが本文を変える
      markHostRelayedUserAction();
      // requestId 付きの保存は発信元ノード（GIF ノード等）が直接受け取るため、
      // グローバルの画像挿入（カーソル位置へ挿入）は行わない。二重挿入の防止。
      if (typeof message.requestId === 'string') return;
      if (typeof message.path === 'string') dispatchCustomEvent('vscode-image-saved', message.path);
      return;
    case 'imageDownloaded':
      if (typeof message.originalUrl === 'string' && typeof message.localPath === 'string') {
        markHostRelayedUserAction();
        dispatchCustomEvent('vscode-image-downloaded', { originalUrl: message.originalUrl, localPath: message.localPath });
      }
      return;
    case 'pasteMarkdown':
      if (typeof message.text === 'string') {
        markHostRelayedUserAction();
        dispatchCustomEvent('vscode-paste-markdown', message.text);
      }
      return;
    case 'pasteCodeBlock':
      if (typeof message.text === 'string') {
        markHostRelayedUserAction();
        dispatchCustomEvent('vscode-paste-codeblock', message.text);
      }
      return;
    case 'setAutoReload':
      if (typeof message.enabled === 'boolean') {
        state.autoReload = message.enabled;
        pushLiveUpdate();
      }
      return;
    case 'setMode':
      if (typeof message.mode === 'string') dispatchCustomEvent('vscode-set-mode', message.mode);
      return;
    case 'setContent':
      if (typeof message.content === 'string') handleSetContent(message);
      return;
    case 'setNoteGraphDocs':
      if (Array.isArray(message.docs)) {
        getNoteGraphPanel().setDocs({
          docs: message.docs,
          isDark: state.themeMode === 'dark',
          currentPath: typeof message.currentPath === 'string' ? message.currentPath : undefined,
        });
      }
      return;
  }
}

// --- スクロール同期（webview → extension host） ---

function installScrollSync(): void {
  let currentEl: Element | null = null;
  const handler = () => {
    if (isSyncingScroll || !currentEl) return;
    const maxScroll = currentEl.scrollHeight - currentEl.clientHeight;
    if (maxScroll <= 0) return;
    const ratio = currentEl.scrollTop / maxScroll;
    vscode.postMessage({ type: 'scrollChanged', ratio });
  };
  const attach = () => {
    const el = document.querySelector('textarea') ?? document.querySelector('.tiptap');
    if (el === currentEl) return;
    if (currentEl) currentEl.removeEventListener('scroll', handler);
    currentEl = el;
    if (currentEl) currentEl.addEventListener('scroll', handler, { passive: true });
  };
  attach();
  // DOM 変更時にリスナーを再アタッチ（モード切替等）。
  // TipTap は 1 打鍵で多数のミューテーションを発生させるため、rAF で 1 フレーム 1 回に間引いて
  // querySelector の多発（大規模ドキュメントでの DOM スキャン）を抑える。
  let rafId = 0;
  const scheduleAttach = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = 0; attach(); });
  };
  const observer = new MutationObserver(scheduleAttach);
  observer.observe(document.body, { childList: true, subtree: true });
}

// --- リンク横取り（相対リンクを extension host で解決） ---

function installLinkInterception(): void {
  const handle = (e: MouseEvent) => {
    const anchor = (e.target as HTMLElement | null)?.closest('a') ?? null;
    const href = anchor?.getAttribute('href') ?? null;
    if (!isInternalLink(href)) return;
    // 内部リンク（ファイルを指す相対/ワークスペースルート相対）は、イベント順序に
    // 依存せず確実に止めるため window の capture フェーズで最初に捕捉し、デフォルトの
    // ブラウザ遷移（webview オリジン = vscode-resource URL への遷移）と、他リスナー
    // （VS Code プリロードの外部オープン処理）への伝播を常に遮断する。
    e.preventDefault();
    e.stopImmediatePropagation();
    if (shouldOpenInternalLink({
      mode: currentMode,
      eventType: e.type,
      button: e.button,
      detail: e.detail,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
    })) {
      vscode.postMessage({ type: 'openLink', href });
    }
  };
  // window の capture フェーズ = 最も早く発火（document 上の VS Code プリロードより先）。
  window.addEventListener('click', handle, true);
  window.addEventListener('auxclick', handle, true);
  window.addEventListener('dblclick', handle, true);
}

// --- 起動 ---

/** webview アプリを起動する（旧 createRoot(container).render(<App/>) の置換）。 */
export function startApp(container: HTMLElement): void {
  rootEl = container;
  // embed プレビュー（vanilla）の外部 fetch を拡張ホスト経由に注入（起動時に一度）
  setEmbedProviders(createVsCodeEmbedProviders());
  setWebImportProvider(createWebImportBridgeProvider((message) => vscode.postMessage(message)));
  applyPlantUmlRendererSettings = createPlantUmlRendererSwitch(
    createPlantUmlBridge((message) => vscode.postMessage(message)),
    setPlantUmlRenderer,
  );
  applyTheme();
  window.addEventListener('message', handleMessage);
  window.addEventListener('vscode-save-compare-file', (e: Event) => {
    const content = (e as CustomEvent<string>).detail;
    vscode.postMessage({ type: 'saveCompareFile', content });
  });
  // 右側がドロップやファイル選択で差し替わった。ホストが持つ前の保存先を消させる
  window.addEventListener('vscode-compare-file-replaced', () => {
    vscode.postMessage({ type: 'compareFileReplaced' });
  });
  for (const type of USER_ACTION_EVENTS) {
    document.addEventListener(type, () => contentOrigin.onUserAction(), { capture: true, passive: true });
  }
  installScrollSync();
  installLinkInterception();
  vscode.postMessage({ type: 'ready' });
}
