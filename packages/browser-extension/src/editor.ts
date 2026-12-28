/**
 * 拡張ページ（editor.html）のエントリ。
 *
 * `@anytime-markdown/markdown-rich-editor/element` を import すると
 * `<anytime-markdown-rich-editor>` Custom Element が登録される（副作用 import）。
 * mermaid / katex / plantuml / math / graph に対応する rich 版。
 *
 * 軽量なプレーン版に戻す場合は `@anytime-markdown/markdown-editor/element`
 * （`<anytime-markdown-editor>`）に差し替える。
 *
 * 要素は `options` を connect 前に渡すため JS で生成する（属性で表現できない
 * sideToolbar / hide 等を一度の mount で反映するため）。
 */
import "@anytime-markdown/markdown-rich-editor/element";
import { WebFileSystemProvider } from "@anytime-markdown/markdown-editor/fs/web-file-system-provider";
import { DriveFileSystemProvider } from "@anytime-markdown/markdown-editor/fs/drive-file-system-provider";
import type { CapturedPage } from "@anytime-markdown/markdown-editor/web-import/capture-page";
import { createDriveSession, toDriveTarget } from "./driveSave";
import {
  createDraft,
  draftIdFromSearch,
  draftKey,
  draftSearch,
  holdDraft,
  pruneDrafts,
  readDraft,
  saveMakingRoom,
  type DriveTarget,
} from "./drafts";
import { getItems, getRuntimeError, type StorageArea } from "./storage";

/**
 * 本拡張で WC に渡す最小オプション型（このファイルは esbuild トランスパイルのみで
 * 型検査を受けないため、必要な口だけを局所定義する）。
 */
interface RichEditorElement extends HTMLElement {
  options: {
    sideToolbar?: boolean;
    hide?: { explorer?: boolean };
    fileSystemProvider?: WebFileSystemProvider;
    /** 外部（Drive）から開いた文書の名前。onExternalSave と組で渡す。 */
    fileName?: string;
    onExternalSave?: (content: string) => Promise<boolean>;
    onSaveTargetChange?: (target: { kind: "local" | "external" } | null) => void;
    /** false なら、前回の保存先を復元せず、この文書の保存先も記憶しない。 */
    persistSaveTarget?: boolean;
    /**
     * light/dark テーマ切替コールバック。これを渡すとサイドツールバーに
     * 太陽/月のテーマ切替アイコンが表示される（web-app と同じ仕組み）。
     */
    onThemeModeChange?: (mode: "light" | "dark") => void;
  };
  value: string;
}

const STORAGE_KEY = "anytime-markdown:last-document";
/** 選択した light/dark テーマの保存先。再起動後に復元する。 */
const THEME_KEY = "anytime-markdown:theme";
/**
 * 拡張の右クリックメニュー（background.js）が置く、表示中ページの
 * Markdown 化結果の一時保存先。editor.html?import=1 起動時にのみ読み取り、
 * 取り込み後は自動保存復元より優先したうえで即座に削除する。
 */
const PENDING_IMPORT_KEY = "pendingImport";
/**
 * 拡張の右クリックメニューが Drive ファイル URL 上で押された際に background.js が置く、
 * 書き戻し対象の fileId 一時保存先。editor.html?driveImport=1 起動時にのみ読み取り、
 * 取り込み後は即座に削除する。
 */
const PENDING_DRIVE_FILE_KEY = "pendingDriveFile";
/** 自動保存のデバウンス。chrome.storage の書込みスロットリング回避。 */
const SAVE_DEBOUNCE_MS = 500;

/** 使用する chrome.identity の口だけを構造的に表す（@types/chrome 非依存）。 */
interface IdentityArea {
  getAuthToken(
    details: { interactive: boolean },
    callback: (token?: string) => void,
  ): void;
}

/** chrome.storage.local（拡張コンテキスト外では undefined）。 */
function getStorage(): StorageArea | undefined {
  return (globalThis as { chrome?: { storage?: { local?: StorageArea } } }).chrome
    ?.storage?.local;
}

/** chrome.identity（拡張コンテキスト外・identity 権限未付与時は undefined）。 */
function getIdentity(): IdentityArea | undefined {
  return (globalThis as { chrome?: { identity?: IdentityArea } }).chrome?.identity;
}

/**
 * chrome.identity.getAuthToken を Promise 化する（interactive: true で同意 UI 表示）。
 * identity 権限が無い / トークン取得失敗の場合はコンテキストを含む Error を投げる
 * （silent catch 禁止。呼び出し元でログ＋グレースフルデグラデーションに回す）。
 */
