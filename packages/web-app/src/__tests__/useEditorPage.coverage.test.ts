/**
 * Additional coverage for useEditorPage - session changes, compare mode, save
 */
import { renderHook, act } from "@testing-library/react";

jest.mock("@anytime-markdown/markdown-editor/constants/storage-keys", () => ({
  STORAGE_KEY_CONTENT: "anytime-markdown-content",
}));

jest.mock("../lib/WebFileSystemProvider", () => ({
  WebFileSystemProvider: jest.fn().mockImplementation(() => ({
    supportsDirectAccess: false,
  })),
}));

jest.mock("../lib/FallbackFileSystemProvider", () => ({
  FallbackFileSystemProvider: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("../lib/githubApi", () => ({
  fetchFileContent: jest.fn().mockResolvedValue("# Test"),
}));

import { useEditorPage } from "../app/[locale]/markdown/useEditorPage";

describe("useEditorPage - additional coverage", () => {
  const defaultOptions = {
    isGitHubConnected: false,
    t: (key: string) => key,
    fetchFileFn: jest.fn().mockResolvedValue({ content: "# Test content", sha: "opened-sha" }),
    fetchFn: jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ sha: "saved-sha", commit: { sha: "abc", message: "test", author: "user", date: "2024-01-01" } }),
    }) as any,
  };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("handles file selection", async () => {
    const { result } = renderHook(() => useEditorPage(defaultOptions));

    await act(async () => {
      await result.current.handleGitHubOpenFile("repo", "file.md", "main");
    });

    expect(defaultOptions.fetchFileFn).toHaveBeenCalledWith("repo", "file.md", "main");
    expect(result.current.externalFileName).toBe("file.md");
  });

  it("skips re-fetch for same file", async () => {
    const { result } = renderHook(() => useEditorPage(defaultOptions));

    await act(async () => {
      await result.current.handleGitHubOpenFile("repo", "file.md", "main");
    });

    defaultOptions.fetchFileFn.mockClear();
    await act(async () => {
      await result.current.handleGitHubOpenFile("repo", "file.md", "main");
    });
    expect(defaultOptions.fetchFileFn).not.toHaveBeenCalled();
  });

  it("handles external save", async () => {
    const { result } = renderHook(() => useEditorPage(defaultOptions));

    // First select a file
    await act(async () => {
      await result.current.handleGitHubOpenFile("repo", "file.md", "main");
    });

    // Then save (GitHub 保存はコミットメッセージダイアログ確定を経由する)
    // GitHub 経路の handleExternalSave はコミットメッセージ確定まで解決しないため await しない。
    await act(async () => {
      void result.current.handleExternalSave("# Updated content");
    });
    await act(async () => {
      await result.current.handleCommitMessageConfirm("update", false);
    });
    expect(result.current.isDirty).toBe(false);
    expect(result.current.saveSnackbar?.severity).toBe("success");
  });

  it("handles save failure", async () => {
    const consoleSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const failFetch = jest.fn().mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: "Failed" }),
    });

    const { result } = renderHook(() =>
      useEditorPage({ ...defaultOptions, fetchFn: failFetch })
    );

    await act(async () => {
      await result.current.handleGitHubOpenFile("repo", "file.md", "main");
    });

    // GitHub 経路の handleExternalSave はコミットメッセージ確定まで解決しないため await しない。
    await act(async () => {
      void result.current.handleExternalSave("# Updated content");
    });
    await act(async () => {
      await result.current.handleCommitMessageConfirm("update", false);
    });
    expect(result.current.saveSnackbar?.severity).toBe("error");
    consoleSpy.mockRestore();
  });

  it("tracks content changes for isDirty", async () => {
    const { result } = renderHook(() => useEditorPage(defaultOptions));

    await act(async () => {
      await result.current.handleGitHubOpenFile("repo", "file.md", "main");
    });

    act(() => {
      result.current.handleContentChange("# Modified content");
    });
    expect(result.current.isDirty).toBe(true);

    act(() => {
      result.current.handleContentChange("# Test content");
    });
    expect(result.current.isDirty).toBe(false);
  });

  it("handles compare mode", () => {
    const { result } = renderHook(() => useEditorPage(defaultOptions));

    act(() => {
      result.current.handleCompareModeChange(true);
    });
  });

  it("handles GitHub connection change - login", () => {
    const { result, rerender } = renderHook(
      ({ isGitHubConnected }) => useEditorPage({ ...defaultOptions, isGitHubConnected }),
      { initialProps: { isGitHubConnected: false } }
    );

    rerender({ isGitHubConnected: true });
    expect(result.current.ssoSnackbar).toBe("githubConnected");
  });

  it("handles GitHub connection change - logout", () => {
    const { result, rerender } = renderHook(
      ({ isGitHubConnected }) => useEditorPage({ ...defaultOptions, isGitHubConnected }),
      { initialProps: { isGitHubConnected: true } }
    );

    rerender({ isGitHubConnected: false });
    expect(result.current.ssoSnackbar).toBe("githubDisconnected");
  });

  it("clears localStorage on first SSO login", () => {
    localStorage.setItem("anytime-markdown-content", "old content");
    renderHook(() =>
      useEditorPage({ ...defaultOptions, isGitHubConnected: true })
    );
    // 下書きを消すと既定の案内文が出るため、空の下書きを書いて空のエディタから始める
    expect(localStorage.getItem("anytime-markdown-content")).toBe("");
  });

  it("provides fileSystemProvider", () => {
    const { result } = renderHook(() => useEditorPage(defaultOptions));
    expect(result.current.fileSystemProvider).toBeTruthy();
  });

  it("setSsoSnackbar and setSaveSnackbar", () => {
    const { result } = renderHook(() => useEditorPage(defaultOptions));

    act(() => {
      result.current.setSsoSnackbar("test message");
    });
    expect(result.current.ssoSnackbar).toBe("test message");

    act(() => {
      result.current.setSaveSnackbar({ message: "Saved!", severity: "success" });
    });
    expect(result.current.saveSnackbar).toEqual({ message: "Saved!", severity: "success" });
  });

  it("skips ssoContentCleared when already cleared", () => {
    sessionStorage.setItem("ssoContentCleared", "1");
    localStorage.setItem("anytime-markdown-content", "some content");
    renderHook(() =>
      useEditorPage({ ...defaultOptions, isGitHubConnected: true })
    );
    expect(localStorage.getItem("anytime-markdown-content")).toBe("some content");
    sessionStorage.removeItem("ssoContentCleared");
  });

  it("handleExternalSave with successful response", async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ sha: "saved-sha", commit: { sha: "abc", message: "saved", author: "user", date: "2025-01-01" } }),
    });
    const { result } = renderHook(() =>
      useEditorPage({ ...defaultOptions, fetchFn: mockFetch })
    );

    await act(async () => {
      await result.current.handleGitHubOpenFile("user/repo", "test.md", "main");
    });

    // GitHub 経路の handleExternalSave はコミットメッセージ確定まで解決しないため await しない。
    await act(async () => {
      void result.current.handleExternalSave("new content");
    });
    await act(async () => {
      await result.current.handleCommitMessageConfirm("update", false);
    });

    expect(result.current.saveSnackbar).toEqual(
      expect.objectContaining({ severity: "success" })
    );
  });

  it("handleExternalSave with failed response", async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: "Conflict" }),
    });
    const { result } = renderHook(() =>
      useEditorPage({ ...defaultOptions, fetchFn: mockFetch })
    );

    await act(async () => {
      await result.current.handleGitHubOpenFile("user/repo", "test.md", "main");
    });

    // GitHub 経路の handleExternalSave はコミットメッセージ確定まで解決しないため await しない。
    await act(async () => {
      void result.current.handleExternalSave("new content");
    });
    await act(async () => {
      await result.current.handleCommitMessageConfirm("update", false);
    });

    expect(result.current.saveSnackbar).toEqual(
      expect.objectContaining({ severity: "error" })
    );
  });

  it("handleContentChange tracks dirty state", async () => {
    const { result } = renderHook(() => useEditorPage(defaultOptions));

    await act(async () => {
      await result.current.handleGitHubOpenFile("user/repo", "test.md", "main");
    });

    act(() => {
      result.current.handleContentChange("modified content");
    });
    expect(result.current.isDirty).toBe(true);
  });

  it("handleGitHubOpenFile same file twice does nothing", async () => {
    defaultOptions.fetchFileFn.mockClear();
    const { result } = renderHook(() => useEditorPage(defaultOptions));

    await act(async () => {
      await result.current.handleGitHubOpenFile("user/repo", "test.md", "main");
    });

    await act(async () => {
      await result.current.handleGitHubOpenFile("user/repo", "test.md", "main");
    });

    expect(defaultOptions.fetchFileFn).toHaveBeenCalledTimes(1);
    expect(result.current.externalFileName).toBe("test.md");
  });
});
