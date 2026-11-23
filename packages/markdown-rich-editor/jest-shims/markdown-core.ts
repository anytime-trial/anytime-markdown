// jest 専用の軽量 barrel shim。
//
// markdown-rich-editor のソースは @anytime-markdown/markdown-editor (= core の index.ts) から
// 共有部品を import する。だが core の index.ts は MarkdownEditorPage / templates(.md) など
// 重量ツリーを eager にロードするため、rich の単体テストで barrel をそのまま読み込むと
// .md トランスフォーマ未設定や巨大依存で破綻する (core 自身のテストも full barrel は読まない)。
//
// そこで rich jest では moduleNameMapper で barrel をこの shim に差し替え、rich が実際に使う
// 葉モジュールだけを core サブパスから再 export する。tsconfig / next build は本物の barrel を使う。
// (plan: 20260530-markdown-rich-split-design, B-3+B-4)

export {
  findCodeBlockByIndex,
  findCounterpartCode,
  getCodeBlockIndex,
  getMergeEditors,
} from "../../markdown-editor/src/contexts/MergeEditorsContext";

export { DEFAULT_SETTINGS } from "../../markdown-editor/src/editorSettings";
export type { EditorSettings } from "../../markdown-editor/src/editorSettings";

export {
  CAPTURE_BG,
  DEFAULT_DARK_BG,
  DEFAULT_DARK_CODE_BG,
  DEFAULT_LIGHT_BG,
  DEFAULT_LIGHT_CODE_BG,
  getActionHover,
  getDivider,
  getEditorBg,
  getErrorMain,
  getPrimaryMain,
  getSuccessMain,
  getTextDisabled,
  getTextPrimary,
  getTextSecondary,
  HLJS_DARK,
  HLJS_LIGHT,
} from "../../markdown-editor/src/constants/colors";

export {
  CHIP_FONT_SIZE,
  FS_CHIP_HEIGHT,
  FS_CODE_INITIAL_WIDTH,
  FS_CODE_MIN_WIDTH,
  FS_PANEL_HEADER_FONT_SIZE,
  FS_TAB_FONT_SIZE,
  FS_TOOLBAR_HEIGHT,
  FS_ZOOM_LABEL_WIDTH,
  MENU_ITEM_FONT_SIZE,
  PREVIEW_MAX_HEIGHT,
  SMALL_CAPTION_FONT_SIZE,
} from "../../markdown-editor/src/constants/dimensions";

export {
  MATH_SAMPLES,
  MERMAID_SAMPLES,
  PLANTUML_SAMPLES,
  ANYTIME_GRAPH_SAMPLES,
  ANYTIME_CHART_SAMPLES,
  SCREENMOCK_SAMPLES,
} from "../../markdown-editor/src/constants/samples";

export { FETCH_TIMEOUT } from "../../markdown-editor/src/constants/timing";

export { getHljsCssVars, getHljsStyles, getHljsTokenCss } from "../../markdown-editor/src/styles/codeStyles";

// 注: `appLowlight` は意図的に再 export しない。唯一の利用者 RichMarkdownEditorPage は
// どのテストからもロードされず、ここで export すると ESM の lowlight が全テストに
// eager ロードされて transform エラーになる。実 barrel (core index.ts) には存在する。

export { saveBlob } from "../../markdown-editor/src/utils/clipboardHelpers";
export { buildColorRuns } from "../../markdown-editor/src/utils/colorRuns";
export { applyMerge, computeDiff } from "../../markdown-editor/src/utils/diffEngine";
export type { DiffLine } from "../../markdown-editor/src/utils/diffEngine";
export {
  buildPlantUmlUrl,
  PLANTUML_CONSENT_KEY,
  PLANTUML_DARK_SKINPARAMS,
  PLANTUML_LIGHT_SKINPARAMS,
} from "../../markdown-editor/src/utils/plantumlHelpers";
export {
  getPlantUmlRenderer,
  setPlantUmlRenderer,
  subscribePlantUmlRenderer,
} from "../../markdown-editor/src/utils/plantUmlRendererProvider";
export type { PlantUmlRenderer } from "../../markdown-editor/src/utils/plantUmlRendererProvider";
export {
  EMBED_DATA_ATTR,
  installEmbedFenceRenderer,
} from "../../markdown-editor/src/utils/embedFenceRenderer";
export type { MarkdownItLike } from "../../markdown-editor/src/utils/embedFenceRenderer";
export {
  buildEmbedInfoString,
  DEFAULT_EMBED_BASELINE,
  parseEmbedInfoString,
} from "../../markdown-editor/src/utils/embedInfoString";
export type {
  EmbedBaseline,
  EmbedVariant,
} from "../../markdown-editor/src/utils/embedInfoString";


// Phase3b（脱 @mui）: InlineAlert / DiagramBlock 等が使う追加 color helper。
export {
  getErrorBg,
  getInfoBg,
  getInfoMain,
  getSuccessBg,
  getWarningBg,
  getWarningMain,
} from "../../markdown-editor/src/constants/colors";

// Phase3b（脱 @mui）: useTheme 置換用テーマ context。