function getDriveAuthToken(): Promise<string> {
  const identity = getIdentity();
  if (!identity) {
    return Promise.reject(
      new Error(
        `[${new Date().toISOString()}] chrome.identity が利用できません（identity 権限未付与の可能性）`,
      ),
    );
  }
  return new Promise((resolve, reject) => {
    identity.getAuthToken({ interactive: true }, (token) => {
      const err = getRuntimeError();
      if (err || !token) {
        reject(
          new Error(
            `[${new Date().toISOString()}] Drive 認証トークンの取得に失敗しました: ${
              err?.message ?? "token is empty"
            }`,
          ),
        );
        return;
      }
      resolve(token);
    });
  });
}

/**
 * 失敗を画面に出す。console だけでは、閉じるまで利用者が気付けない。
 * 種類ごとに分けるのは、自動保存の成功で Drive の失敗の知らせを消さないため。
 */
function showNotice(kind: "autosave" | "drive" | "launch", message: string | null): void {
  const id = `am-notice-${kind}`;
  document.getElementById(id)?.remove();
  if (message === null) return;
  const notice = document.createElement("div");
  notice.id = id;
  notice.setAttribute("role", "alert");
  notice.style.cssText =
    `position:fixed;left:50%;bottom:${kind === "drive" ? 88 : 40}px;transform:translateX(-50%);z-index:2147483647;` +
    "max-width:80vw;padding:8px 16px;border-radius:4px;background:#b3261e;color:#fff;font:14px sans-serif;";
  notice.textContent = message;
  document.body.appendChild(notice);
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** 書き込みを順に行うための列。やり直しを挟んでも、古い本文が後から書かれないようにする。 */
let saving: Promise<unknown> = Promise.resolve();

/** 自動保存を書き込む。失敗したら画面に知らせ、次に書き込めたら消す。 */
function saveNow(items: Record<string, unknown>, onSaved?: () => void): Promise<void> {
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  const next = saving.then(async () => {
    const storage = getStorage();
    if (!storage) return;
    const saved = await saveMakingRoom(storage, items);
    showNotice("autosave", saved ? null : "自動保存できませんでした。閉じる前に、ファイルへ保存してください。");
    if (saved) onSaved?.();
  });
  saving = next.catch((error: unknown) => console.warn("[anytime-markdown] 自動保存に失敗しました", error));
  return next;
}

/** 編集内容を debounce して保存する。 */
function scheduleSave(produce: () => Promise<void>): void {
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    produce().catch((error: unknown) => console.warn("[anytime-markdown] 自動保存に失敗しました", error));
  }, SAVE_DEBOUNCE_MS);
}

/**
 * 選択した light/dark テーマを chrome.storage.local に保存する。
 * 切替は低頻度のため debounce せず即時保存する。
 */
function saveTheme(mode: "light" | "dark"): void {
  const storage = getStorage();
  if (!storage) return;
  storage.set({ [THEME_KEY]: mode }, () => {
    const err = getRuntimeError();
    if (err) {
      console.warn(
        `[anytime-markdown] テーマの保存に失敗しました: ${err.message ?? "unknown error"}`,
      );
    }
  });
}

/**
 * rich エディタ要素を生成して #editor-root にマウントする。
 * 編集内容・選択テーマは chrome.storage.local に自動保存し、再起動後に復元する。
 *
 * @param draft 取り込んだ文書の下書き。指定時は自動保存を下書きへ書き、前回の保存先
 *   （ファイル名とハンドル）を引き継がない。`drive` があれば上書き保存を Drive へ書き戻す。
 *   省略時はツールバー起動の共有の自動保存を使う。
 */
