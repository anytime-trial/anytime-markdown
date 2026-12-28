/**
 * 全体レビュー（2026-12-28）の指摘 4:
 * GitHub に接続済みだと、ファイルを選ばずに書いた文章が再読み込みで消える。
 */
import { renderHook } from "@testing-library/react";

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
  fetchFileContent: jest.fn().mockResolvedValue("# Test"),
}));

import { useEditorPage } from "../app/[locale]/markdown/useEditorPage";

const DRAFT_KEY = "anytime-markdown-content";
const options = {
  isGitHubConnected: true,
  t: (key: string) => key,
  fetchFileFn: jest.fn(),
  fetchFn: jest.fn(),
};

describe("GitHub 接続済みで、ファイルを選んでいないときの下書き", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("下書き保存が有効なまま（externalContent が undefined）になる", () => {
    const { result } = renderHook(() => useEditorPage(options));
    // page.tsx は externalContent === undefined のときだけ persistDraft を有効にする
    expect(result.current.externalContent).toBeUndefined();
  });

  it("接続後の最初の表示では、接続前の下書きを空にする", () => {
    localStorage.setItem(DRAFT_KEY, "接続前の下書き");
    const { result } = renderHook(() => useEditorPage(options));
    expect(localStorage.getItem(DRAFT_KEY)).toBe("");
    expect(result.current.externalContent).toBeUndefined();
  });

  it("再読み込みでは、接続後に書いた下書きを残して復元できる", () => {
    renderHook(() => useEditorPage(options));
    localStorage.setItem(DRAFT_KEY, "接続後に書いた文章");
    // 再読み込み: sessionStorage は残り、フックは作り直される
    const { result } = renderHook(() => useEditorPage(options));
    expect(localStorage.getItem(DRAFT_KEY)).toBe("接続後に書いた文章");
    expect(result.current.externalContent).toBeUndefined();
  });
});
