/**
 * editor.html の起動経路ごとの、自動保存先と保存先の引き継ぎ。
 * エディタ本体（Web Component）は受け取ったオプションだけを見る。
 */
import { webcrypto } from "node:crypto";

const openById = jest.fn();
jest.mock("@anytime-markdown/markdown-rich-editor/element", () => ({}), { virtual: true });
jest.mock("@anytime-markdown/markdown-editor/fs/web-file-system-provider", () => ({
  WebFileSystemProvider: class {},
}), { virtual: true });
jest.mock("@anytime-markdown/markdown-editor/fs/drive-file-system-provider", () => ({
  DriveFileSystemProvider: class { openById = openById; },
}), { virtual: true });

const LAST = "anytime-markdown:last-document";
type EditorElement = HTMLElement & { value?: string; options: { persistSaveTarget?: boolean } };
let store: Record<string, unknown>;

function installChrome(): void {
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {},
    storage: {
      local: {
        get(keys: string | string[] | null, callback: (items: Record<string, unknown>) => void) {
          const wanted = keys === null ? Object.keys(store) : [keys].flat();
          callback(Object.fromEntries(wanted.filter((k) => k in store).map((k) => [k, store[k]])));
        },
        set(items: Record<string, unknown>, callback?: () => void) { Object.assign(store, items); callback?.(); },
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
  installChrome();
  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  openById.mockReset().mockResolvedValue({ content: "# Drive", handle: { name: "d.md" } });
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
