/**
 * editor.html の起動経路ごとの、自動保存先と保存先の引き継ぎ。
 * エディタ本体（Web Component）は受け取ったオプションだけを見る。
 */
import { webcrypto } from "node:crypto";

const openById = jest.fn();
const driveSave = jest.fn();
const localSaveAs = jest.fn();
jest.mock("@anytime-markdown/markdown-rich-editor/element", () => ({}), { virtual: true });
jest.mock("@anytime-markdown/markdown-editor/fs/web-file-system-provider", () => ({
  WebFileSystemProvider: class { saveAs = localSaveAs; },
}), { virtual: true });
jest.mock("@anytime-markdown/markdown-editor/fs/drive-file-system-provider", () => ({
  DriveFileSystemProvider: class { openById = openById; save = driveSave; },
}), { virtual: true });

const LAST = "anytime-markdown:last-document";
type EditorElement = HTMLElement & { value?: string; options: {
  persistSaveTarget?: boolean;
  fileName?: string;
  onExternalSave?: (content: string) => Promise<boolean>;
  onSaveTargetChange?: (target: { kind: string } | null) => void;
} };
let store: Record<string, unknown>;
let quota: number;
let held: string[];
const notice = () => document.querySelector('[role="alert"]')?.textContent ?? null;
const draftKeys = () => Object.keys(store).filter((k) => k.includes(":draft:"));

function installChrome(): void {
  const runtime: { lastError?: { message: string } } = {};
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime,
    storage: {
      local: {
        get(keys: string | string[] | null, callback: (items: Record<string, unknown>) => void) {
          const wanted = keys === null ? Object.keys(store) : [keys].flat();
          callback(Object.fromEntries(wanted.filter((k) => k in store).map((k) => [k, store[k]])));
        },
        set(items: Record<string, unknown>, callback?: () => void) {
          const next = { ...store, ...items };
          if (JSON.stringify(next).length > quota) runtime.lastError = { message: "QUOTA_BYTES quota exceeded" };
          else store = next;
          callback?.();
          delete runtime.lastError;
        },
        remove(keys: string | string[], callback?: () => void) {
          for (const key of [keys].flat()) delete store[key];
          callback?.();
        },
      },
    },
  };
}

/** 指定した URL で editor.html を開き、マウントされたエディタ要素を返す。 */
async function launch(search: string): Promise<EditorElement> {
  history.replaceState(null, "", `/editor.html${search}`);
  document.body.innerHTML = '<main id="editor-root"></main>';
  jest.isolateModules(() => { require("../editor"); });
  await jest.advanceTimersByTimeAsync(0);
  return document.querySelector("anytime-markdown-rich-editor") as EditorElement;
}

async function edit(el: EditorElement, value: string): Promise<void> {
  el.dispatchEvent(new CustomEvent("change", { detail: { value } }));
  await jest.advanceTimersByTimeAsync(1000);
}

