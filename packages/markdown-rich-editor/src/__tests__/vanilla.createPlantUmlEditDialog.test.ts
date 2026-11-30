/**
 * createPlantUmlEditDialog のユニットテスト
 */

jest.mock("@anytime-markdown/markdown-editor", () => ({
  ...jest.requireActual("@anytime-markdown/markdown-editor"),
  getDivider: () => "#ccc",
  getEditDialogBg: () => "#fff",
  getTextDisabled: () => "#888",
  getTextPrimary: () => "#000",
  getTextSecondary: () => "#555",
  getActionHover: () => "rgba(0,0,0,0.04)",
  DEFAULT_DARK_BG: "#1e1e1e",
  DEFAULT_LIGHT_BG: "#ffffff",
  PLANTUML_SAMPLES: [],
  PLANTUML_CONSENT_KEY: "plantuml_consent",
  FS_CODE_INITIAL_WIDTH: 500,
  FS_CODE_MIN_WIDTH: 120,
  FS_PANEL_HEADER_FONT_SIZE: "0.75rem",
  CHIP_FONT_SIZE: "0.75rem",
  FS_CHIP_HEIGHT: 26,
  FS_ZOOM_LABEL_WIDTH: 36,
  SMALL_CAPTION_FONT_SIZE: "0.75rem",
}));

jest.mock("@anytime-markdown/ui-core/Dialog", () => ({
  createDialog: ({ onClose }: { onClose: () => void }) => {
    const el = document.createElement("div");
    const paper = document.createElement("div");
    el.appendChild(paper);
    document.body.appendChild(el);
    return { el, paper, destroy: jest.fn(() => el.remove()) };
  },
}));

jest.mock("@anytime-markdown/ui-core/Tabs", () => ({
  createTabs: () => ({ el: document.createElement("div"), update: jest.fn(), destroy: jest.fn() }),
}));

jest.mock("@anytime-markdown/ui-core/Button", () => ({
  createButton: () => ({ el: document.createElement("button"), destroy: jest.fn() }),
}));

jest.mock("@anytime-markdown/ui-core/IconButton", () => ({
  createIconButton: () => ({ el: document.createElement("button"), destroy: jest.fn() }),
}));

jest.mock("@anytime-markdown/ui-core/Menu", () => ({
  createMenu: () => ({ el: document.createElement("div"), destroy: jest.fn() }),
}));

jest.mock("@anytime-markdown/ui-core/MenuItem", () => ({
  createMenuItem: () => ({ el: document.createElement("div"), destroy: jest.fn() }),
}));

jest.mock("../hooks/usePlantUmlRender", () => ({
  resolvePlantUmlImageUrl: jest.fn(async (_code: string, isDark: boolean) => `https://plantuml.example.com/svg/enc?dark=${isDark}`),
  getPlantUmlConsent: jest.fn(() => "accepted"),
  isPlantUmlExternal: jest.fn(() => true),
  PLANTUML_LOCAL_DEBOUNCE_MS: 400,
}));

jest.mock("../utils/plantumlConfig", () => ({
  extractPlantUmlConfig: (code: string) => ({ config: "", body: code }),
  mergePlantUmlConfig: (_config: string, body: string) => body,
}));

jest.mock("../utils/diagramAltText", () => ({
  extractDiagramAltText: () => "plantuml diagram",
}));

jest.mock("../vanilla/diagramCapture", () => ({
  captureDiagramPng: jest.fn(),
  exportDiagramSource: jest.fn(),
}));

import { createCodeEditState } from "../vanilla/codeEditState";
import { createPlantUmlEditDialog } from "../vanilla/createPlantUmlEditDialog";
import { getPlantUmlConsent, isPlantUmlExternal, resolvePlantUmlImageUrl } from "../hooks/usePlantUmlRender";

