'use client';

import type { SaveTargetInfo } from '@anytime-markdown/markdown-editor/host/file-ops';
import { clearDraft, readDraft, writeDraft } from '@anytime-markdown/markdown-editor/utils/draft-storage';
import { signIn } from 'next-auth/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { consumeDriveOpenIntent, markDriveOpenIntent } from '../../../lib/driveOpenIntent';
import { consumeGitHubFileOpenAttempt, markGitHubFileOpenAttempt } from '../../../lib/githubPickerIntent';
import { type DriveOpenIntent, parseDriveOpenState } from '../../../lib/driveOpenState';
import { FallbackFileSystemProvider } from '../../../lib/FallbackFileSystemProvider';
import { fetchFileContent } from '../../../lib/githubApi';
import { pickDriveMarkdownFile } from '../../../lib/googlePicker';
import { WebFileSystemProvider } from '../../../lib/WebFileSystemProvider';

interface DriveFileRef {
  fileId: string;
  name: string;
  headRevisionId: string;
}

interface GitHubFileRef {
  repo: string;
  filePath: string;
  branch: string;
  sha: string;
}

interface PendingGitHubCommit {
  file: GitHubFileRef;
  content: string;
}

interface GitHubConflict {
  commit: PendingGitHubCommit;
  message: string;
  latestSha: string;
}

export interface DriveConflict {
  content: string;
  latestHeadRevisionId: string;
}

/** unknown を Record<string, unknown> として安全に読むためのヘルパ（any 禁止のため）。 */
/**
 * 接続前の下書きを空にしたことを覚える印。
 * sessionStorage に置くと、タブごとに印が無い状態から始まり、別のタブを開くたびに
 * 全タブ共有の下書き（localStorage）を空にしてしまう。下書きと同じ localStorage に置く。
 */
const DRAFT_CLEARED_ON_CONNECT_KEY = 'ssoContentCleared';

function hasClearedDraftOnConnect(): boolean {
  try {
    return localStorage.getItem(DRAFT_CLEARED_ON_CONNECT_KEY) === '1';
  } catch (error) {
    console.warn('[useEditorPage] 下書き消去の印を読めませんでした', error);
    // 読めないときは消去済みとして扱い、下書きを残す側へ倒す
    return true;
  }
}