beforeEach(() => {
  jest.useFakeTimers();
  store = { [LAST]: "書きかけの原稿" };
  quota = Infinity;
  held = [];
  installChrome();
  Object.defineProperty(navigator, "locks", { configurable: true, value: {
    request: (name: string) => { held.push(name); return new Promise(() => undefined); },
    query: async () => ({ held: held.map((name) => ({ name })) }),
  } });
  driveSave.mockReset().mockResolvedValue(undefined);
  localSaveAs.mockReset().mockResolvedValue({ name: "local.md" });
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  openById.mockReset().mockResolvedValue({ content: "# Drive", handle: { name: "d.md", nativeHandle: { fileId: "f1", headRevisionId: "r1" } } });
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it("ツールバー起動は前回の本文を復元し、同じ場所へ自動保存する", async () => {
  const el = await launch("");
  expect(el.value).toBe("書きかけの原稿");
  expect(el.options.persistSaveTarget).toBe(true);
  await edit(el, "続き");
  expect(store[LAST]).toBe("続き");
});

it.each([
  ["Web ページ", "?import=1", () => { store.pendingImport = { markdown: "# 取り込み", title: "t", sourceUrl: "https://example.com" }; }, "# 取り込み"],
  ["Drive", "?driveImport=1", () => { store.pendingDriveFile = { fileId: "f1" }; }, "# Drive"],
])("%s の取り込みは、前回の原稿と保存先に触れず、再読み込みで編集内容へ戻れる", async (_name, search, arrange, content) => {
  arrange();
  const el = await launch(search);
  expect(el.value).toBe(content);
  expect(el.options.persistSaveTarget).toBe(false);

  await edit(el, "取り込みの編集");
  expect(store[LAST]).toBe("書きかけの原稿");

  const reloaded = await launch(location.search);
  expect(reloaded.value).toBe("取り込みの編集");
  expect(reloaded.options.persistSaveTarget).toBe(false);
});

it("下書きが残っていない URL は、前回の本文を開く", async () => {
  const el = await launch("?draft=missing");
  expect(el.value).toBe("書きかけの原稿");
  expect(el.options.persistSaveTarget).toBe(true);
});

const importPage = () => {
  store.pendingImport = { markdown: "# 取り込み", title: "t", sourceUrl: "https://example.com" };
  return launch("?import=1");
};

it("Drive の文書は、再読み込みの後も同じファイルへ書き戻す", async () => {
  store.pendingDriveFile = { fileId: "f1" };
  driveSave.mockImplementation(async (handle) => { handle.nativeHandle.headRevisionId = "r2"; });
  const el = await launch("?driveImport=1");
  expect(el.options.fileName).toBe("d.md");
  await expect(el.options.onExternalSave?.("保存 1")).resolves.toBe(true);
  expect(driveSave).toHaveBeenLastCalledWith(expect.objectContaining({ name: "d.md" }), "保存 1");
  await jest.advanceTimersByTimeAsync(0);

  const reloaded = await launch(location.search);
  expect(reloaded.value).toBe("保存 1");
  await reloaded.options.onExternalSave?.("保存 2");
  // 1 回目の保存で進んだ版を引き継ぐ（引き継がないと、自分の保存と競合する）
  expect(store[draftKeys()[0]!]).toMatchObject({ drive: { fileId: "f1", headRevisionId: "r2" } });
  expect(driveSave).toHaveBeenCalledTimes(2);
});

it("Drive の文書から新規作成へ移った後の保存は、Drive を上書きしない", async () => {
  store.pendingDriveFile = { fileId: "f1" };
  const el = await launch("?driveImport=1");
  el.options.onSaveTargetChange?.(null);
  await expect(el.options.onExternalSave?.("別の本文")).resolves.toBe(true);
  expect(driveSave).not.toHaveBeenCalled();
  expect(localSaveAs).toHaveBeenCalledWith("別の本文");
});

it("Drive への保存に失敗したら、保存済みとせず画面に知らせる", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  store.pendingDriveFile = { fileId: "f1" };
  const el = await launch("?driveImport=1");
  driveSave.mockRejectedValue(new Error("500"));
  await expect(el.options.onExternalSave?.("x")).resolves.toBe(false);
  expect(notice()).toContain("Drive に保存できませんでした");
});

it("容量が足りなければ、開いていない下書きを消して保存し直す", async () => {
  store["anytime-markdown:draft:closed"] = { value: "x".repeat(1000), updatedAt: 1 };
  store["anytime-markdown:draft:opened"] = { value: "別のタブ", updatedAt: 0 };
  held = ["anytime-markdown:draft:opened"];
  const el = await launch("");
  quota = JSON.stringify(store).length;
  await edit(el, "書きかけの原稿の、長くなった続き");
  expect(store[LAST]).toBe("書きかけの原稿の、長くなった続き");
  expect(draftKeys()).toEqual(["anytime-markdown:draft:opened"]);
  expect(notice()).toBeNull();
});

it("取り込みを保存できなければ画面に知らせ、保存できてから URL を下書きへ変える", async () => {
  quota = 10;
  const el = await importPage();
  expect(notice()).toContain("自動保存できませんでした");
  expect(location.search).toBe("?import=1");
  quota = Infinity;
  await edit(el, "編集");
  expect(notice()).toBeNull();
  expect(location.search).toContain("?draft=");
});