function makeNode(text: string) {
  return { textContent: text, content: { size: text.length } } as unknown as import("@anytime-markdown/markdown-pm/model").Node;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const makeEditor = () => ({ schema: { text: (s: string) => ({ text: s }) }, chain: () => ({ command: (fn: any) => { fn({ tr: { replaceWith: jest.fn(), delete: jest.fn() } }); return { run: jest.fn() }; } }) } as any);

const t = (key: string) => key;
const PLANTUML_LOCAL_DEBOUNCE_MS = 400;

describe("createPlantUmlEditDialog", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    jest.clearAllMocks();
    (getPlantUmlConsent as jest.Mock).mockReset().mockReturnValue("accepted");
    (isPlantUmlExternal as jest.Mock).mockReset().mockReturnValue(true);
  });

  it("生成時に dialog が document.body に append される（consent=accepted）", () => {
    const state = createCodeEditState({ editor: makeEditor(), pos: 0, node: makeNode("@startuml"), onClose: jest.fn() });
    const handle = createPlantUmlEditDialog({
      label: "PlantUML", code: "@startuml",
      isDark: false, editorBg: "#fff", fontSize: 16, lineHeight: 1.5,
      state, t, onClose: jest.fn(),
    });
    expect(document.body.contains(handle.el)).toBe(true);
    handle.destroy();
  });

  it("destroy で dialog が DOM から削除される", () => {
    const state = createCodeEditState({ editor: makeEditor(), pos: 0, node: makeNode("@startuml"), onClose: jest.fn() });
    const handle = createPlantUmlEditDialog({
      label: "PlantUML", code: "@startuml",
      isDark: false, editorBg: "#fff", fontSize: 16, lineHeight: 1.5,
      state, t, onClose: jest.fn(),
    });
    handle.destroy();
    expect(document.body.contains(handle.el)).toBe(false);
  });

  const flush = () => new Promise((r) => setTimeout(r, 0));
  const open = () => {
    const state = createCodeEditState({ editor: makeEditor(), pos: 0, node: makeNode("@startuml"), onClose: jest.fn() });
    return createPlantUmlEditDialog({
      label: "PlantUML", code: "@startuml",
      isDark: false, editorBg: "#fff", fontSize: 16, lineHeight: 1.5,
      state, t, onClose: jest.fn(),
    });
  };

  it("ローカル描画では同意が未回答でも同意パネルを出さずにプレビューする", async () => {
    (getPlantUmlConsent as jest.Mock).mockReturnValueOnce("pending");
    (isPlantUmlExternal as jest.Mock).mockReturnValueOnce(false);
    (resolvePlantUmlImageUrl as jest.Mock).mockResolvedValueOnce("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E");
    const handle = open();
    (isPlantUmlExternal as jest.Mock).mockReturnValue(false);
    await new Promise((r) => setTimeout(r, PLANTUML_LOCAL_DEBOUNCE_MS + 20));
    expect(handle.el.querySelector(".am-pued-consent")).toBeNull();
    expect(handle.el.querySelector<HTMLImageElement>(".am-pued-preview-img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
    handle.destroy();
  });

  it("描画失敗はエラー表示し、refresh の成功で表示を消す", async () => {
    (resolvePlantUmlImageUrl as jest.Mock).mockRejectedValueOnce(new Error("Java を起動できません"));
    const handle = open();
    await flush();
    const err = handle.el.querySelector<HTMLElement>(".am-pued-preview-error");
    expect(err?.hidden).toBe(false);
    expect(err?.textContent).toBe("PlantUML: Java を起動できません");
    handle.refresh();
    await flush();
    expect(err?.hidden).toBe(true);
    handle.destroy();
  });

  it("ローカル描画では連続した refresh を待ってから 1 回だけ描画する", async () => {
    (isPlantUmlExternal as jest.Mock).mockReturnValue(false);
    const handle = open();
    (resolvePlantUmlImageUrl as jest.Mock).mockClear();
    handle.refresh();
    handle.refresh();
    handle.refresh();
    expect(resolvePlantUmlImageUrl).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, PLANTUML_LOCAL_DEBOUNCE_MS + 20));
    expect(resolvePlantUmlImageUrl).toHaveBeenCalledTimes(1);
    handle.destroy();
  });
});
