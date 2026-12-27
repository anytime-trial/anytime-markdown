export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
export const modKey = isMac ? "⌘" : "Ctrl";

export const KEYBOARD_SHORTCUTS: { categoryKey: string; items: { keys: string; descKey: string }[] }[] = [
  {
    categoryKey: "shortcutBlock",
    items: [
      { keys: `${modKey}+Alt+1~5`, descKey: "shortcutHeading" },
      { keys: `${modKey}+Alt+C`, descKey: "shortcutCodeBlock" },
      { keys: `${modKey}+Alt+S`, descKey: "shortcutToggleSourceMode" },
      { keys: `${modKey}+Alt+M`, descKey: "shortcutToggleCompareMode" },
    ],
  },
  {
    categoryKey: "shortcutEdit",
    items: [
      { keys: `${modKey}+Z`, descKey: "shortcutUndo" },
      { keys: `${modKey}+Shift+Z`, descKey: "shortcutRedo" },
      { keys: `${modKey}+Shift+K`, descKey: "shortcutDeleteLine" },
      { keys: "Shift+Enter", descKey: "shortcutHardBreak" },
      { keys: "Tab", descKey: "shortcutNextCell" },
      { keys: "Shift+Tab", descKey: "shortcutPrevCell" },
    ],
  },
  {
    categoryKey: "shortcutLinkImage",
    items: [
      { keys: `${modKey}+K`, descKey: "shortcutInsertLink" },
    ],
  },
  {
    categoryKey: "shortcutFileOps",
    items: [
      { keys: `${modKey}+Alt+N`, descKey: "shortcutCreateNew" },
      { keys: `${modKey}+Shift+C`, descKey: "shortcutCopy" },
      { keys: `${modKey}+O`, descKey: "shortcutOpenFile" },
      { keys: `${modKey}+S`, descKey: "shortcutSaveFile" },
      { keys: `${modKey}+Shift+S`, descKey: "shortcutSaveAsFile" },
    ],
  },
  {
    categoryKey: "shortcutView",
    items: [
      { keys: `${modKey}+Alt+O`, descKey: "shortcutOutline" },
    ],
  },
  {
    categoryKey: "shortcutSearch",
    items: [
      { keys: `${modKey}+F`, descKey: "shortcutSearch" },
      { keys: `${modKey}+H`, descKey: "shortcutSearchReplace" },
    ],
  },
];