function createEditor(
  initialContent: string,
  initialTheme: "light" | "dark",
  draft?: { id: string; drive?: DriveTarget },
): void {
  const root = document.getElementById("editor-root");
  if (!root) return;

  const localProvider = new WebFileSystemProvider();
  const session = draft?.drive
    ? createDriveSession(draft.drive, {
      provider: createDriveProvider(),
      saveElsewhere: async (content) => (await localProvider.saveAs(content)) !== null,
      // 版が進んだので、下書きの版も合わせる。古い版のままだと再読み込み後に偽の競合が出る
      onSaved: () => {
        showNotice("drive", null);
        void persist();
      },
      onLeave: () => {
        showNotice("drive", null);
        void persist();
      },
      onError: (error) => {
        console.error(`[${new Date().toISOString()}] [ERROR] Drive への保存に失敗しました: `, error);
        showNotice("drive", "Drive に保存できませんでした。もう一度保存するか、名前を付けてローカルに保存してください。");
      },
    })
    : undefined;
  /** 最後に分かっている本文。Drive への保存中に進んだ編集を、保存した時点の本文で戻さないために持つ。 */
  let latest = initialContent;
  const persist = (): Promise<void> =>
    draft
      ? saveNow({ [draftKey(draft.id)]: createDraft(latest, session?.target()) }, () => showDraftUrl(draft.id))
      : saveNow({ [STORAGE_KEY]: latest });

  const el = document.createElement("anytime-markdown-rich-editor") as RichEditorElement;
  el.setAttribute("theme", initialTheme);
  el.setAttribute("locale", "ja");
  // web-app と同様に右端の縦サイドツールバー（アウトライン / コメント / 設定）を表示する。
  // hide.explorer は上部ツールバーの explorer トグル（fileSystemProvider 未配線で無意味）を
  // 抑止する。サイドツールバー側の explorer ボタンは onToggleExplorer 未配線のため元々描画されない。
  // File System Access API で .md を開く / 上書き保存 / 名前を付けて保存を有効化する
  // （拡張ページは secure context のため showOpenFilePicker / createWritable が使える）。
  // これにより toolbar の 開く / 保存 / 別名保存 アイコンが有効になる。
  // web-app と同じく onThemeModeChange を配線するとサイドツールバーに light/dark
  // 切替アイコンが表示される。切替時は `theme` 属性を更新（WC が editor 本文・chrome
  // トークン・アイコンを同期）し、選択を storage に永続化する。
  // host の themeMode は callback 内で直接は更新せず、属性 set → attributeChangedCallback
  // → handle.update({themeMode}) 経由で逆流同期される（次回トグルの基準値もこれで整う）。
  el.options = {
    sideToolbar: true,
    hide: { explorer: true },
    fileSystemProvider: localProvider,
    persistSaveTarget: draft === undefined,
    ...(session && draft?.drive
      ? {
        fileName: draft.drive.name,
        onExternalSave: (content: string) => {
          latest = content;
          return session.save(content);
        },
        onSaveTargetChange: session.onSaveTargetChange,
      }
      : {}),
    onThemeModeChange: (mode) => {
      el.setAttribute("theme", mode);
      saveTheme(mode);
    },
  };
  if (initialContent) el.value = initialContent;

  el.addEventListener("change", (event) => {
    const detail = (event as CustomEvent<{ value: string }>).detail;
    if (detail?.value === undefined) return;
    latest = detail.value;
    scheduleSave(persist);
  });

  // options / value を connect 前に確定させてから append（単一 mount）。
  root.appendChild(el);
}

/** storage 値を light/dark に正規化する（不正値・未設定は light）。 */
function normalizeTheme(value: unknown): "light" | "dark" {
  return value === "dark" ? "dark" : "light";
}

/** URL に `?import=1` が付与されているか（background.js が付ける取り込み起動フラグ）。 */
function hasPendingImportParam(): boolean {
  return new URLSearchParams(globalThis.location.search).get("import") === "1";
}

/** URL に `?driveImport=1` が付与されているか（Drive ファイル書き戻し起動フラグ）。 */
function hasPendingDriveImportParam(): boolean {
  return new URLSearchParams(globalThis.location.search).get("driveImport") === "1";
}

/** chrome.storage 由来の値を pendingDriveFile として構造的に検証する（`any` を避ける型ガード）。 */
function isPendingDriveFile(value: unknown): value is { fileId: string } {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.fileId === "string" && v.fileId.length > 0;
}

/** chrome.storage 由来の値を CapturedPage として構造的に検証する（`any` を避ける型ガード）。 */
function isCapturedPage(value: unknown): value is CapturedPage {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.markdown === "string" &&
    typeof v.title === "string" &&
    typeof v.sourceUrl === "string"
  );
}

/**
 * 通常の自動保存復元（chrome.storage.local の last-document）でエディタを起動する。
 */
function restoreAutoSaved(storage: StorageArea): void {
  storage.get([STORAGE_KEY, THEME_KEY], (items) => {
    const saved = items?.[STORAGE_KEY];
    createEditor(
      typeof saved === "string" ? saved : "",
      normalizeTheme(items?.[THEME_KEY]),
    );
  });
}

/** URL を下書きのものへ差し替える。再読み込みやタブの復元で同じ文書へ戻れるようにする。 */
function showDraftUrl(draftId: string): void {
  const search = draftSearch(draftId);
  if (globalThis.location.search !== search) globalThis.history.replaceState(null, "", search);
}

/** 取り込んだ文書を下書きとして保存し、エディタで開く。 */
async function openAsDraft(storage: StorageArea, content: string, drive?: DriveTarget): Promise<void> {
  const id = globalThis.crypto.randomUUID();
  const draft = createDraft(content, drive);
  await holdDraft(id);
  // 保存できなければ URL は変えない。変えると、再読み込みで別の原稿が開く
  let saved = false;
  await saveNow({ [draftKey(id)]: draft }, () => {
    saved = true;
    showDraftUrl(id);
  });
  if (saved) await pruneDrafts(storage);
  const items = await getItems(storage, THEME_KEY);
  createEditor(content, normalizeTheme(items[THEME_KEY]), { id, drive });
}

