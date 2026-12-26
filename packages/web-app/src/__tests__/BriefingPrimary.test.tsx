/** 紙面の Trail の節（埋め込みと 3 つのボタン）の検証。 */
import { render, screen } from "@testing-library/react";
import React from "react";

import enMessages from "../app/[locale]/press/i18n/en.json";
import jaMessages from "../app/[locale]/press/i18n/ja.json";

let mockLocale: "ja" | "en" = "ja";
let mockTheme: "light" | "dark" = "light";

jest.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (key: string) => {
    const press = mockLocale === "en" ? enMessages : jaMessages;
    if (namespace === "press.briefing") return (press.briefing as Record<string, string>)[key];
    if (namespace === "press.cta") return (press.cta as Record<string, string>)[key];
    return `${namespace}.${key}`;
  },
}));
jest.mock("../i18n/navigation", () => ({ Link: "a" }));
jest.mock("../app/[locale]/LocaleProvider", () => ({ useLocaleSwitch: () => ({ locale: mockLocale }) }));
jest.mock("../app/[locale]/providers", () => ({ useThemeMode: () => ({ themeMode: mockTheme }) }));
jest.mock("../app/[locale]/press/press.module.css", () => new Proxy({}, { get: (_t, key) => key }));

import { BriefingPrimary } from "../app/[locale]/press/components/Briefing";

describe("BriefingPrimary", () => {
  afterEach(() => {
    mockLocale = "ja";
    mockTheme = "light";
  });

  it("ビューアを埋め込み、ビューア・Marketplace・GitHub へのボタンを並べる", () => {
    render(<BriefingPrimary view="message" />);
    expect(screen.getByTitle(jaMessages.briefing.trailMessageFrameTitle).getAttribute("src")).toBe(
      "https://trail.anytime-trial.com/embed?tab=1&lang=ja&theme=light",
    );
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "https://trail.anytime-trial.com/?tab=1",
      "https://marketplace.visualstudio.com/items?itemName=anytime-trial.anytime-trail",
      "https://github.com/anytime-trial/anytime-trail",
    ]);
    expect(screen.getByRole("link", { name: /GitHub/ })).toBeTruthy();
  });

  it("言語とテーマの切り替えに埋め込みが追従する", () => {
    const { rerender } = render(<BriefingPrimary view="model" />);
    const before = screen.getByTitle(jaMessages.briefing.trailModelFrameTitle);
    mockLocale = "en";
    mockTheme = "dark";
    rerender(<BriefingPrimary view="model" subtitle="rerender" />);
    expect(screen.getByTitle(enMessages.briefing.trailModelFrameTitle).getAttribute("src")).toBe(
      "https://trail.anytime-trial.com/embed?tab=4&c4level=2&lang=en&theme=dark",
    );
    // 同じ要素の src を書き換えると、iframe の遷移が親ページの履歴に積まれ「戻る」が効かなくなる
    expect(screen.getByTitle(enMessages.briefing.trailModelFrameTitle)).not.toBe(before);
  });
});
