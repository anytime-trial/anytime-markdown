import { render, screen } from "@testing-library/react";
import React from "react";

jest.mock("@anytime-markdown/markdown-react-islands", () => require("../__mocks__/markdown-react-islands"));

jest.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

let mockLocale = "ja";
jest.mock("../app/[locale]/LocaleProvider", () => ({
  useLocaleSwitch: () => ({ locale: mockLocale, setLocale: jest.fn() }),
}));

jest.mock("../app/[locale]/providers", () => ({
  useThemeMode: () => ({ themeMode: "light", setThemeMode: jest.fn() }),
  usePreset: () => ({ presetName: "professional", setPresetName: jest.fn() }),
}));

jest.mock("@anytime-markdown/markdown-editor/templates", () => ({
  getMarkdownAllTemplate: (locale: string) => locale === "ja" ? "# 日本語のテンプレート" : "# English template",
}));

jest.mock("next/dynamic", () => () => {
  const MockComponent = ({ initialContent, untrustedContent }: Readonly<{ initialContent: string; untrustedContent?: boolean }>) => (
    <div data-testid="editor-page" data-untrusted={String(untrustedContent)}>{initialContent}</div>
  );
  MockComponent.displayName = "MockDynamic";
  return MockComponent;
});

import MarkdownTemplatePreview from "../app/[locale]/press/components/MarkdownTemplatePreview";

describe("MarkdownTemplatePreview", () => {
  const originalFetch = global.fetch;
  const mockFetch = jest.fn();

  beforeEach(() => {
    mockFetch.mockClear();
    global.fetch = mockFetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it.each([
    ["ja", "# 日本語のテンプレート"],
    ["en", "# English template"],
  ])("renders the %s template without fetching", (locale, expectedContent) => {
    mockLocale = locale;
    render(<MarkdownTemplatePreview />);

    expect(screen.getByTestId("editor-page").textContent).toBe(expectedContent);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    // 同梱の本文は自分たちが書いたものなので、信頼境界属性を付けない
    expect(screen.getByTestId("editor-page").getAttribute("data-untrusted")).toBe("false");
  });
});
