jest.mock("@anytime-markdown/markdown-editor/fs/drive-client", () => ({
  extractDriveFileId: (url: string) => (url.includes("drive.google.com") ? "f1" : null),
}), { virtual: true });

it.each([
  ["取り込んだ本文", "https://example.com/", { pendingImport: { markdown: "# 本文" } }],
  ["Drive のファイル ID", "https://drive.google.com/file/d/f1", { pendingDriveFile: { fileId: "f1" } }],
])("%sは、エディタの自動保存が終わるのを待ってから保存する", async (_name, url, expected) => {
  let click: (info: unknown, tab: unknown) => Promise<void> = async () => undefined;
  const set = jest.fn((_items: unknown, callback: () => void) => callback());
  (globalThis as unknown as { chrome: unknown }).chrome = {
    action: { onClicked: { addListener: jest.fn() } },
    runtime: { onInstalled: { addListener: jest.fn() }, getURL: (path: string) => path },
    contextMenus: { onClicked: { addListener: (listener: typeof click) => { click = listener; } } },
    scripting: { executeScript: async () => [{ result: { markdown: "# 本文" } }] },
    storage: { local: { set } },
    tabs: { create: jest.fn() },
  };
  let finishAutosave: () => void = () => undefined;
  const autosave = new Promise<void>((resolve) => { finishAutosave = resolve; });
  const request = jest.fn((_name: string, run: () => unknown) => autosave.then(run));
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  jest.isolateModules(() => { require("../background.js"); });

  const clicked = click({ menuItemId: "am-edit-page" }, { id: 1, url });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(set).not.toHaveBeenCalled();
  finishAutosave();
  await clicked;
  expect(set).toHaveBeenCalledWith(expected, expect.any(Function));
  // エディタの自動保存と同じ名前でなければ、待ち合わせにならない
  expect(request).toHaveBeenCalledWith("anytime-markdown:save", expect.any(Function));
});
