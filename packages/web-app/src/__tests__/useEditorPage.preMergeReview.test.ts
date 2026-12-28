/**
 * マージ前レビュー（2026-12-28）の指摘の再発防止。
 */
import { act, renderHook } from "@testing-library/react";

jest.mock("@anytime-markdown/markdown-editor/constants/storage-keys", () => ({
  STORAGE_KEY_CONTENT: "anytime-markdown-content",
}));
jest.mock("../lib/WebFileSystemProvider", () => ({
  WebFileSystemProvider: jest.fn().mockImplementation(() => ({ supportsDirectAccess: false })),
}));
jest.mock("../lib/FallbackFileSystemProvider", () => ({
  FallbackFileSystemProvider: jest.fn().mockImplementation(() => ({})),
}));
jest.mock("../lib/githubApi", () => ({
  fetchFileContent: jest.fn(),
}));

import { useEditorPage } from "../app/[locale]/markdown/useEditorPage";

const DRAFT_KEY = "anytime-markdown-content";
type Options = Parameters<typeof useEditorPage>[0];

function options(overrides: Partial<Options> = {}): Options {
  return {
    isGitHubConnected: false,
    t: (key: string) => key,
    fetchFileFn: jest.fn().mockResolvedValue({ content: "# Original", sha: "opened-sha" }),
    fetchFn: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("GitHub への保存中に加えた編集", () => {
  it("保存の応答を待つ間に本文を変えたら、未保存のままにする", async () => {
    let respond: (value: unknown) => void = () => undefined;
    const fetchFn = jest.fn().mockReturnValue(new Promise((resolve) => { respond = resolve; }));
    const { result } = renderHook(() => useEditorPage(options({ fetchFn })));

    await act(() => result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"));
    act(() => {
      result.current.handleContentChange("# Sent");
      void result.current.handleExternalSave("# Sent");
    });
    act(() => { void result.current.handleCommitMessageConfirm("update", false); });
    act(() => { result.current.handleContentChange("# Edited while saving"); });
    await act(async () => { respond({ ok: true, status: 200, json: async () => ({ sha: "saved-sha" }) }); });

    expect(result.current.isDirty).toBe(true);
  });
});

describe("競合を取り消した後の開き直し", () => {
  it("編集を元へ戻してから同じファイルを選び直すと、最新版を取得する", async () => {
    const fetchFileFn = jest.fn()
      .mockResolvedValueOnce({ content: "# Original", sha: "opened-sha" })
      .mockResolvedValueOnce({ content: "# Latest", sha: "latest-sha" });
    const fetchFn = jest.fn()
      .mockResolvedValueOnce({ status: 409, ok: false, json: async () => ({ sha: "latest-sha" }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ sha: "next-sha" }) });
    const { result } = renderHook(() => useEditorPage(options({ fetchFileFn, fetchFn })));

    await act(() => result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"));
    act(() => { void result.current.handleExternalSave("# Mine"); });
    await act(() => result.current.handleCommitMessageConfirm("update", true));
    expect(result.current.githubConflict).toBe(true);
    await act(async () => { result.current.handleSaveConflictCancel(); });
    act(() => { result.current.handleContentChange("# Original"); });

    await act(() => result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"));
    expect(fetchFileFn).toHaveBeenCalledTimes(2);

    // 取得し直した版の sha で保存する
    await act(() => result.current.handleExternalSave("# Latest edited"));
    expect(JSON.parse(fetchFn.mock.calls[1][1].body).sha).toBe("latest-sha");
  });
});

describe("GitHub 接続済みで別のタブを開いたときの下書き", () => {
  it("接続後に書いた下書きを、別のタブの最初の表示で消さない", () => {
    renderHook(() => useEditorPage(options({ isGitHubConnected: true })));
    localStorage.setItem(DRAFT_KEY, "接続後に書いた文章");
    // 別のタブ: localStorage は共有され、sessionStorage は空から始まる
    sessionStorage.clear();
    renderHook(() => useEditorPage(options({ isGitHubConnected: true })));
    expect(localStorage.getItem(DRAFT_KEY)).toBe("接続後に書いた文章");
  });

  it("切断した後に接続し直すと、接続前の下書きを空にする", () => {
    renderHook(() => useEditorPage(options({ isGitHubConnected: true })));
    renderHook(() => useEditorPage(options({ isGitHubConnected: false })));
    localStorage.setItem(DRAFT_KEY, "切断中に書いた文章");
    renderHook(() => useEditorPage(options({ isGitHubConnected: true })));
    expect(localStorage.getItem(DRAFT_KEY)).toBe("");
  });

  it("接続の状態が決まる前は、何も変えない", () => {
    renderHook(() => useEditorPage(options({ isGitHubConnected: true })));
    localStorage.setItem(DRAFT_KEY, "下書き");
    renderHook(() => useEditorPage(options({ isGitHubConnected: undefined })));
    renderHook(() => useEditorPage(options({ isGitHubConnected: true })));
    expect(localStorage.getItem(DRAFT_KEY)).toBe("下書き");
  });
});

describe("競合を取り消した後の開き直し（未保存の編集がある場合）", () => {
  it("同じファイルを選び直しても、未保存の本文を取得した本文で置き換えない", async () => {
    const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Original", sha: "opened-sha" });
    const fetchFn = jest.fn()
      .mockResolvedValueOnce({ status: 409, ok: false, json: async () => ({ sha: "latest-sha" }) });
    const { result } = renderHook(() => useEditorPage(options({ fetchFileFn, fetchFn })));

    await act(() => result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"));
    act(() => {
      result.current.handleContentChange("# Mine");
      void result.current.handleExternalSave("# Mine");
    });
    await act(() => result.current.handleCommitMessageConfirm("update", true));
    await act(async () => { result.current.handleSaveConflictCancel(); });

    await act(() => result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"));
    expect(fetchFileFn).toHaveBeenCalledTimes(1);
    expect(result.current.isDirty).toBe(true);
  });
});

describe("同じファイルを取り直す間に加えた編集", () => {
  it("取得の応答を待つ間に編集したら、取得した本文で置き換えない", async () => {
    let respond: (value: unknown) => void = () => undefined;
    const fetchFileFn = jest.fn()
      .mockResolvedValueOnce({ content: "# Original", sha: "opened-sha" })
      .mockReturnValueOnce(new Promise((resolve) => { respond = resolve; }));
    const fetchFn = jest.fn()
      .mockResolvedValueOnce({ status: 409, ok: false, json: async () => ({ sha: "latest-sha" }) });
    const { result } = renderHook(() => useEditorPage(options({ fetchFileFn, fetchFn })));

    await act(() => result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"));
    act(() => { void result.current.handleExternalSave("# Mine"); });
    await act(() => result.current.handleCommitMessageConfirm("update", true));
    await act(async () => { result.current.handleSaveConflictCancel(); });
    act(() => { result.current.handleContentChange("# Original"); });

    let reopening: Promise<void> = Promise.resolve();
    act(() => { reopening = result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"); });
    act(() => { result.current.handleContentChange("# Edited while loading"); });
    await act(async () => { respond({ content: "# Latest", sha: "latest-sha" }); await reopening; });

    expect(result.current.isDirty).toBe(true);
    expect(localStorage.getItem(DRAFT_KEY)).not.toBe("# Latest");
  });
});