/** URL が指す下書きを開く。下書きが残っていなければ通常の自動保存復元へフォールバックする。 */
async function restoreDraft(storage: StorageArea, id: string): Promise<void> {
  await holdDraft(id);
  const key = draftKey(id);
  const items = await getItems(storage, [key, THEME_KEY]);
  const draft = readDraft(items[key]);
  if (!draft) {
    console.warn(`[anytime-markdown] 下書き(${id}) が見つかりません`);
    restoreAutoSaved(storage);
    return;
  }
  createEditor(draft.value, normalizeTheme(items[THEME_KEY]), { id, drive: draft.drive });
}

function reportLaunchFailure(error: unknown): void {
  console.error("[anytime-markdown] 文書を開けませんでした", error);
  showNotice("launch", "文書を開けませんでした。タブを閉じて、もう一度取り込んでください。");
}

/**
 * pendingImport（右クリック「anytime-markdown で編集」の取り込み結果）を読み取り、
 * 取り込み後は即座に削除する。値が無い/不正な場合は通常の自動保存復元へフォールバックする。
 */
function consumePendingImport(storage: StorageArea): void {
  storage.get([PENDING_IMPORT_KEY], (items) => {
    const raw = items?.[PENDING_IMPORT_KEY];
    storage.remove(PENDING_IMPORT_KEY, () => {
      const err = getRuntimeError();
      if (err) {
        console.warn(
          `[anytime-markdown] pendingImport の削除に失敗しました: ${err.message ?? "unknown error"}`,
        );
      }
    });

    if (!isCapturedPage(raw)) {
      restoreAutoSaved(storage);
      return;
    }
    openAsDraft(storage, raw.markdown).catch(reportLaunchFailure);
  });
}

/**
 * Drive ファイルの確認ダイアログ文言を組み立てる（純粋関数・テスト容易性のため分離）。
 */
function buildDriveConflictMessage(latestHeadRevisionId: string): string {
  return (
    "Drive 上でこのファイルは別の場所から更新されています" +
    `（最新リビジョン: ${latestHeadRevisionId}）。上書き保存しますか？`
  );
}

function createDriveProvider(): DriveFileSystemProvider {
  return new DriveFileSystemProvider({
    getToken: getDriveAuthToken,
    confirmOverwrite: (latestHeadRevisionId) =>
      globalThis.confirm(buildDriveConflictMessage(latestHeadRevisionId)),
  });
}

/**
 * pendingDriveFile（右クリック「anytime-markdown で編集」を Drive ファイル URL 上で押した
 * 結果）を読み取り、取り込み後は即座に削除する。値が無い/不正な場合は通常の自動保存復元へ
 * フォールバックする。chrome.identity で対話的にトークンを取得し、Drive から本文を読み込む。
 * 認証・取得に失敗した場合も自動保存復元へフォールバックする（グレースフルデグラデーション）。
 */
function consumePendingDriveFile(storage: StorageArea): void {
  storage.get([PENDING_DRIVE_FILE_KEY], (items) => {
    const raw = items?.[PENDING_DRIVE_FILE_KEY];
    storage.remove(PENDING_DRIVE_FILE_KEY, () => {
      const err = getRuntimeError();
      if (err) {
        console.warn(
          `[anytime-markdown] pendingDriveFile の削除に失敗しました: ${err.message ?? "unknown error"}`,
        );
      }
    });

    if (!isPendingDriveFile(raw)) {
      restoreAutoSaved(storage);
      return;
    }

    createDriveProvider()
      .openById(raw.fileId)
      .then((result) => openAsDraft(storage, result.content, toDriveTarget(result.handle)))
      .catch((error: unknown) => {
        console.error(
          `[${new Date().toISOString()}] [ERROR] Drive ファイル(${raw.fileId}) の読み込みに失敗しました: ` +
            (error instanceof Error ? (error.stack ?? error.message) : String(error)),
        );
        restoreAutoSaved(storage);
      });
  });
}

function init(): void {
  const storage = getStorage();
  if (!storage) {
    createEditor("", "light");
    return;
  }
  const draftId = draftIdFromSearch(globalThis.location.search);
  if (draftId) {
    restoreDraft(storage, draftId).catch(reportLaunchFailure);
    return;
  }
  if (hasPendingDriveImportParam()) {
    consumePendingDriveFile(storage);
    return;
  }
  if (hasPendingImportParam()) {
    consumePendingImport(storage);
    return;
  }
  restoreAutoSaved(storage);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