function setClearedDraftOnConnect(cleared: boolean): void {
  try {
    if (cleared) localStorage.setItem(DRAFT_CLEARED_ON_CONNECT_KEY, '1');
    else localStorage.removeItem(DRAFT_CLEARED_ON_CONNECT_KEY);
  } catch (error) {
    console.warn('[useEditorPage] 下書き消去の印を書けませんでした', error);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null;
  return value as Record<string, unknown>;
}

function parseGoogleTokenPayload(value: unknown): string | null {
  const record = asRecord(value);
  const accessToken = record?.accessToken;
  return typeof accessToken === 'string' && accessToken.length > 0 ? accessToken : null;
}

interface DriveContentPayload {
  name: string;
  headRevisionId: string;
  content: string;
}

function parseDriveContentPayload(value: unknown): DriveContentPayload | null {
  const record = asRecord(value);
  if (!record) return null;
  const { name, headRevisionId, content } = record;
  if (typeof name !== 'string' || typeof headRevisionId !== 'string' || typeof content !== 'string') {
    return null;
  }
  return { name, headRevisionId, content };
}

interface DriveCreatePayload {
  fileId: string;
  name: string;
  headRevisionId: string | null;
}

/** POST /api/drive/content の応答（headRevisionId は作成直後 null のことがある）。 */
function parseDriveCreatePayload(value: unknown): DriveCreatePayload | null {
  const record = asRecord(value);
  if (!record) return null;
  const { fileId, name, headRevisionId } = record;
  if (typeof fileId !== 'string' || typeof name !== 'string') return null;
  return { fileId, name, headRevisionId: typeof headRevisionId === 'string' ? headRevisionId : null };
}

function parseDriveHeadRevisionId(value: unknown): string | null {
  const record = asRecord(value);
  const headRevisionId = record?.headRevisionId;
  return typeof headRevisionId === 'string' ? headRevisionId : null;
}


function parseErrorMessage(value: unknown): string | undefined {
  const error = asRecord(value)?.error;
  return typeof error === 'string' ? error : undefined;
}

export interface EditorPageState {
  externalContent: string | undefined;
  externalFileName: string | undefined;
  externalCompareContent: string | null;
  editorKey: number;
  isDirty: boolean;
  saveSnackbar: { message: string; severity: 'success' | 'error' } | null;
  ssoSnackbar: string | null;
  driveConflict: DriveConflict | null;
  githubConflict: boolean;
  /** 現在編集中のコンテンツが Google Drive から開かれたものか（onExternalSave の配線判定に使う）。 */
  hasDriveFile: boolean;
  /**
   * 上書き保存の宛先種別。エディタのツールバー表示（GitHub なら「GitHub にコミット」）に使う。
   * ローカルへ「名前を付けて保存」した後は markdown-editor 側が自動で無効化する。
   */
  externalSaveKind: 'github' | 'drive' | undefined;
  /**
   * 直近に GitHub から開いたファイルの座標（repo / branch / path）。ノート網の取得元に使う。
   * `externalSaveKind === 'github'` のときだけ意味を持つ（他種別へ切替時は stale だが参照側で無視する）。
   */
  githubDoc: { repo: string; branch: string; path: string } | undefined;
  /** GitHub 保存時のコミットメッセージ入力ダイアログ。null は非表示。 */
  commitMessageDialog: { open: boolean; defaultMessage: string } | null;
  driveSaveAsDialog: { open: boolean; defaultName: string } | null;
}

export interface EditorPageActions {
  /** GitHub のファイルを開く。開いた後の上書き保存先も同時に確定する。 */
  handleGitHubOpenFile: (repo: string, filePath: string, branch: string) => Promise<void>;
  /** 保存完了可否を返す（false のとき未保存ガードは新規作成 / 開くを中断する）。 */
  handleExternalSave: (content: string) => Promise<boolean>;
  handleSaveTargetChange: (target: SaveTargetInfo | null) => void;
  handleCompareModeChange: (active: boolean) => void;
  handleContentChange: (content: string) => void;
  setSsoSnackbar: (v: string | null) => void;
  setSaveSnackbar: (v: { message: string; severity: 'success' | 'error' } | null) => void;
  fileSystemProvider: WebFileSystemProvider | FallbackFileSystemProvider | null;
  handleDriveOpen: () => Promise<void>;
  handleSaveToDriveClick: (defaultName: string) => void;
  handleSaveToDriveConfirm: (name: string) => Promise<void>;
  handleSaveToDriveCancel: () => void;
  handleSaveConflictOverwrite: () => Promise<void>;
  handleSaveConflictCancel: () => void;
  handleCommitMessageConfirm: (message: string, remember: boolean) => Promise<void>;
  handleCommitMessageCancel: () => void;
}

interface UseEditorPageOptions {
  /**
   * GitHub OAuth 済みか（`resolveConnectedProviders(session).github`）。
   * `!!session` では Google/Spotify のサインインまで拾ってしまうため boolean で受け取る。
   * `undefined` は「セッション未確定（useSession が loading）」。未接続とは区別する。
   */
  isGitHubConnected: boolean | undefined;
  t: (key: string) => string;
  /**
   * Drive UI の「アプリで開く」「新規」が付与する `?state=` の生値（`useSearchParams` 由来）。
   * null なら OAuth 往復で失われた可能性があるため sessionStorage の intent を見に行く。
   */
  driveOpenState?: string | null;
  /**
   * 未保存の下書きを破棄してよいかの確認。Drive から開く操作は既存の下書きを上書きするため、
   * 破棄の可否を呼び出し側（ダイアログ）に委ねる。未注入なら破棄せず中断する（データ損失を避ける）。
   */
  confirmDiscardDraft?: () => Promise<boolean>;
  /**
   * `/markdown?gh=<owner>/<repo>&branch=<branch>&path=<path>` の直接オープン要求
   * （チケット本文の GitHub .md リンク等が付与するクエリ由来）。接続済みなら即オープン、
   * 未接続ならサインインへ誘導し、クエリ付き callbackUrl で復帰後に自動再開する。
   */
  githubOpenRequest?: { repo: string; branch: string; path: string } | null;
  /** Override fetchFileContent for testing */
  fetchFileFn?: typeof fetchFileContent;
  /** Override fetch for testing */
  fetchFn?: typeof fetch;
  /** Override next-auth signIn for testing */
  signInFn?: (provider: string, options?: { callbackUrl?: string }) => Promise<unknown>;
}

export function useEditorPage({
  isGitHubConnected,
  t,
  driveOpenState = null,
  githubOpenRequest = null,
  confirmDiscardDraft,
  fetchFileFn = fetchFileContent,
  fetchFn = typeof window === 'undefined' ? (undefined as unknown as typeof fetch) : window.fetch.bind(window),
  signInFn = signIn,
}: UseEditorPageOptions): EditorPageState & EditorPageActions {
  const [externalContent, setExternalContent] = useState<string | undefined>(undefined);
  const [externalFileName, setExternalFileName] = useState<string | undefined>(undefined);
  const [githubDoc, setGithubDoc] = useState<{ repo: string; branch: string; path: string } | undefined>(undefined);
  const [externalCompareContent, setExternalCompareContent] = useState<string | null>(null);
  // 値は参照されない（比較モードの分岐は markdown-editor 側が持つ）。setter のみ使う。
  const [, setCompareModeOpen] = useState(false);
  const [editorKey, setEditorKey] = useState(0);
  const selectedFileRef = useRef<GitHubFileRef | null>(null);
  const driveFileRef = useRef<DriveFileRef | null>(null);
  const originalContentRef = useRef<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [saveSnackbar, setSaveSnackbar] = useState<{ message: string; severity: 'success' | 'error' } | null>(null);
  const [driveConflict, setDriveConflict] = useState<DriveConflict | null>(null);
  const [githubConflict, setGitHubConflict] = useState<GitHubConflict | null>(null);
  /** 競合を取り消した後、同じファイルの選び直しで最新版を取得するための印。 */
  const githubReloadNeededRef = useRef(false);
  const [hasDriveFile, setHasDriveFile] = useState(false);
  /**
   * Drive ファイル参照の唯一の更新経路。`hasDriveFile` は `driveFileRef.current != null` の
   * 派生値であり、片方だけを代入できると必ず乖離する。単独代入を禁じるため常にこれを使う。
   */
  const setDriveFile = useCallback((ref: DriveFileRef | null) => {
    driveFileRef.current = ref;
    setHasDriveFile(ref != null);
  }, []);
  /** 直近に handleContentChange へ渡された全文（保存元を問わず常に最新化）。Drive への新規保存の内容取得に使う。 */
  const currentContentRef = useRef<string>('');
  /** コミットメッセージや競合確認を待つ handleExternalSave の resolver。 */
  const pendingCommitResolveRef = useRef<((saved: boolean) => void) | null>(null);
  const [commitMessageDialog, setCommitMessageDialog] = useState<{ open: boolean; defaultMessage: string } | null>(null);
  const pendingCommitContentRef = useRef<PendingGitHubCommit | null>(null);
  const settlePendingCommit = useCallback((saved: boolean) => {
    const resolve = pendingCommitResolveRef.current;
    pendingCommitResolveRef.current = null;
    pendingCommitContentRef.current = null;
    resolve?.(saved);
  }, []);
  /** 「次回から同じメッセージを使う」チェック時に保持するメッセージ（セッション内のみ）。 */
  const rememberedCommitMessageRef = useRef<string | null>(null);
  const [externalSaveKind, setExternalSaveKind] = useState<'github' | 'drive' | undefined>(undefined);
  const [driveSaveAsDialog, setDriveSaveAsDialog] = useState<{ open: boolean; defaultName: string } | null>(null);
  /**
   * Drive UI からのブートストラップを開始済みか。二重起動を防ぐほか、
   * 後から解決する GitHub セッションが読み込み済みの本文を空へ戻すのも防ぐ。
   */
  const driveBootstrapRef = useRef(false);
  /** Drive の「新規」経由で開いたときの親フォルダ。初回保存時に parentId として送る。 */
  const pendingParentIdRef = useRef<string | null>(null);

  // エディタページでのみ body に editor-page クラスを付与し overflow: hidden を適用
  useEffect(() => {
    document.body.classList.add('editor-page');
    return () => { document.body.classList.remove('editor-page'); };
  }, []);

  // GitHub へ接続した後の最初の表示で、接続前の下書きを空にする。切断中の表示で印を消す。
  // externalContent を "" にして空を見せる形にはしない。page.tsx は externalContent が
  // undefined のときだけ下書きを保存するため、ファイルを選ばずに書いた文章が再読み込みで消える。
  useEffect(() => {
    // 接続の状態が決まる前（undefined）は何も判断しない
    if (isGitHubConnected === undefined) return;
    if (!isGitHubConnected) {
      setClearedDraftOnConnect(false);
      return;
    }
    // Drive から開いた本文を、後から解決した GitHub セッションが空へ戻さないようにする。
    if (driveBootstrapRef.current) return;
    if (hasClearedDraftOnConnect()) return;
    setClearedDraftOnConnect(true);
    if (selectedFileRef.current) {
      clearDraft(); // 失敗時のログは draftStorage 側で出る
      return;
    }
    // 下書きを消すと既定の案内文が出る。空の下書きを書いて、空のエディタから始める
    writeDraft('');
    setEditorKey((k) => k + 1);
  }, [isGitHubConnected]);

  const handleContentChange = useCallback((content: string) => {
    currentContentRef.current = content;
    if (originalContentRef.current != null) {
      setIsDirty(content !== originalContentRef.current);
    }
  }, []);

  const fileSystemProvider = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const web = new WebFileSystemProvider();
    return web.supportsDirectAccess ? web : new FallbackFileSystemProvider();
  }, []);

  // GitHub の接続/切断時にエディタを空の初期状態にリセットする。
  // Google（Drive）や Spotify のサインインでは発火させない（本文が消えるため）。
  const prevGitHubConnectedRef = useRef<boolean | undefined>(isGitHubConnected);
  const [ssoSnackbar, setSsoSnackbar] = useState<string | null>(null);
  useEffect(() => {
    // セッション未確定の間は何も判断しない。確定した最初の値は「接続イベント」ではないので
    // 記録するだけで通知もリセットもしない（リロードのたびに snackbar が出るのを防ぐ）。
    if (isGitHubConnected === undefined) return;
    const wasLoggedIn = prevGitHubConnectedRef.current;
    prevGitHubConnectedRef.current = isGitHubConnected;
    if (wasLoggedIn === undefined || wasLoggedIn === isGitHubConnected) return;
    const isNowLoggedIn = isGitHubConnected;
    selectedFileRef.current = null;
    setDriveFile(null);
    setExternalContent(undefined);
    setExternalFileName(undefined);
    setExternalCompareContent(null);
    setEditorKey((k) => k + 1);
    rememberedCommitMessageRef.current = null;
    setCommitMessageDialog(null);
    setGitHubConflict(null);
    settlePendingCommit(false);
    setExternalSaveKind(undefined);
    if (isNowLoggedIn && !wasLoggedIn) {
      setSsoSnackbar(t('githubConnected'));
    } else if (!isNowLoggedIn && wasLoggedIn) {
      setSsoSnackbar(t('githubDisconnected'));
    }
  }, [isGitHubConnected, t, setDriveFile, settlePendingCommit]);

  const handleGitHubOpenFile = useCallback(async (repo: string, filePath: string, branch: string) => {
    const prev = selectedFileRef.current;
    const isSameFile = prev?.repo === repo && prev?.filePath === filePath && prev?.branch === branch;
    // 競合を取り消した後は、同じファイルでも最新版を取り直す。未保存の編集があるときは
    // 取り直さない。確認なしに本文を置き換えると、競合で保存できなかった編集が消える
    // （その場合も、次の保存でもう一度競合のダイアログが出て上書きを選べる）。
    const reloadSameFile = githubReloadNeededRef.current
      && currentContentRef.current === originalContentRef.current;
    if (!isSameFile || reloadSameFile) {
      // 先に fetch を成功させてから選択状態を切り替える。先に切り替えると、fetch 失敗時に
      // 保存先だけ新パスを指し、開いたままの旧本文が新パスへコミットされ得る。
      let file: Awaited<ReturnType<typeof fetchFileContent>>;
      try {
        file = await fetchFileFn(repo, filePath, branch);
      } catch (error) {
        console.error(`[${new Date().toISOString()}] [ERROR] GitHub file open failed (${repo}/${filePath}@${branch}):`, error);
        setSaveSnackbar({ message: t('githubLoadError'), severity: 'error' });
        return;
      }
      // 取得を待つ間に編集されたら、取得した本文で置き換えない（印は残し、次の機会に取り直す）
      if (isSameFile && currentContentRef.current !== originalContentRef.current) return;
      const { content, sha } = file;
      githubReloadNeededRef.current = false;
      selectedFileRef.current = { repo, filePath, branch, sha };
      setGithubDoc({ repo, branch, path: filePath });
      setDriveFile(null);
      setExternalSaveKind('github');
      setIsDirty(false);
      originalContentRef.current = content;
      writeDraft(content);
      setExternalContent(undefined);
      setExternalFileName(filePath.split("/").pop() ?? filePath);
      setExternalCompareContent(null);
      setEditorKey((k) => k + 1);
      return;
    }
    // 同一ファイルの再選択: 本文は開いたまま、保存先だけ GitHub へ戻す（Drive から切替後の復帰）
    setGithubDoc({ repo, branch, path: filePath });
    setDriveFile(null);
    setExternalSaveKind('github');
  }, [fetchFileFn, setDriveFile, t]);

  // `?gh=` クエリからの直接オープン（チケット本文の GitHub .md リンク等）。
  // 開くファイルはクエリが持ち続けるため、sessionStorage には「サインインへ誘導済み」の
  // 事実だけを記録する（未接続のまま戻ってきたときの再誘導ループ防止）。
  const githubOpenBootstrapRef = useRef(false);
  useEffect(() => {
    if (!githubOpenRequest || githubOpenBootstrapRef.current) return;
    // セッション未確定（loading）の間は判断しない。接続有無が確定してから 1 回だけ動く。
    if (isGitHubConnected === undefined) return;
    githubOpenBootstrapRef.current = true;
    if (isGitHubConnected) {
      consumeGitHubFileOpenAttempt(); // サインイン復帰の成功経路: 誘導済みフラグを掃除
      void handleGitHubOpenFile(githubOpenRequest.repo, githubOpenRequest.path, githubOpenRequest.branch);
      return;
    }
    if (consumeGitHubFileOpenAttempt()) {
      // 誘導したのに未接続で戻った（キャンセル・失敗）。再誘導せずエラーで知らせる。
      setSaveSnackbar({ message: t('githubOpenSignInRequired'), severity: 'error' });
      return;
    }
    markGitHubFileOpenAttempt();
    void signInFn('github', { callbackUrl: window.location.href });
  }, [githubOpenRequest, isGitHubConnected, handleGitHubOpenFile, signInFn, t]);

  /**
   * Drive への PUT を実行する。409（他所での更新）は driveConflict へ委譲する。
   * 戻り値は保存が完了したか（未保存ガードが本文を破棄してよいかの判定に使う）。
   */
  const performDriveSave = useCallback(async (content: string, headRevisionId: string): Promise<boolean> => {
    const drive = driveFileRef.current;
    if (!drive) return false;
    // 応答を待つ間の編集を見分けるため、送信時点の本文を控える
    const contentWhenSent = currentContentRef.current;
    const res = await fetchFn('/api/drive/content', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileId: drive.fileId, content, headRevisionId }),
    });
    if (res.status === 409) {
      const data = await res.json().catch(() => null);
      const latestHeadRevisionId = parseDriveHeadRevisionId(data) ?? headRevisionId;
      setDriveConflict({ content, latestHeadRevisionId });
      return false;
    }
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const nextHeadRevisionId = parseDriveHeadRevisionId(data) ?? drive.headRevisionId;
      setDriveFile({ ...drive, headRevisionId: nextHeadRevisionId });
      originalContentRef.current = content;
      setIsDirty(currentContentRef.current !== contentWhenSent);
      setSaveSnackbar({ message: t('fileSaved'), severity: 'success' });
      return true;
    }
    const err = parseErrorMessage(await res.json().catch(() => null));
    console.warn('Failed to save to Drive:', err);
    setSaveSnackbar({ message: t('driveSaveError'), severity: 'error' });
    return false;
  }, [t, fetchFn, setDriveFile]);

  const performGitHubSave = useCallback(async (commit: PendingGitHubCommit, message: string, sha = commit.file.sha) => {
    const { file, content } = commit;
    if (pendingCommitContentRef.current !== commit) return;
    if (selectedFileRef.current !== file || !sha) {
      settlePendingCommit(false);
      return;
    }
    // 応答を待つ間の編集を見分けるため、送信時点の本文を控える
    const contentWhenSent = currentContentRef.current;
    try {
      const res = await fetchFn('/api/github/content', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: file.repo, path: file.filePath, content, branch: file.branch, message, sha }),
      });
      const data: unknown = await res.json();
      if (pendingCommitContentRef.current !== commit) return;
      if (selectedFileRef.current !== file) {
        settlePendingCommit(false);
        return;
      }
      const nextSha = asRecord(data)?.sha;
      if (typeof nextSha === 'string' && nextSha) {
        if (res.status === 409) {
          // 確認前に保持中の sha を更新すると、取り消した後の保存で競合を検知できなくなる。
          setSaveSnackbar(null);
          setGitHubConflict({ commit, message, latestSha: nextSha });
          return;
        }
        if (res.ok) {
          file.sha = nextSha;
          originalContentRef.current = content;
          setIsDirty(currentContentRef.current !== contentWhenSent);
          setSaveSnackbar({ message: t('fileSaved'), severity: 'success' });
          settlePendingCommit(true);
          return;
        }
      }
      console.warn('GitHub への保存に失敗しました', res.status, parseErrorMessage(data));
    } catch (error) {
      console.warn('GitHub への保存に失敗しました', error);
    }
    if (pendingCommitContentRef.current === commit) {
      setSaveSnackbar({ message: t('saveError'), severity: 'error' });
      settlePendingCommit(false);
    }
  }, [t, fetchFn, settlePendingCommit]);

  const handleSaveConflictOverwrite = useCallback(async () => {
    if (githubConflict) {
      setGitHubConflict(null);
      await performGitHubSave(githubConflict.commit, githubConflict.message, githubConflict.latestSha);
    } else if (driveConflict) {
      setDriveConflict(null);
      await performDriveSave(driveConflict.content, driveConflict.latestHeadRevisionId);
    }
  }, [githubConflict, driveConflict, performGitHubSave, performDriveSave]);

  const handleSaveConflictCancel = useCallback(() => {
    if (githubConflict) {
      githubReloadNeededRef.current = true;
      setGitHubConflict(null);
      settlePendingCommit(false);
    } else {
      setDriveConflict(null);
    }
  }, [githubConflict, settlePendingCommit]);

  /**
   * エディタからの保存要求。保存が完了したかを返す（false なら未保存ガードは新規作成 / 開くを中断する）。
   * GitHub 経路はコミットメッセージと競合確認を待ち、取り消しで false を返す。
   */
  const handleExternalSave = useCallback(async (content: string): Promise<boolean> => {
    if (driveFileRef.current) {
      return performDriveSave(content, driveFileRef.current.headRevisionId);
    }
    const sel = selectedFileRef.current;
    if (!sel) {
      // 上書き先が無い（GitHub にサインイン済みだがファイル未選択・Drive 未保存）。黙って false を
      // 返すと「保存したつもり」で dirty だけが残るため、次に取るべき操作を案内する。
      console.warn('External save requested with no target (no Drive file, no GitHub file selected)');
      setSaveSnackbar({ message: t('saveNoTarget'), severity: 'error' });
      return false;
    }
    if (pendingCommitResolveRef.current) return false;
    const commit = { file: sel, content };
    return new Promise<boolean>((resolve) => {
      pendingCommitContentRef.current = commit;
      pendingCommitResolveRef.current = resolve;
      const message = rememberedCommitMessageRef.current;
      if (message != null) {
        void performGitHubSave(commit, message);
      } else {
        setCommitMessageDialog({ open: true, defaultMessage: `Update ${sel.filePath}` });
      }
    });
  }, [performDriveSave, performGitHubSave, t]);

  /**
   * エディタの保存先が変化したときの追従。ローカルへ「名前を付けて保存」すると以後の上書き保存は
   * ローカルへ行くため、外部保存の参照（Drive のファイル・GitHub の選択ファイル）を破棄する。
   * 破棄しないと `handleExternalSave` が古い宛先へ書き戻してしまう。
   */
  const handleSaveTargetChange = useCallback((target: SaveTargetInfo | null) => {
    if (target?.kind !== 'local') return;
    setDriveFile(null);
    setExternalSaveKind(undefined);
    selectedFileRef.current = null;
    // ファイル名の正本はエディタ（fileOpsController）側へ移る。prop で上書きしない。
    setExternalFileName(undefined);
  }, [setDriveFile]);

  /** コミットメッセージダイアログ確定: 保留中の保存を実行し、チェック時は以降のメッセージを記憶する。 */
  const handleCommitMessageConfirm = useCallback(async (message: string, remember: boolean) => {
    const commit = pendingCommitContentRef.current;
    if (!commit) return;
    setCommitMessageDialog(null);
    if (remember) {
      rememberedCommitMessageRef.current = message;
    }
    await performGitHubSave(commit, message);
  }, [performGitHubSave]);

  /** コミットメッセージダイアログのキャンセル: 保存を中断し、成功通知は出さない。 */
  const handleCommitMessageCancel = useCallback(() => {
    setCommitMessageDialog(null);
    settlePendingCommit(false);
  }, [settlePendingCommit]);

  /** Google の同意画面へ遷移する。起動自体に失敗した場合のみ snackbar で通知する。 */
  const startGoogleSignIn = useCallback(async () => {
    try {
      await signInFn('google', { callbackUrl: window.location.href });
    } catch (err) {
      console.warn('Failed to start Google sign-in:', err);
      setSaveSnackbar({ message: t('driveSignInRequired'), severity: 'error' });
    }
  }, [signInFn, t]);

  /** 保存メニューの「Google Drive に保存」: ファイル名入力ダイアログを開く。 */
  const handleSaveToDriveClick = useCallback((defaultName: string) => {
    setDriveSaveAsDialog({ open: true, defaultName });
  }, []);

  const handleSaveToDriveCancel = useCallback(() => {
    setDriveSaveAsDialog(null);
  }, []);

  /**
   * Drive 上に新規ファイルを作成し、以後の上書き保存先を新ファイルへ切り替える。
   * `drive.file` スコープではアプリが作成したファイルは Picker を経由せず操作できる。
   */
  const handleSaveToDriveConfirm = useCallback(async (name: string) => {
    setDriveSaveAsDialog(null);
    const parentId = pendingParentIdRef.current;
    const res = await fetchFn('/api/drive/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        content: currentContentRef.current,
        // Drive の「新規」から起動したときだけ、指定フォルダ配下に作る。
        ...(parentId ? { parentId } : {}),
      }),
    });
    if (res.status === 401) {
      // 未サインイン。開く経路と同じく同意画面へ誘導する。
      await startGoogleSignIn();
      return;
    }
    if (!res.ok) {
      const detail = parseErrorMessage(await res.json().catch(() => null));
      console.warn(`Failed to create Drive file (${res.status}):`, detail);
      setSaveSnackbar({ message: t('driveCreateError'), severity: 'error' });
      return;
    }
    const payload = parseDriveCreatePayload(await res.json().catch(() => null));
    if (!payload) {
      console.warn('Failed to create Drive file: unexpected payload shape');
      setSaveSnackbar({ message: t('driveCreateError'), severity: 'error' });
      return;
    }

    setDriveFile({
      fileId: payload.fileId,
      name: payload.name,
      headRevisionId: payload.headRevisionId ?? '',
    });
    setExternalSaveKind('drive');
    // 親フォルダ指定は新規作成の一度きり。以後の上書き保存は fileId で行う。
    pendingParentIdRef.current = null;
    selectedFileRef.current = null;
    originalContentRef.current = currentContentRef.current;
    setIsDirty(false);
    setExternalFileName(payload.name);
    setSaveSnackbar({ message: t('fileSaved'), severity: 'success' });
  }, [fetchFn, t, startGoogleSignIn, setDriveFile]);

  /**
   * Drive の fileId から本文を読み込み、エディタと以後の上書き保存先を Drive へ切り替える。
   * Picker 経由と Drive UI の「アプリで開く」経由の共通経路。読み込めたとき true を返す。
   * 保存先種別（`externalSaveKind`）の設定をここに閉じ込め、呼び出し側での設定漏れを防ぐ。
   */
  const loadDriveFileIntoEditor = useCallback(async (fileId: string): Promise<boolean> => {
    const contentRes = await fetchFn(`/api/drive/content?fileId=${encodeURIComponent(fileId)}`);
    if (!contentRes.ok) {
      const detail = parseErrorMessage(await contentRes.json().catch(() => null));
      console.warn(`Failed to load Drive file (${contentRes.status}):`, detail);
      setSaveSnackbar({ message: t('driveLoadError'), severity: 'error' });
      return false;
    }
    const payload = parseDriveContentPayload(await contentRes.json().catch(() => null));
    if (!payload) {
      console.warn('Failed to load Drive file: unexpected payload shape');
      setSaveSnackbar({ message: t('driveLoadError'), severity: 'error' });
      return false;
    }

    setDriveFile({ fileId, name: payload.name, headRevisionId: payload.headRevisionId });
    setExternalSaveKind('drive');
    // 「新規」で立てた親フォルダを既存ファイルへ持ち越さない（以後の保存は fileId で行う）。
    pendingParentIdRef.current = null;
    selectedFileRef.current = null;
    setIsDirty(false);
    originalContentRef.current = payload.content;
    writeDraft(payload.content);
    setExternalContent(undefined);
    setExternalFileName(payload.name);
    setExternalCompareContent(null);
    setEditorKey((k) => k + 1);
    return true;
  }, [fetchFn, t, setDriveFile]);

  /** Google Picker で Drive 上の Markdown ファイルを選択し、本文を読み込んでエディタへ反映する。 */
  const handleDriveOpen = useCallback(async () => {
    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_API_KEY ?? '';
    // appId（Cloud プロジェクト番号）は drive.file スコープでの許可付与に必須。
    const appId = process.env.NEXT_PUBLIC_GOOGLE_APP_ID ?? '';
    if (!apiKey || !appId) {
      setSaveSnackbar({ message: t('driveApiKeyMissing'), severity: 'error' });
      return;
    }
    const tokenRes = await fetchFn('/api/auth/google-token');
    const accessToken = tokenRes.ok
      ? parseGoogleTokenPayload(await tokenRes.json().catch(() => null))
      : null;
    if (!accessToken) {
      // 未サインイン（401）またはトークン欠落。エラー表示ではなく Google の同意画面へ誘導する。
      // callbackUrl で編集中のページへ戻す（本文は localStorage に退避済み）。
      await startGoogleSignIn();
      return;
    }

    const picked = await pickDriveMarkdownFile(accessToken, apiKey, appId);
    if (!picked) return;

    await loadDriveFileIntoEditor(picked.fileId);
  }, [fetchFn, t, startGoogleSignIn, loadDriveFileIntoEditor]);

  /** Drive の「新規」から起動したときの空文書。保存先は初回保存まで確定しない。 */
  const startNewDriveDocument = useCallback((folderId: string | null) => {
    pendingParentIdRef.current = folderId;
    setDriveFile(null);
    setExternalSaveKind(undefined);
    selectedFileRef.current = null;
    originalContentRef.current = '';
    currentContentRef.current = '';
    setIsDirty(false);
    writeDraft('');
    setExternalContent('');
    setExternalFileName(undefined);
    setExternalCompareContent(null);
    setEditorKey((k) => k + 1);
  }, [setDriveFile]);

  /**
   * 未保存の下書きがあるかを返す。Drive からの起動は既存の下書きを上書きするため、
   * 破棄してよいかを呼び出し側に確認する。確認手段が無ければ破棄しない。
   */
  const mayDiscardDraft = useCallback(async (): Promise<boolean> => {
    if (readDraft('').length === 0) return true;
    if (!confirmDiscardDraft) return false;
    return confirmDiscardDraft();
  }, [confirmDiscardDraft]);

  /**
   * Drive UI の `?state=` からエディタを起動する。
   * 未サインインなら state を sessionStorage へ退避してから同意画面へ送る。
   * `callbackUrl` に state 付き URL を渡してはいるが、OAuth 往復で欠落しても復元できるようにする。
   */
  const bootstrapFromDrive = useCallback(async (intent: DriveOpenIntent, rawState: string) => {
    if (!(await mayDiscardDraft())) {
      setSaveSnackbar({ message: t('driveOpenDraftBlocked'), severity: 'error' });
      return;
    }

    const tokenRes = await fetchFn('/api/auth/google-token');
    const accessToken = tokenRes.ok
      ? parseGoogleTokenPayload(await tokenRes.json().catch(() => null))
      : null;
    if (!accessToken) {
      markDriveOpenIntent(rawState);
      await startGoogleSignIn();
      return;
    }

    if (intent.action === 'create') {
      startNewDriveDocument(intent.folderId);
      return;
    }
    await loadDriveFileIntoEditor(intent.fileId);
  }, [mayDiscardDraft, fetchFn, t, startGoogleSignIn, startNewDriveDocument, loadDriveFileIntoEditor]);

  // Drive UI からの起動を一度だけ処理する。URL の state が無ければ OAuth 往復前の intent を見る。
  useEffect(() => {
    if (driveBootstrapRef.current) return;
    // OAuth 往復から URL の state を保ったまま復帰しても退避物が残らないよう、無条件に消費する。
    const stored = consumeDriveOpenIntent();
    const rawState = driveOpenState ?? stored;
    const intent = parseDriveOpenState(rawState);
    if (!intent || rawState === null) return;

    driveBootstrapRef.current = true;
    void bootstrapFromDrive(intent, rawState);
  }, [driveOpenState, bootstrapFromDrive]);

  const handleCompareModeChange = useCallback((active: boolean) => {
    setCompareModeOpen(active);
  }, []);

  return {
    externalContent,
    externalFileName,
    externalCompareContent,
    editorKey,
    isDirty,
    saveSnackbar,
    ssoSnackbar,
    driveConflict,
    githubConflict: githubConflict !== null,
    hasDriveFile,
    externalSaveKind,
    githubDoc,
    commitMessageDialog,
    driveSaveAsDialog,
    handleGitHubOpenFile,
    handleExternalSave,
    handleSaveTargetChange,
    handleCompareModeChange,
    handleContentChange,
    setSsoSnackbar,
    setSaveSnackbar,
    fileSystemProvider,
    handleDriveOpen,
    handleSaveToDriveClick,
    handleSaveToDriveConfirm,
    handleSaveToDriveCancel,
    handleSaveConflictOverwrite,
    handleSaveConflictCancel,
    handleCommitMessageConfirm,
    handleCommitMessageCancel,
  };
}
