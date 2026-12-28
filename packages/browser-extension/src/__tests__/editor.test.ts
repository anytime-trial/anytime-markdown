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
let failure: string | null;
let held: string[];
let onQuery: () => void;
let exclusive: Map<string, Promise<unknown>>;
/** 保存領域の全件を読んだ直後に、別のタブが動いたことにする。 */
let onReadAll: () => void;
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
          const found = Object.fromEntries(wanted.filter((k) => k in store).map((k) => [k, store[k]]));
          if (keys === null) onReadAll();
          callback(found);
        },
        set(items: Record<string, unknown>, callback?: () => void) {
          const next = { ...store, ...items };
          if (failure) runtime.lastError = { message: failure };
          else if (JSON.stringify(next).length > quota) runtime.lastError = { message: "QUOTA_BYTES quota exceeded" };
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
  onQuery = () => undefined;
  exclusive = new Map();
  onReadAll = () => undefined;
  failure = null;
  installChrome();
  Object.defineProperty(navigator, "locks", { configurable: true, value: {
    request: async (name: string, ...rest: unknown[]) => {
      const run = rest.at(-1) as (lock: unknown) => unknown;
      const options = (rest.length > 1 ? rest[0] : {}) as { mode?: string; ifAvailable?: boolean };
      // 下書きを開いている間の共有ロックと違い、排他ロックは前の処理が終わるまで待つ
      if (!options.mode && !options.ifAvailable) {
        const turn = (exclusive.get(name) ?? Promise.resolve()).then(() => run({}));
        exclusive.set(name, turn.catch(() => undefined));
        return turn;
      }
      if (options.ifAvailable) return run(held.includes(name) ? null : {});
      held.push(name);
      return run({});
    },
    query: async () => { const snapshot = held.map((name) => ({ name })); onQuery(); return { held: snapshot }; },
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

const openDrive = () => {
  store.pendingDriveFile = { fileId: "f1" };
  return launch("?driveImport=1");
};

it("Drive へ保存している間に進んだ編集を、保存した時点の本文で戻さない", async () => {
  const el = await openDrive();
  let finish: () => void = () => undefined;
  driveSave.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
  const saving = el.options.onExternalSave?.("A");
  el.dispatchEvent(new CustomEvent("change", { detail: { value: "B" } }));
  finish();
  await saving;
  await jest.advanceTimersByTimeAsync(1000);
  expect((await launch(location.search)).value).toBe("B");
});

it("Drive の文書をローカルへ保存した後は、再読み込みしても Drive を保存先に戻さない", async () => {
  const el = await openDrive();
  el.options.onSaveTargetChange?.({ kind: "local" });
  await jest.advanceTimersByTimeAsync(0);
  expect((await launch(location.search)).options.onExternalSave).toBeUndefined();
});

it("自動保存の成功では、Drive への保存の失敗の知らせを消さない", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  const el = await openDrive();
  driveSave.mockRejectedValueOnce(new Error("500"));
  await el.options.onExternalSave?.("x");
  await edit(el, "y");
  expect(notice()).toContain("Drive に保存できませんでした");
  await el.options.onExternalSave?.("y");
  expect(notice()).toBeNull();
});

const CLOSED = ["anytime-markdown:draft:c1", "anytime-markdown:draft:c2"];
function arrangeClosedDrafts(): void {
  CLOSED.forEach((key, i) => { store[key] = { value: "x".repeat(1000), updatedAt: i }; });
}

it("容量超過では、足りる分だけ古い下書きから消す", async () => {
  arrangeClosedDrafts();
  const el = await launch("");
  quota = JSON.stringify(store).length;
  await edit(el, "書きかけの原稿の、長くなった続き");
  expect(draftKeys()).toEqual([CLOSED[1]]);
});

it("容量超過でない失敗では、下書きを消さない", async () => {
  arrangeClosedDrafts();
  const el = await launch("");
  failure = "IO error";
  await edit(el, "続き");
  expect(draftKeys()).toEqual(CLOSED);
  expect(notice()).toContain("自動保存できませんでした");
});

it("下書きをすべて消しても入らない大きさなら、下書きを消さない", async () => {
  arrangeClosedDrafts();
  const el = await launch("");
  quota = 5000;
  await edit(el, "x".repeat(10 * 1024 * 1024));
  expect(draftKeys()).toEqual(CLOSED);
});

it("消せない下書きがあって場所が足りないなら、ほかの下書きも消さない", async () => {
  arrangeClosedDrafts();
  store[CLOSED[1]!] = { value: "x".repeat(6 * 1024 * 1024), updatedAt: 9 };
  const el = await launch("");
  quota = 10 * 1024 * 1024;
  // 大きいほうを別のタブが開く。小さいほうを消しても、入る場所は空かない
  onReadAll = () => { held.push(CLOSED[1]!); };
  await edit(el, "x".repeat(5 * 1024 * 1024));
  expect(draftKeys()).toEqual(CLOSED);
  expect(notice()).toContain("自動保存できませんでした");
});

it("大きすぎて保存できない文書を取り込んでも、前の下書きを消さない", async () => {
  arrangeClosedDrafts();
  quota = 10 * 1024 * 1024;
  store.pendingImport = { markdown: "x".repeat(quota), title: "t", sourceUrl: "https://example.com" };
  // 取り込み元のデータ自体は保存済みなので、下書きの分だけ容量を超える
  await launch("?import=1");
  expect(draftKeys()).toEqual(CLOSED);
  expect(notice()).toContain("自動保存できませんでした");
});

it("取り込みを保存できたら、溢れた古い下書きを消す。直前に別のタブが開いたものは残す", async () => {
  for (let n = 0; n < 21; n++) store[`anytime-markdown:draft:${n}`] = { value: "", updatedAt: n };
  onQuery = () => { held.push("anytime-markdown:draft:0"); };
  await importPage();
  // 21 件に取り込みの 1 件が加わり、上限 20 件から 2 件溢れる。0 番は開かれたので残る
  expect(draftKeys()).toHaveLength(21);
  expect(store).toHaveProperty(["anytime-markdown:draft:0"]);
  expect(store).not.toHaveProperty(["anytime-markdown:draft:1"]);
});

it("空きを調べた直後に別のタブが保存しようとしても、下書きだけが消えることはない", async () => {
  arrangeClosedDrafts();
  const other = "anytime-markdown:draft:other";
  store[other] = { value: "", updatedAt: 9 };
  held.push(other);
  const el = await launch("");
  const withoutClosed = Object.fromEntries(Object.entries(store).filter(([key]) => !CLOSED.includes(key)));
  quota = JSON.stringify(store).length + 500;
  // 閉じた下書きをすべて消すと、ちょうど 100 文字だけ余る原稿
  const text = "y".repeat(quota - JSON.stringify({ ...withoutClosed, [LAST]: "" }).length - 100);
  onReadAll = () => {
    onReadAll = () => undefined;
    // 別のタブの自動保存。先に書かれると、原稿の場所が足りなくなる
    const write = async () => {
      const next = { ...store, [other]: { value: "x".repeat(400), updatedAt: 10 } };
      if (JSON.stringify(next).length <= quota) store = next;
    };
    void navigator.locks.request("anytime-markdown:save", write);
  };
  await edit(el, text);
  expect(store[LAST]).toBe(text);
});
