import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";

jest.mock("@anytime-markdown/markdown-editor", () => ({
  DEFAULT_DARK_BG: "#0D1117",
  DEFAULT_LIGHT_BG: "#F8F9FA",
}));

import FileListPanel from "../app/[locale]/docs/edit/FileListPanel";

const baseProps = {
  fileInputRef: { current: null },
  singleFileInputRef: { current: null },
  onUpload: jest.fn(),
  onFileUpload: jest.fn(),
  uploading: false,
  onDeleteFolderRequest: jest.fn(),
  onDeleteFileRequest: jest.fn(),
  urlLinks: [],
  onAddUrlLink: jest.fn(),
  onDeleteUrlLink: jest.fn(),
  t: ((key: string) => key) as any,
};

const rootMd = { key: "docs/guide.md", name: "guide.md", lastModified: "", size: 1 };
const rootImage = { key: "docs/logo.png", name: "logo.png", lastModified: "", size: 1 };
const folderMd = { key: "docs/manual/manual.ja.md", name: "manual/manual.ja.md", lastModified: "", size: 1 };

describe("FileListPanel のルート直下ファイル", () => {
  it("ルート直下へアップロードした Markdown を、カテゴリへ配置できるラベルとして表示する", () => {
    render(<FileListPanel {...baseProps} files={[folderMd, rootMd] as any} />);
    expect(screen.getByText("manual/")).toBeTruthy();
    expect(screen.getByText("guide.md")).toBeTruthy();
  });

  it("ルート直下の Markdown をドラッグすると application/x-doc-file でキーと名前を渡す", () => {
    render(<FileListPanel {...baseProps} files={[rootMd] as any} />);
    const setData = jest.fn();
    const item = screen.getByText("guide.md").closest("li") as HTMLElement;
    expect(item.getAttribute("draggable")).toBe("true");
    fireEvent.dragStart(item, { dataTransfer: { setData, effectAllowed: "" } });
    expect(setData).toHaveBeenCalledWith(
      "application/x-doc-file",
      JSON.stringify({ key: "docs/guide.md", name: "guide.md" }),
    );
  });

  it("ルート直下の画像はカテゴリへ配置する対象ではないため表示しない", () => {
    render(<FileListPanel {...baseProps} files={[rootImage] as any} />);
    expect(screen.queryByText("logo.png")).toBeNull();
  });

  it("ルート直下ファイルの削除ボタンで onDeleteFileRequest を呼ぶ", () => {
    const onDeleteFileRequest = jest.fn();
    render(<FileListPanel {...baseProps} onDeleteFileRequest={onDeleteFileRequest} files={[rootMd] as any} />);
    const item = screen.getByText("guide.md").closest("li") as HTMLElement;
    fireEvent.click(item.querySelector('button[aria-label="docsDelete"]') as HTMLElement);
    expect(onDeleteFileRequest).toHaveBeenCalledWith(rootMd);
  });
});
