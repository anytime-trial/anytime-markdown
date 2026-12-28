/**
 * useEditorPage hook のユニットテスト
 */

import { writeDraft } from "@anytime-markdown/markdown-editor/utils/draft-storage";
import { renderHook, act } from "@testing-library/react";

import { useEditorPage } from "../app/[locale]/markdown/useEditorPage";

// WebFileSystemProvider / FallbackFileSystemProvider のモック
jest.mock("../lib/WebFileSystemProvider", () => ({
  WebFileSystemProvider: jest.fn().mockImplementation(() => ({
    supportsDirectAccess: false,
  })),
}));
jest.mock("../lib/FallbackFileSystemProvider", () => ({
  FallbackFileSystemProvider: jest.fn().mockImplementation(() => ({
    type: "fallback",
  })),
}));
jest.mock("../lib/githubApi", () => ({
  fetchFileContent: jest.fn(),
}));
jest.mock("../lib/googlePicker", () => ({
  pickDriveMarkdownFile: jest.fn(),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { pickDriveMarkdownFile } = jest.requireMock("../lib/googlePicker") as {
  pickDriveMarkdownFile: jest.Mock;
};

const mockT = (key: string) => key;

function createHookOptions(overrides: Partial<Parameters<typeof useEditorPage>[0]> = {}) {
  return {
    isGitHubConnected: false,
    t: mockT,
    fetchFileFn: jest.fn().mockResolvedValue({ content: "# Mock content", sha: "opened-sha" }),
    fetchFn: jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({}),
    }) as unknown as typeof fetch,
    ...overrides,
  };
}

describe("useEditorPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  describe("初期状態", () => {
    it("デフォルトの初期値が正しい", () => {
      const { result } = renderHook(() => useEditorPage(createHookOptions()));
      expect(result.current.externalContent).toBeUndefined();
      expect(result.current.externalFileName).toBeUndefined();
      expect(result.current.externalCompareContent).toBeNull();
      expect(result.current.editorKey).toBe(0);
      expect(result.current.isDirty).toBe(false);
      expect(result.current.saveSnackbar).toBeNull();
      expect(result.current.ssoSnackbar).toBeNull();
    });
  });

  describe("handleContentChange", () => {
    it("originalContent が未設定の場合 isDirty を変更しない", () => {
      const { result } = renderHook(() => useEditorPage(createHookOptions()));
      act(() => result.current.handleContentChange("new content"));
      expect(result.current.isDirty).toBe(false);
    });
  });

  describe("handleGitHubOpenFile", () => {
    it("ファイル選択でコンテンツを取得しエディタをリセットする", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Hello", sha: "opened-sha" });
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFileFn })),
      );
      const initialKey = result.current.editorKey;

      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/repo", "README.md", "main");
      });

      expect(fetchFileFn).toHaveBeenCalledWith("owner/repo", "README.md", "main");
      expect(result.current.externalFileName).toBe("README.md");
      expect(result.current.isDirty).toBe(false);
      expect(result.current.editorKey).toBeGreaterThan(initialKey);
    });

    it("同じファイルを再選択しても再取得しない", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Hello", sha: "opened-sha" });
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFileFn })),
      );

      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/repo", "README.md", "main");
      });
      const keyAfterFirst = result.current.editorKey;
      fetchFileFn.mockClear();

      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/repo", "README.md", "main");
      });

      expect(fetchFileFn).not.toHaveBeenCalled();
      expect(result.current.editorKey).toBe(keyAfterFirst);
    });

    it("ネストされたパスからファイル名を抽出する", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "content", sha: "opened-sha" });
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFileFn })),
      );

      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/repo", "docs/guide/intro.md", "main");
      });

      expect(result.current.externalFileName).toBe("intro.md");
    });

    it("取得失敗時はエラー snackbar を出し、選択状態を変えない（401 リグレッション）", async () => {
      const fetchFileFn = jest.fn().mockRejectedValue(new Error("GitHub content fetch failed: 401"));
      const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFileFn })),
      );
      const initialKey = result.current.editorKey;

      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/private-repo", "secret.md", "main");
      });

      expect(result.current.saveSnackbar).toEqual({ message: "githubLoadError", severity: "error" });
      // 保存先が未取得ファイルを指したままにならない（旧本文が新パスへコミットされる事故の防止）
      expect(result.current.externalSaveKind).toBeUndefined();
      expect(result.current.githubDoc).toBeUndefined();
      expect(result.current.externalFileName).toBeUndefined();
      expect(result.current.editorKey).toBe(initialKey);
      consoleError.mockRestore();
    });
  });

  describe("githubOpenRequest（?gh= クエリからの直接オープン）", () => {
    const request = { repo: "owner/repo", branch: "develop", path: "docs/design.md" };

    it("接続済みなら自動でファイルを開く", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Doc", sha: "opened-sha" });
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ isGitHubConnected: true, githubOpenRequest: request, fetchFileFn })),
      );

      await act(async () => {});

      expect(fetchFileFn).toHaveBeenCalledWith("owner/repo", "docs/design.md", "develop");
      expect(result.current.externalFileName).toBe("design.md");
      expect(result.current.externalSaveKind).toBe("github");
    });

    it("未接続なら誘導済みフラグを立てて GitHub サインインへ誘導する", async () => {
      const fetchFileFn = jest.fn();
      const signInFn = jest.fn().mockResolvedValue(undefined);
      renderHook(() =>
        useEditorPage(createHookOptions({ isGitHubConnected: false, githubOpenRequest: request, fetchFileFn, signInFn })),
      );

      await act(async () => {});

      expect(signInFn).toHaveBeenCalledWith("github", { callbackUrl: window.location.href });
      expect(fetchFileFn).not.toHaveBeenCalled();
      expect(sessionStorage.getItem("githubFileOpenAttempt")).toBe("1");
    });

    it("誘導済みなのに未接続で戻ったら再誘導せずエラー snackbar を出す（ループ防止）", async () => {
      sessionStorage.setItem("githubFileOpenAttempt", "1");
      const signInFn = jest.fn();
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ isGitHubConnected: false, githubOpenRequest: request, signInFn })),
      );

      await act(async () => {});

      expect(signInFn).not.toHaveBeenCalled();
      expect(result.current.saveSnackbar).toEqual({ message: "githubOpenSignInRequired", severity: "error" });
      expect(sessionStorage.getItem("githubFileOpenAttempt")).toBeNull();
    });

    it("セッション未確定（undefined）の間は何もしない", async () => {
      const fetchFileFn = jest.fn();
      const signInFn = jest.fn();
      renderHook(() =>
        useEditorPage(createHookOptions({ isGitHubConnected: undefined, githubOpenRequest: request, fetchFileFn, signInFn })),
      );

      await act(async () => {});

      expect(fetchFileFn).not.toHaveBeenCalled();
      expect(signInFn).not.toHaveBeenCalled();
    });

    it("接続済みで開いたら誘導済みフラグを掃除する", async () => {
      sessionStorage.setItem("githubFileOpenAttempt", "1");
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Doc", sha: "opened-sha" });
      renderHook(() =>
        useEditorPage(createHookOptions({ isGitHubConnected: true, githubOpenRequest: request, fetchFileFn })),
      );

      await act(async () => {});

      expect(sessionStorage.getItem("githubFileOpenAttempt")).toBeNull();
    });

    it("githubOpenRequest が無い従来起動では自動オープンもサインイン誘導もしない（回帰）", async () => {
      const fetchFileFn = jest.fn();
      const signInFn = jest.fn();
      renderHook(() =>
        useEditorPage(createHookOptions({ isGitHubConnected: true, fetchFileFn, signInFn })),
      );

      await act(async () => {});

      expect(fetchFileFn).not.toHaveBeenCalled();
      expect(signInFn).not.toHaveBeenCalled();
    });
  });

  describe("handleExternalSave", () => {
    it("開いた時点の sha を送り、次回の保存では応答の sha を使う", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Original", sha: "opened-sha" });
      const fetchFn = jest.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ sha: "first-save-sha" }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ sha: "second-save-sha" }) });
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFileFn, fetchFn })));

      await act(() => result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"));
      act(() => { void result.current.handleExternalSave("# First edit"); });
      await act(() => result.current.handleCommitMessageConfirm("update", true));
      await act(() => result.current.handleExternalSave("# Second edit"));

      expect(fetchFn.mock.calls.map(([, init]) => JSON.parse(init.body).sha)).toEqual([
        "opened-sha", "first-save-sha",
      ]);
    });

    it.each(["上書き", "取り消し"])("コミットメッセージ確定後の 409 を表示し、%s の選択を待つ", async (action) => {
      const content = "# Updated";
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Original", sha: "opened-sha" });
      const fetchFn = jest.fn()
        .mockResolvedValueOnce({ status: 409, ok: false, json: async () => ({ sha: "latest-sha" }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ sha: "saved-sha" }) });
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFileFn, fetchFn })));
      const onSave = jest.fn();

      await act(() => result.current.handleGitHubOpenFile("owner/repo", "README.md", "main"));
      act(() => {
        result.current.handleContentChange(content);
        void result.current.handleExternalSave(content).then(onSave);
      });
      await act(() => result.current.handleCommitMessageConfirm("update", false));

      expect(result.current.commitMessageDialog).toBeNull();
      expect(result.current.githubConflict).toBeTruthy();
      expect(result.current.saveSnackbar).toBeNull();
      expect(result.current.isDirty).toBe(true);
      expect(onSave).not.toHaveBeenCalled();
      expect(fetchFn).toHaveBeenCalledTimes(1);

      if (action === "上書き") {
        await act(() => result.current.handleSaveConflictOverwrite());
        expect(fetchFn).toHaveBeenCalledTimes(2);
        expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toEqual({
          repo: "owner/repo", path: "README.md", branch: "main", content, message: "update", sha: "latest-sha",
        });
        expect(result.current.isDirty).toBe(false);
        expect(result.current.saveSnackbar).toEqual({ message: "fileSaved", severity: "success" });
        expect(onSave).toHaveBeenCalledWith(true);
      } else {
        await act(() => result.current.handleSaveConflictCancel());
        expect(fetchFn).toHaveBeenCalledTimes(1);
        expect(result.current.isDirty).toBe(true);
        expect(result.current.saveSnackbar).toBeNull();
        expect(onSave).toHaveBeenCalledWith(false);
      }
      expect(result.current.githubConflict).toBe(false);
    });

    it("保存成功時に isDirty をリセットし snackbar を表示する", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Original", sha: "opened-sha" });
      const fetchFn = jest.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ sha: "saved-sha", commit: { sha: "abc", message: "update", author: "user", date: "2026-01-01" } }),
      }) as unknown as typeof fetch;

      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFileFn, fetchFn })),
      );

      // ファイルを選択してから保存
      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/repo", "README.md", "main");
      });

      // GitHub 経路の handleExternalSave はコミットメッセージ確定まで解決しないため await しない。
      await act(async () => {
        void result.current.handleExternalSave("# Updated");
      });

      // GitHub 保存はコミットメッセージダイアログを経由する（Task10）。
      expect(result.current.commitMessageDialog).toEqual(
        expect.objectContaining({ open: true, defaultMessage: "Update README.md" }),
      );
      expect(fetchFn).not.toHaveBeenCalledWith("/api/github/content", expect.anything());

      await act(async () => {
        await result.current.handleCommitMessageConfirm("update", false);
      });

      expect(fetchFn).toHaveBeenCalledWith("/api/github/content", expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          repo: "owner/repo",
          path: "README.md",
          content: "# Updated",
          branch: "main",
          message: "update",
          sha: "opened-sha",
        }),
      }));
      expect(result.current.commitMessageDialog).toBeNull();
      expect(result.current.isDirty).toBe(false);
      expect(result.current.saveSnackbar).toEqual({ message: "fileSaved", severity: "success" });
    });

    it("保存失敗時にエラー snackbar を表示する", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Original", sha: "opened-sha" });
      const fetchFn = jest.fn().mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: "Conflict" }),
      }) as unknown as typeof fetch;

      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFileFn, fetchFn })),
      );

      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/repo", "README.md", "main");
      });

      // GitHub 経路の handleExternalSave はコミットメッセージ確定まで解決しないため await しない。
      await act(async () => {
        void result.current.handleExternalSave("# Updated");
      });

      await act(async () => {
        await result.current.handleCommitMessageConfirm("update", false);
      });

      expect(result.current.saveSnackbar).toEqual({ message: "saveError", severity: "error" });
    });

    it("コミットメッセージダイアログをキャンセルすると保存しない", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Original", sha: "opened-sha" });
      const fetchFn = jest.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({}),
      });

      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFileFn, fetchFn: fetchFn as unknown as typeof fetch })),
      );

      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/repo", "README.md", "main");
      });
      fetchFn.mockClear();

      // GitHub 経路の handleExternalSave はコミットメッセージ確定まで解決しないため await しない。
      await act(async () => {
        void result.current.handleExternalSave("# Updated");
      });
      act(() => result.current.handleCommitMessageCancel());

      expect(result.current.commitMessageDialog).toBeNull();
      expect(fetchFn).not.toHaveBeenCalledWith("/api/github/content", expect.anything());
      expect(result.current.saveSnackbar).toBeNull();
    });

    it("「次回から同じメッセージを使う」を選ぶと以降の保存でダイアログをスキップする", async () => {
      const fetchFileFn = jest.fn().mockResolvedValue({ content: "# Original", sha: "opened-sha" });
      const fetchFn = jest.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ sha: "saved-sha" }),
      });

      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFileFn, fetchFn: fetchFn as unknown as typeof fetch })),
      );

      await act(async () => {
        await result.current.handleGitHubOpenFile("owner/repo", "README.md", "main");
      });

      // 初回はコミットメッセージ確定まで解決しないため await しない。
      await act(async () => {
        void result.current.handleExternalSave("# Updated once");
      });
      await act(async () => {
        await result.current.handleCommitMessageConfirm("remembered message", true);
      });
      fetchFn.mockClear();

      await act(async () => {
        await result.current.handleExternalSave("# Updated twice");
      });

      // 2回目は remember 済みのため、ダイアログを経由せず即座に PUT される。
      expect(result.current.commitMessageDialog).toBeNull();
      expect(fetchFn).toHaveBeenCalledWith("/api/github/content", expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          repo: "owner/repo",
          path: "README.md",
          content: "# Updated twice",
          branch: "main",
          message: "remembered message",
          sha: "saved-sha",
        }),
      }));
    });

    it("ファイル未選択時は保存しない", async () => {
      const fetchFn = jest.fn() as unknown as typeof fetch;
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn })),
      );

      await act(async () => {
        await result.current.handleExternalSave("# Content");
      });

      expect(fetchFn).not.toHaveBeenCalled();
    });
  });

  describe("handleCompareModeChange", () => {
    it("比較モードの切替は本文とエディタ再生成に影響しない", () => {
      const { result } = renderHook(() => useEditorPage(createHookOptions()));
      act(() => result.current.handleCompareModeChange(true));
      expect(result.current.externalContent).toBeUndefined();
      expect(result.current.externalCompareContent).toBeNull();
      expect(result.current.editorKey).toBe(0);
    });
  });

  describe("SSO ログイン", () => {
    it("GitHub 接続時に ssoSnackbar が表示される", () => {
      const { result, rerender } = renderHook(
        (props) => useEditorPage(props),
        { initialProps: createHookOptions({ isGitHubConnected: false }) },
      );

      rerender(createHookOptions({ isGitHubConnected: true }));
      expect(result.current.ssoSnackbar).toBe("githubConnected");
    });

    it("ログアウト時に disconnected メッセージが表示される", () => {
      const { result, rerender } = renderHook(
        (props) => useEditorPage(props),
        { initialProps: createHookOptions({ isGitHubConnected: true }) },
      );

      rerender(createHookOptions({ isGitHubConnected: false }));
      expect(result.current.ssoSnackbar).toBe("githubDisconnected");
    });

    it("セッション読込中から接続済みへ確定しただけでは snackbar を出さない（リロード時の誤通知）", () => {
      const { result, rerender } = renderHook(
        (props) => useEditorPage(props),
        { initialProps: createHookOptions({ isGitHubConnected: undefined }) },
      );

      // useSession は最初 status:'loading'（未確定）を返し、その後 GitHub 接続済みが判明する。
      rerender(createHookOptions({ isGitHubConnected: true }));
      expect(result.current.ssoSnackbar).toBeNull();
    });

    it("未確定→未接続→接続の遷移では接続時のみ snackbar を出す", () => {
      const { result, rerender } = renderHook(
        (props) => useEditorPage(props),
        { initialProps: createHookOptions({ isGitHubConnected: undefined }) },
      );

      rerender(createHookOptions({ isGitHubConnected: false }));
      expect(result.current.ssoSnackbar).toBeNull();

      rerender(createHookOptions({ isGitHubConnected: true }));
      expect(result.current.ssoSnackbar).toBe("githubConnected");
    });

    it("GitHub 未接続のままなら本文クリアも snackbar も起きない（Google のみサインイン相当）", () => {
      localStorage.setItem("anytime-markdown-content", "draft");
      const { result, rerender } = renderHook(
        (props) => useEditorPage(props),
        { initialProps: createHookOptions({ isGitHubConnected: false }) },
      );

      // Google サインインで session は非 null になるが GitHub は未接続のまま。
      rerender(createHookOptions({ isGitHubConnected: false }));
      expect(result.current.ssoSnackbar).toBeNull();
      expect(result.current.externalContent).toBeUndefined();
      expect(localStorage.getItem("anytime-markdown-content")).toBe("draft");
    });
  });

  describe("snackbar 制御", () => {
    it("setSsoSnackbar で snackbar を制御できる", () => {
      const { result } = renderHook(() => useEditorPage(createHookOptions()));
      act(() => result.current.setSsoSnackbar("test message"));
      expect(result.current.ssoSnackbar).toBe("test message");
      act(() => result.current.setSsoSnackbar(null));
      expect(result.current.ssoSnackbar).toBeNull();
    });

    it("setSaveSnackbar で snackbar を制御できる", () => {
      const { result } = renderHook(() => useEditorPage(createHookOptions()));
      act(() => result.current.setSaveSnackbar({ message: "saved", severity: "success" }));
      expect(result.current.saveSnackbar).toEqual({ message: "saved", severity: "success" });
      act(() => result.current.setSaveSnackbar(null));
      expect(result.current.saveSnackbar).toBeNull();
    });
  });

  describe("handleExternalSave の保存完了通知（未保存ガード連携）", () => {
    const originalApiKey = process.env.NEXT_PUBLIC_GOOGLE_API_KEY;
    const originalAppId = process.env.NEXT_PUBLIC_GOOGLE_APP_ID;

    afterEach(() => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = originalApiKey;
      process.env.NEXT_PUBLIC_GOOGLE_APP_ID = originalAppId;
    });

    /** Drive で開いた状態にする（POST 経由で driveFileRef を持たせる）。 */
    async function makeDriveFile(
      current: () => { handleSaveToDriveConfirm: (name: string) => Promise<void> },
      fetchFn: jest.Mock,
    ): Promise<void> {
      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ fileId: "f1", name: "note.md", headRevisionId: "rev1" }),
      });
      await act(async () => { await current().handleSaveToDriveConfirm("note.md"); });
      fetchFn.mockClear();
    }

    it("Drive 保存が成功したら true を返す", async () => {
      const fetchFn = jest.fn();
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch })),
      );
      await makeDriveFile(() => result.current, fetchFn);

      fetchFn.mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ headRevisionId: "rev2" }) });
      let saved: boolean | undefined;
      await act(async () => { saved = await result.current.handleExternalSave("body"); });

      expect(saved).toBe(true);
    });

    it("Drive 保存が 409 競合なら false を返す（本文を破棄させない）", async () => {
      const fetchFn = jest.fn();
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch })),
      );
      await makeDriveFile(() => result.current, fetchFn);

      fetchFn.mockResolvedValueOnce({ status: 409, ok: false, json: () => Promise.resolve({ headRevisionId: "rev9" }) });
      let saved: boolean | undefined;
      await act(async () => { saved = await result.current.handleExternalSave("body"); });

      expect(saved).toBe(false);
      expect(result.current.driveConflict).not.toBeNull();
    });

    it("Drive 保存が失敗したら false を返す", async () => {
      const fetchFn = jest.fn();
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch })),
      );
      await makeDriveFile(() => result.current, fetchFn);

      fetchFn.mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.resolve({ error: "boom" }) });
      let saved: boolean | undefined;
      await act(async () => { saved = await result.current.handleExternalSave("body"); });

      expect(saved).toBe(false);
    });

    it("GitHub 経路はコミットメッセージ確定まで解決せず、確定で true を返す", async () => {
      const fetchFn = jest.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ sha: "saved-sha" }) });
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch, isGitHubConnected: true })),
      );
      await act(async () => { await result.current.handleGitHubOpenFile("o/r", "a.md", "main"); });

      let saved: boolean | undefined;
      let settled = false;
      await act(async () => {
        void result.current.handleExternalSave("body").then((v) => { saved = v; settled = true; });
      });
      expect(settled).toBe(false);
      expect(result.current.commitMessageDialog?.open).toBe(true);

      await act(async () => { await result.current.handleCommitMessageConfirm("msg", false); });
      expect(saved).toBe(true);
    });

    it("GitHub 経路でコミットメッセージをキャンセルしたら false を返す", async () => {
      const fetchFn = jest.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch, isGitHubConnected: true })),
      );
      await act(async () => { await result.current.handleGitHubOpenFile("o/r", "a.md", "main"); });

      let saved: boolean | undefined;
      await act(async () => {
        void result.current.handleExternalSave("body").then((v) => { saved = v; });
      });
      await act(async () => { result.current.handleCommitMessageCancel(); });

      expect(saved).toBe(false);
    });

    it("保存先が無ければ false を返す", async () => {
      const { result } = renderHook(() => useEditorPage(createHookOptions()));
      let saved: boolean | undefined;
      await act(async () => { saved = await result.current.handleExternalSave("body"); });
      expect(saved).toBe(false);
    });
  });

  describe("Drive への新規保存", () => {
    it("handleSaveToDriveClick でファイル名ダイアログが開く（既定名は現在のファイル名）", () => {
      const { result } = renderHook(() => useEditorPage(createHookOptions()));
      act(() => result.current.handleSaveToDriveClick("note.md"));
      expect(result.current.driveSaveAsDialog).toEqual({ open: true, defaultName: "note.md" });
    });

    it("確定すると POST /api/drive/content を呼び、以後の保存先が新ファイルになる", async () => {
      const fetchFn = jest.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ fileId: "new-1", name: "note.md", headRevisionId: "rev1" }),
      }) as unknown as typeof fetch;
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFn })));

      act(() => result.current.handleSaveToDriveClick("note.md"));
      await act(async () => {
        await result.current.handleSaveToDriveConfirm("note.md");
      });

      const [url, init] = (fetchFn as jest.Mock).mock.calls[0];
      expect(url).toBe("/api/drive/content");
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({ name: "note.md", content: "" });
      expect(result.current.driveSaveAsDialog).toBeNull();
      expect(result.current.hasDriveFile).toBe(true);
      expect(result.current.saveSnackbar).toEqual({ message: "fileSaved", severity: "success" });
    });

    it("失敗時は driveCreateError を通知し保存先を切り替えない", async () => {
      const fetchFn = jest.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: () => Promise.resolve({ error: "forbidden" }),
      }) as unknown as typeof fetch;
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFn })));

      await act(async () => {
        await result.current.handleSaveToDriveConfirm("note.md");
      });

      expect(result.current.hasDriveFile).toBe(false);
      expect(result.current.saveSnackbar).toEqual({
        message: "driveCreateError",
        severity: "error",
      });
    });

    it("未サインイン（401）なら google サインインへ遷移する", async () => {
      const signInFn = jest.fn().mockResolvedValue(undefined);
      const fetchFn = jest.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: () => Promise.resolve({ error: "Not authenticated" }),
      }) as unknown as typeof fetch;
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFn, signInFn })));

      await act(async () => {
        await result.current.handleSaveToDriveConfirm("note.md");
      });

      expect(signInFn).toHaveBeenCalledWith("google", { callbackUrl: window.location.href });
      expect(result.current.saveSnackbar).toBeNull();
    });

    it("キャンセルでダイアログが閉じ、fetch を呼ばない", () => {
      const fetchFn = jest.fn() as unknown as typeof fetch;
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFn })));
      act(() => result.current.handleSaveToDriveClick("note.md"));
      act(() => result.current.handleSaveToDriveCancel());
      expect(result.current.driveSaveAsDialog).toBeNull();
      expect(fetchFn).not.toHaveBeenCalled();
    });
  });

  describe("handleDriveOpen", () => {
    const originalApiKey = process.env.NEXT_PUBLIC_GOOGLE_API_KEY;
    const originalAppId = process.env.NEXT_PUBLIC_GOOGLE_APP_ID;

    beforeEach(() => {
      process.env.NEXT_PUBLIC_GOOGLE_APP_ID = "319387139351";
    });

    afterEach(() => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = originalApiKey;
      process.env.NEXT_PUBLIC_GOOGLE_APP_ID = originalAppId;
    });

    it("appId 未設定なら driveApiKeyMissing を通知しサインインへ進まない", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      process.env.NEXT_PUBLIC_GOOGLE_APP_ID = "";
      const signInFn = jest.fn();
      const { result } = renderHook(() => useEditorPage(createHookOptions({ signInFn })));

      await act(async () => {
        await result.current.handleDriveOpen();
      });

      expect(signInFn).not.toHaveBeenCalled();
      expect(result.current.saveSnackbar).toEqual({
        message: "driveApiKeyMissing",
        severity: "error",
      });
    });

    it("API キー未設定なら driveApiKeyMissing を通知しサインインへ進まない", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "";
      const signInFn = jest.fn();
      const { result } = renderHook(() => useEditorPage(createHookOptions({ signInFn })));

      await act(async () => {
        await result.current.handleDriveOpen();
      });

      expect(signInFn).not.toHaveBeenCalled();
      expect(result.current.saveSnackbar).toEqual({
        message: "driveApiKeyMissing",
        severity: "error",
      });
    });

    it("Google トークン未取得（401）なら google サインインへ遷移する", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      const signInFn = jest.fn().mockResolvedValue(undefined);
      const fetchFn = jest.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: () => Promise.resolve({ error: "Not authenticated" }),
      }) as unknown as typeof fetch;
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFn, signInFn })));

      await act(async () => {
        await result.current.handleDriveOpen();
      });

      expect(signInFn).toHaveBeenCalledWith("google", { callbackUrl: window.location.href });
      expect(result.current.saveSnackbar).toBeNull();
    });

    it("トークン応答に accessToken が無ければ google サインインへ遷移する", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      const signInFn = jest.fn().mockResolvedValue(undefined);
      const fetchFn = jest.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({}),
      }) as unknown as typeof fetch;
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFn, signInFn })));

      await act(async () => {
        await result.current.handleDriveOpen();
      });

      expect(signInFn).toHaveBeenCalledWith("google", { callbackUrl: window.location.href });
    });

    it("サインイン起動に失敗したら driveSignInRequired を通知する", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      const signInFn = jest.fn().mockRejectedValue(new Error("popup blocked"));
      const fetchFn = jest.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: () => Promise.resolve({}),
      }) as unknown as typeof fetch;
      const { result } = renderHook(() => useEditorPage(createHookOptions({ fetchFn, signInFn })));

      await act(async () => {
        await result.current.handleDriveOpen();
      });

      expect(result.current.saveSnackbar).toEqual({
        message: "driveSignInRequired",
        severity: "error",
      });
    });

    /** トークン取得に成功する fetchFn を作る（以降の応答は呼び出し側が積む）。 */
    function createAuthedFetch(): jest.Mock {
      const fetchFn = jest.fn();
      fetchFn.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ accessToken: "tok" }) });
      return fetchFn;
    }

    it("選択したファイルの本文を読み込み保存先を Drive にする", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      const fetchFn = createAuthedFetch();
      pickDriveMarkdownFile.mockResolvedValueOnce({ fileId: "f1" });
      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ name: "note.md", headRevisionId: "rev1", content: "# body" }),
      });
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch })),
      );
      const keyBefore = result.current.editorKey;

      await act(async () => { await result.current.handleDriveOpen(); });

      expect(fetchFn).toHaveBeenLastCalledWith("/api/drive/content?fileId=f1");
      expect(result.current.externalFileName).toBe("note.md");
      expect(result.current.externalSaveKind).toBe("drive");
      expect(result.current.hasDriveFile).toBe(true);
      expect(result.current.isDirty).toBe(false);
      expect(result.current.editorKey).toBe(keyBefore + 1);
      expect(result.current.saveSnackbar).toBeNull();
    });

    it("fileId を URL エンコードして問い合わせる", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      const fetchFn = createAuthedFetch();
      pickDriveMarkdownFile.mockResolvedValueOnce({ fileId: "a b/c" });
      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ name: "n.md", headRevisionId: "r", content: "" }),
      });
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch })),
      );

      await act(async () => { await result.current.handleDriveOpen(); });

      expect(fetchFn).toHaveBeenLastCalledWith("/api/drive/content?fileId=a%20b%2Fc");
    });

    it("Picker をキャンセルしたら本文を読みに行かない", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      const fetchFn = createAuthedFetch();
      pickDriveMarkdownFile.mockResolvedValueOnce(null);
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch })),
      );

      await act(async () => { await result.current.handleDriveOpen(); });

      expect(fetchFn).toHaveBeenCalledTimes(1); // トークン取得のみ
      expect(result.current.hasDriveFile).toBe(false);
      expect(result.current.externalSaveKind).toBeUndefined();
    });

    it("本文取得が失敗したら driveLoadError を通知し保存先を切り替えない", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      const fetchFn = createAuthedFetch();
      pickDriveMarkdownFile.mockResolvedValueOnce({ fileId: "f1" });
      fetchFn.mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({ error: "not found" }) });
      const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch })),
      );

      await act(async () => { await result.current.handleDriveOpen(); });

      expect(result.current.saveSnackbar).toEqual({ message: "driveLoadError", severity: "error" });
      expect(result.current.hasDriveFile).toBe(false);
      expect(result.current.externalSaveKind).toBeUndefined();
      warnSpy.mockRestore();
    });

    it("本文応答の形が想定外なら driveLoadError を通知し保存先を切り替えない", async () => {
      process.env.NEXT_PUBLIC_GOOGLE_API_KEY = "test-api-key";
      const fetchFn = createAuthedFetch();
      pickDriveMarkdownFile.mockResolvedValueOnce({ fileId: "f1" });
      fetchFn.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ name: "n.md" }) });
      const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      const { result } = renderHook(() =>
        useEditorPage(createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch })),
      );

      await act(async () => { await result.current.handleDriveOpen(); });

      expect(result.current.saveSnackbar).toEqual({ message: "driveLoadError", severity: "error" });
      expect(result.current.hasDriveFile).toBe(false);
      warnSpy.mockRestore();
    });
  });

  describe("Drive UI からの起動（?state=）", () => {
    const openState = JSON.stringify({ ids: ["f1"], action: "open", userId: "u1" });
    const createState = JSON.stringify({ action: "create", folderId: "fold1", userId: "u1" });

    /** トークン取得に成功する fetchFn を作る。 */
    function createAuthedFetch(): jest.Mock {
      const fetchFn = jest.fn();
      fetchFn.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ accessToken: "tok" }) });
      return fetchFn;
    }

    async function renderWithState(
      driveOpenState: string | null,
      fetchFn: jest.Mock,
      overrides: Partial<Parameters<typeof useEditorPage>[0]> = {},
    ) {
      const hook = renderHook(() =>
        useEditorPage(
          createHookOptions({ fetchFn: fetchFn as unknown as typeof fetch, driveOpenState, ...overrides }),
        ),
      );
      // ブートストラップは effect 内の非同期処理なので、解決まで待つ。
      await act(async () => { await Promise.resolve(); });
      return hook;
    }

    it("action: open なら本文を読み込み保存先を Drive にする", async () => {
      const fetchFn = createAuthedFetch();
      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ name: "note.md", headRevisionId: "rev1", content: "# body" }),
      });

      const { result } = await renderWithState(openState, fetchFn);

      expect(fetchFn).toHaveBeenLastCalledWith("/api/drive/content?fileId=f1");
      expect(result.current.externalFileName).toBe("note.md");
      expect(result.current.externalSaveKind).toBe("drive");
      expect(result.current.hasDriveFile).toBe(true);
    });

    it("action: create なら空文書で起動し、初回保存で parentId を送る", async () => {
      const fetchFn = createAuthedFetch();
      const { result } = await renderWithState(createState, fetchFn);

      expect(result.current.externalContent).toBe("");
      expect(result.current.hasDriveFile).toBe(false);
      expect(result.current.externalSaveKind).toBeUndefined();

      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ fileId: "new1", name: "n.md", headRevisionId: "r1" }),
      });
      await act(async () => { await result.current.handleSaveToDriveConfirm("n.md"); });

      const [, init] = fetchFn.mock.calls.at(-1) as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toMatchObject({ name: "n.md", parentId: "fold1" });
    });

    it("2 度目の保存では parentId を送らない（新規作成の一度きり）", async () => {
      const fetchFn = createAuthedFetch();
      const { result } = await renderWithState(createState, fetchFn);

      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ fileId: "new1", name: "n.md", headRevisionId: "r1" }),
      });
      await act(async () => { await result.current.handleSaveToDriveConfirm("n.md"); });

      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ fileId: "new2", name: "n2.md", headRevisionId: "r1" }),
      });
      await act(async () => { await result.current.handleSaveToDriveConfirm("n2.md"); });

      const [, init] = fetchFn.mock.calls.at(-1) as [string, RequestInit];
      expect(JSON.parse(init.body as string)).not.toHaveProperty("parentId");
    });

    it("未サインインなら state を退避してサインインへ送る", async () => {
      const fetchFn = jest.fn().mockResolvedValue({ ok: false, status: 401, json: () => Promise.resolve({}) });
      const signInFn = jest.fn().mockResolvedValue(undefined);

      await renderWithState(openState, fetchFn, { signInFn });

      expect(signInFn).toHaveBeenCalledWith("google", { callbackUrl: window.location.href });
      expect(sessionStorage.getItem("driveOpenIntent")).toBe(openState);
    });

    it("URL の state から復帰したら退避 intent を残さない（無条件消費）", async () => {
      // OAuth 往復で state 付き URL を保ったまま戻ったケース。intent が残ると後で誤発火する。
      sessionStorage.setItem("driveOpenIntent", openState);
      const fetchFn = createAuthedFetch();
      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ name: "note.md", headRevisionId: "rev1", content: "# body" }),
      });

      await renderWithState(openState, fetchFn);

      expect(sessionStorage.getItem("driveOpenIntent")).toBeNull();
    });

    it("URL に state が無ければ退避した intent から復元する", async () => {
      sessionStorage.setItem("driveOpenIntent", openState);
      const fetchFn = createAuthedFetch();
      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ name: "note.md", headRevisionId: "rev1", content: "# body" }),
      });

      const { result } = await renderWithState(null, fetchFn);

      expect(result.current.hasDriveFile).toBe(true);
      expect(sessionStorage.getItem("driveOpenIntent")).toBeNull(); // 消費済み
    });

    it("state が無く intent も無ければ何もしない", async () => {
      const fetchFn = jest.fn();
      const { result } = await renderWithState(null, fetchFn);

      expect(fetchFn).not.toHaveBeenCalled();
      expect(result.current.hasDriveFile).toBe(false);
    });

    it("state が不正なら何もしない", async () => {
      const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      const fetchFn = jest.fn();

      const { result } = await renderWithState("{ not json", fetchFn);

      expect(fetchFn).not.toHaveBeenCalled();
      expect(result.current.hasDriveFile).toBe(false);
      warnSpy.mockRestore();
    });

    it("未保存の下書きがあり確認手段が無ければ本文を破棄せず中断する", async () => {
      writeDraft("# 未保存の作業");
      const fetchFn = jest.fn();

      const { result } = await renderWithState(openState, fetchFn);

      expect(fetchFn).not.toHaveBeenCalled();
      expect(result.current.saveSnackbar).toEqual({ message: "driveOpenDraftBlocked", severity: "error" });
      expect(result.current.hasDriveFile).toBe(false);
    });

    it("未保存の下書きがあっても破棄が承認されれば読み込む", async () => {
      writeDraft("# 未保存の作業");
      const fetchFn = createAuthedFetch();
      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ name: "note.md", headRevisionId: "rev1", content: "# body" }),
      });
      const confirmDiscardDraft = jest.fn().mockResolvedValue(true);

      const { result } = await renderWithState(openState, fetchFn, { confirmDiscardDraft });

      expect(confirmDiscardDraft).toHaveBeenCalled();
      expect(result.current.hasDriveFile).toBe(true);
    });

    it("破棄が拒否されたら読み込まない", async () => {
      writeDraft("# 未保存の作業");
      const fetchFn = jest.fn();
      const confirmDiscardDraft = jest.fn().mockResolvedValue(false);

      const { result } = await renderWithState(openState, fetchFn, { confirmDiscardDraft });

      expect(fetchFn).not.toHaveBeenCalled();
      expect(result.current.hasDriveFile).toBe(false);
    });

    it("後から GitHub セッションが解決しても読み込んだ本文を空へ戻さない", async () => {
      const fetchFn = createAuthedFetch();
      fetchFn.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ name: "note.md", headRevisionId: "rev1", content: "# body" }),
      });
      const { result, rerender } = renderHook(
        ({ isGitHubConnected }) =>
          useEditorPage(
            createHookOptions({
              fetchFn: fetchFn as unknown as typeof fetch,
              driveOpenState: openState,
              isGitHubConnected,
            }),
          ),
        { initialProps: { isGitHubConnected: undefined as boolean | undefined } },
      );
      await act(async () => { await Promise.resolve(); });
      expect(result.current.hasDriveFile).toBe(true);

      await act(async () => { rerender({ isGitHubConnected: true }); });

      expect(result.current.externalFileName).toBe("note.md");
      expect(result.current.externalContent).not.toBe("");
    });
  });
});
