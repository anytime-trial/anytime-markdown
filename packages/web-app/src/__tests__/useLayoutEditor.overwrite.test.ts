/**
 * フォルダの上書きとファイル削除でデータと配置を失わない（レビュー指摘 #10）。
 * サブフォルダを平坦化せず相対パスを送る（レビュー指摘 #11）。
 */
import { renderHook, act, waitFor } from "@testing-library/react";

jest.mock("@dnd-kit/core", () => ({
  KeyboardSensor: jest.fn(),
  PointerSensor: jest.fn(),
  useSensor: jest.fn(() => ({})),
  useSensors: jest.fn(() => []),
}));
jest.mock("@dnd-kit/sortable", () => ({ arrayMove: jest.fn(), sortableKeyboardCoordinates: jest.fn() }));
// t を毎回作り直すと、t に依存する初回読み込みの effect が描画ごとに走り続け、act が終わらない
const translate = (key: string) => key;
jest.mock("next-intl", () => ({ useTranslations: () => translate }));

import { useLayoutEditor } from "../app/[locale]/docs/edit/useLayoutEditor";

type Call = { url: string; method: string; form?: FormData };

const existingFiles = [
  { key: "docs/guide/a.md", name: "guide/a.md", lastModified: "2024-01-01", size: 1 },
  { key: "docs/guide/old.md", name: "guide/old.md", lastModified: "2024-01-01", size: 1 },
];
const categories = [
  {
    id: "cat-1", title: "C", description: "", order: 0,
    items: [{ docKey: "docs/guide/a.md", displayName: "A" }, { docKey: "docs/guide/old.md", displayName: "Old" }],
  },
];

function installFetch(opts: { uploadOk?: (form: FormData) => boolean; deleteOk?: (key: string) => boolean } = {}) {
  const calls: Call[] = [];
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const call: Call = { url, method, form: init?.body instanceof FormData ? init.body : undefined };
    calls.push(call);
    if (url.includes("/api/sites/layout")) return { ok: true, json: async () => ({ categories }) } as Response;
    if (url.includes("/api/docs/upload")) {
      const form = call.form as FormData;
      if (opts.uploadOk && !opts.uploadOk(form)) return { ok: false, status: 500, json: async () => ({}) } as Response;
      const folder = String(form.get("folder") ?? "");
      const path = String(form.get("path") ?? (form.get("file") as File).name);
      const name = folder ? `${folder}/${path}` : path;
      return { ok: true, json: async () => ({ key: `docs/${name}`, name }) } as Response;
    }
    if (url.includes("/api/docs/delete")) {
      const key = decodeURIComponent(url.split("key=")[1]);
      const ok = opts.deleteOk ? opts.deleteOk(key) : true;
      return { ok, status: ok ? 200 : 500, json: async () => ({}) } as Response;
    }
    return { ok: true, json: async () => ({ files: existingFiles }) } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

function folderFile(relativePath: string): File {
  const file = new File(["x"], relativePath.split("/").pop() as string, { type: "text/markdown" });
  Object.defineProperty(file, "webkitRelativePath", { value: relativePath });
  return file;
}

async function startOverwrite(files: File[]) {
  const hook = renderHook(() => useLayoutEditor());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  act(() => { hook.result.current.handleUpload({ target: { files } } as unknown as React.ChangeEvent<HTMLInputElement>); });
  await waitFor(() => expect(hook.result.current.uploadConfirm).not.toBeNull());
  return hook;
}

const docKeys = (cats: { items: { docKey?: string }[] }[]) => cats.flatMap((c) => c.items.map((i) => i.docKey));
const deletedKeys = (calls: Call[]) =>
  calls.filter((c) => c.url.includes("/api/docs/delete")).map((c) => decodeURIComponent(c.url.split("key=")[1]));

afterEach(() => jest.restoreAllMocks());

describe("handleConfirmOverwrite", () => {
  test("上書きしたファイルは消さずに配置を残し、上書きされなかった旧ファイルだけを消す", async () => {
    const calls = installFetch();
    const { result } = await startOverwrite([folderFile("guide/a.md")]);

    await act(async () => { await result.current.handleConfirmOverwrite(); });

    expect(deletedKeys(calls)).toEqual(["docs/guide/old.md"]);
    expect(docKeys(result.current.categories)).toEqual(["docs/guide/a.md"]);
    const firstDelete = calls.findIndex((c) => c.url.includes("/api/docs/delete"));
    const lastUpload = calls.map((c) => c.url.includes("/api/docs/upload")).lastIndexOf(true);
    expect(lastUpload).toBeLessThan(firstDelete);
  });

  test("アップロードが失敗したら既存ファイルを消さず、配置も変えない", async () => {
    const calls = installFetch({ uploadOk: () => false });
    const { result } = await startOverwrite([folderFile("guide/a.md")]);

    await act(async () => { await result.current.handleConfirmOverwrite(); });

    expect(deletedKeys(calls)).toEqual([]);
    expect(docKeys(result.current.categories)).toEqual(["docs/guide/a.md", "docs/guide/old.md"]);
    expect(result.current.snackbar?.severity).toBe("error");
  });
});

describe("handleDeleteFile", () => {
  test("削除に失敗したファイルはカテゴリから外さない", async () => {
    installFetch({ deleteOk: (key) => key !== "docs/guide/a.md" });
    const { result } = renderHook(() => useLayoutEditor());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setDeleteTarget({ kind: "folder", folder: "guide", files: existingFiles }));
    await act(async () => { await result.current.handleDeleteFile(); });

    expect(docKeys(result.current.categories)).toEqual(["docs/guide/a.md"]);
    expect(result.current.snackbar?.severity).toBe("error");
  });
});

describe("サブフォルダの相対パス", () => {
  test("guide/ja/index.md と guide/en/index.md を別の path で送る", async () => {
    const forms: FormData[] = [];
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/api/sites/layout")) return { ok: true, json: async () => ({ categories: [] }) } as Response;
      if (url.includes("/api/docs/upload")) {
        forms.push(init?.body as FormData);
        return { ok: true, json: async () => ({ key: "k", name: "n" }) } as Response;
      }
      return { ok: true, json: async () => ({ files: [] }) } as Response;
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useLayoutEditor());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      await result.current.handleUpload({
        target: { files: [folderFile("guide/ja/index.md"), folderFile("guide/en/index.md")] },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
    });

    expect(forms.map((f) => [f.get("folder"), f.get("path")])).toEqual([
      ["guide", "ja/index.md"],
      ["guide", "en/index.md"],
    ]);
  });
});

describe("隠しファイル（相互レビュー C）", () => {
  test(".DS_Store を送らず、上書き時に旧ファイルの削除まで進む", async () => {
    const calls = installFetch();
    const { result } = await startOverwrite([folderFile("guide/a.md"), folderFile("guide/.DS_Store")]);

    await act(async () => { await result.current.handleConfirmOverwrite(); });

    const sentPaths = calls.filter((c) => c.url.includes("/api/docs/upload")).map((c) => c.form?.get("path"));
    expect(sentPaths).toEqual(["a.md"]);
    expect(deletedKeys(calls)).toEqual(["docs/guide/old.md"]);
  });
});
