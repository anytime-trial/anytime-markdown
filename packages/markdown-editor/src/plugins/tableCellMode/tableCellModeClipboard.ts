import type { EditorView } from "@anytime-markdown/markdown-pm/view";
import { TableMap } from "@anytime-markdown/markdown-pm/tables";

import { safeResolve } from "../../utils/safeResolve";
import { normalizeLineEndings } from "../../utils/sanitizeMarkdown";
import { tableCellModePluginKey } from "./tableCellModePlugin";

// ----------------------------------------------------------------
// Pure utility functions
// ----------------------------------------------------------------

/** 2D 配列を TSV 文字列に変換する */
export function cellContentToTsv(data: readonly (readonly string[])[]): string {
  return data.map((row) => row.join("\t")).join("\n");
}

/** TSV 文字列を 2D 配列に変換する */
export function tsvToCellContent(tsv: string): string[][] {
  // 末尾の改行を除去してから分割
  const text = normalizeLineEndings(tsv);
  const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
  return trimmed.split("\n").map((line) => line.split("\t"));
}

/**
 * クリップボードのプレーンテキストが TSV 形式かを検出する。
 * タブ文字を含む場合は TSV として 2D 配列を返し、そうでなければ null を返す。
 */
export function parseClipboardTable(
  plainText: string,
  _htmlText: string,
): string[][] | null {
  if (!plainText?.includes("\t")) {
    return null;
  }
  return tsvToCellContent(plainText);
}

// ----------------------------------------------------------------
// Cell content helpers
// ----------------------------------------------------------------

/** セルのテキスト内容を取得する */
function getCellText(view: EditorView, cellPos: number): string {
  return view.state.doc.nodeAt(cellPos)?.textContent ?? "";
}

/** セル内容を指定テキストで置換する（空文字列の場合は空の paragraph） */
function replaceCellContent(
  view: EditorView,
  cellPos: number,
  text: string,
  dispatch: boolean = true,
): import("@anytime-markdown/markdown-pm/state").Transaction | null {
  const { doc, schema, tr } = view.state;
  const cell = doc.nodeAt(cellPos);
  if (!cell) return null;

  const from = cellPos + 1;
  const to = cellPos + cell.nodeSize - 1;
  if (from >= to) return null;

  const content = text
    ? schema.nodes.paragraph.create(null, schema.text(text))
    : schema.nodes.paragraph.create();
  tr.replaceWith(from, to, content);

  if (dispatch) {
    view.dispatch(tr);
  }
  return tr;
}

// ----------------------------------------------------------------
// Table position helpers
// ----------------------------------------------------------------

/** テーブルノードとその開始位置を取得する */
function findTable(
  view: EditorView,
  cellPos: number,
): { tableNode: import("@anytime-markdown/markdown-pm/model").Node; tableStart: number } | null {
  const { doc } = view.state;
  const $pos = safeResolve(doc, cellPos, "findTable");
  if ($pos) {
    for (let depth = $pos.depth; depth >= 0; depth--) {
      if ($pos.node(depth).type.name === "table") {
        return {
          tableNode: $pos.node(depth),
          tableStart: $pos.before(depth) + 1,
        };
      }
    }
  }
  return null;
}

/** 指定セルからの相対位置にあるセルの絶対位置を返す */
function getCellPosAt(
  view: EditorView,
  cellPos: number,
  rowOffset: number,
  colOffset: number,
): number | null {
  const table = findTable(view, cellPos);
  if (!table) return null;

  const { tableNode, tableStart } = table;
  const map = TableMap.get(tableNode);
  const cellOffset = cellPos - tableStart;
  const cellIndex = map.map.indexOf(cellOffset);
  if (cellIndex === -1) return null;

  const col = cellIndex % map.width;
  const row = Math.floor(cellIndex / map.width);

  const targetRow = row + rowOffset;
  const targetCol = col + colOffset;

  if (targetRow < 0 || targetRow >= map.height) return null;
  if (targetCol < 0 || targetCol >= map.width) return null;

  return tableStart + map.map[targetRow * map.width + targetCol];
}

// ----------------------------------------------------------------
// Multi-cell paste
// ----------------------------------------------------------------

/** 1セル分の貼り付けを行い、更新された Transaction を返す */
function pasteSingleCell(
  tr: import("@anytime-markdown/markdown-pm/state").Transaction,
  view: EditorView,
  startCellPos: number,
  rowIdx: number,
  colIdx: number,
  text: string,
  schema: import("@anytime-markdown/markdown-pm/model").Schema,
): import("@anytime-markdown/markdown-pm/state").Transaction {
  const targetPos = getCellPosAt(view, startCellPos, rowIdx, colIdx);
  if (targetPos == null) return tr;

  // マッピングで位置を更新（前の置換で位置がずれるため）
  const mappedPos = tr.mapping.map(targetPos);
  const cell = tr.doc.nodeAt(mappedPos);
  if (!cell) return tr;

  const from = mappedPos + 1;
  const to = mappedPos + cell.nodeSize - 1;
  if (from >= to) return tr;

  const content = text
    ? schema.nodes.paragraph.create(null, schema.text(text))
    : schema.nodes.paragraph.create();
  return tr.replaceWith(from, to, content);
}

/** TSV データを起点セルから貼り付ける */
function pasteTableData(
  view: EditorView,
  startCellPos: number,
  data: readonly (readonly string[])[],
): void {
  const { state } = view;
  const { schema } = state;
  let { tr } = state;

  for (let rowIdx = 0; rowIdx < data.length; rowIdx++) {
    const row = data[rowIdx];
    for (let colIdx = 0; colIdx < row.length; colIdx++) {
      tr = pasteSingleCell(tr, view, startCellPos, rowIdx, colIdx, row[colIdx], schema);
    }
  }

  if (tr.docChanged) {
    view.dispatch(tr);
  }
}

// ----------------------------------------------------------------
// DOM event handlers
// ----------------------------------------------------------------

/**
 * navigation モードでのコピー処理。
 * 選択セルのテキストをクリップボードにコピーする。
 */
export function handleCopy(
  view: EditorView,
  event: ClipboardEvent,
): boolean {
  const pluginState = tableCellModePluginKey.getState(view.state);
  if (!pluginState) return false;
  if (pluginState.mode !== "navigation" || pluginState.selectedCellPos == null) {
    return false;
  }

  const cellText = getCellText(view, pluginState.selectedCellPos);
  event.preventDefault();
  event.clipboardData?.setData("text/plain", cellText);
  return true;
}

/**
 * navigation モードでのカット処理。
 * 選択セルのテキストをクリップボードにコピーし、セル内容をクリアする。
 */
export function handleCut(
  view: EditorView,
  event: ClipboardEvent,
): boolean {
  const pluginState = tableCellModePluginKey.getState(view.state);
  if (!pluginState) return false;
  if (pluginState.mode !== "navigation" || pluginState.selectedCellPos == null) {
    return false;
  }

  const cellPos = pluginState.selectedCellPos;
  const cellText = getCellText(view, cellPos);
  event.preventDefault();
  event.clipboardData?.setData("text/plain", cellText);

  // セル内容をクリアする
  replaceCellContent(view, cellPos, "");
  return true;
}

/**
 * navigation モードでのペースト処理。
 * TSV 形式の場合はマルチセル貼り付け、それ以外は選択セルの内容を置換する。
 */
export function handlePaste(
  view: EditorView,
  event: ClipboardEvent,
): boolean {
  const pluginState = tableCellModePluginKey.getState(view.state);
  if (!pluginState) return false;
  if (pluginState.mode !== "navigation" || pluginState.selectedCellPos == null) {
    return false;
  }

  event.preventDefault();
  const plainText = event.clipboardData?.getData("text/plain") ?? "";
  const htmlText = event.clipboardData?.getData("text/html") ?? "";

  const tableData = parseClipboardTable(plainText, htmlText);

  if (tableData) {
    // TSV データのマルチセル貼り付け
    pasteTableData(view, pluginState.selectedCellPos, tableData);
  } else {
    // プレーンテキストで選択セルの内容を置換
    replaceCellContent(view, pluginState.selectedCellPos, plainText);
  }

  return true;
}
