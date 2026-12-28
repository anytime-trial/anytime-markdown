import type { CellAlign, SheetData, WorkbookSnapshot } from '@anytime-trial/spreadsheet-core';

/** `.sheet` ファイルの本文を読んだ結果。読めないときは理由だけを持つ。 */
export type SheetParseResult =
	| { readonly ok: true; readonly workbook: WorkbookSnapshot }
	| { readonly ok: false; readonly reason: 'invalid-json' | 'unsupported-structure' };

const FILE_VERSION = 2;
const DEFAULT_SHEET_NAME = 'Sheet1';

export function createEmptyWorkbook(): WorkbookSnapshot {
	return {
		sheets: [{ name: DEFAULT_SHEET_NAME, cells: [['']], alignments: [[null]], range: { rows: 1, cols: 1 } }],
		activeSheet: 0,
	};
}

export function serializeWorkbook(workbook: WorkbookSnapshot): string {
	return JSON.stringify({ version: FILE_VERSION, ...workbook }, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** JSON の数値を丸めずに読めたと言える範囲か。倍精度で確実に保てるのは 15 桁まで。 */
function isExact(value: number): boolean {
	if (Number.isInteger(value)) return Number.isSafeInteger(value);
	return Number.isFinite(value) && String(value).replace(/e.*$/, '').replace(/\D/g, '').replace(/^0+/, '').length <= 15;
}

/** 外部のツールが書いた数値・真偽値・null は、表で編集できる文字列にする。それ以外は null を返す。 */
function readCell(value: unknown): string | null {
	if (typeof value === 'string') return value;
	if (typeof value === 'number') return isExact(value) ? String(value) : null;
	if (typeof value === 'boolean') return String(value);
	return value === null ? '' : null;
}

function readCells(raw: unknown): string[][] | null {
	if (!Array.isArray(raw)) return null;
	const rows: string[][] = [];
	for (const rawRow of raw) {
		if (!Array.isArray(rawRow)) return null;
		const row = rawRow.map(readCell);
		if (!row.every((cell) => cell !== null)) return null;
		rows.push(row);
	}
	return rows;
}

function readAlign(value: unknown): CellAlign {
	return value === 'left' || value === 'center' || value === 'right' ? value : null;
}

function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * 1 シート分を読む。欠けた・不正な配置と範囲はセルから作り直す。
 * セルが読めないシートは null を返す（空で代用すると編集時に内容が消える）。
 */
function readSheet(raw: unknown, fallbackName: string): SheetData | null {
	if (!isRecord(raw)) return null;
	const cells = readCells(raw.cells);
	if (!cells) return null;
	const rawAlignments: unknown[] = Array.isArray(raw.alignments) ? raw.alignments : [];
	const alignments = cells.map((row, r) => {
		const rawRow = rawAlignments[r];
		return row.map((_, c) => (Array.isArray(rawRow) ? readAlign(rawRow[c]) : null));
	});
	const range = isRecord(raw.range) && isCount(raw.range.rows) && isCount(raw.range.cols)
		? { rows: raw.range.rows, cols: raw.range.cols }
		: { rows: Math.max(1, cells.length), cols: cells.reduce((max, row) => Math.max(max, row.length), 1) };
	return { ...raw, name: typeof raw.name === 'string' ? raw.name : fallbackName, cells, alignments, range };
}

/**
 * `.sheet` の本文を読む。
 *
 * 読めない本文を空のブックで代用しない。編集は文書全体を置き換えるので、代用すると
 * 1 セルの編集で元の内容がすべて失われる。
 */
export function parseSheetDocument(text: string): SheetParseResult {
	if (text.trim() === '') return { ok: true, workbook: createEmptyWorkbook() };

	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		// 構文エラーは戻り値で伝え、呼び出し側が画面に理由を出す
		return { ok: false, reason: 'invalid-json' };
	}
	if (!isRecord(parsed)) return { ok: false, reason: 'unsupported-structure' };
	if (Object.keys(parsed).length === 0) return { ok: true, workbook: createEmptyWorkbook() };

	if (parsed.version === undefined && parsed.sheets === undefined) {
		// 旧形式: シート 1 枚分の { cells, alignments, range } をそのまま置いたもの
		const sheet = readSheet(parsed, DEFAULT_SHEET_NAME);
		return sheet
			? { ok: true, workbook: { sheets: [sheet], activeSheet: 0 } }
			: { ok: false, reason: 'unsupported-structure' };
	}

	if (parsed.version !== FILE_VERSION || !Array.isArray(parsed.sheets) || parsed.sheets.length === 0) {
		return { ok: false, reason: 'unsupported-structure' };
	}
	const sheets: SheetData[] = [];
	for (const [index, raw] of parsed.sheets.entries()) {
		const sheet = readSheet(raw, `Sheet${index + 1}`);
		if (!sheet) return { ok: false, reason: 'unsupported-structure' };
		sheets.push(sheet);
	}
	const active = parsed.activeSheet;
	const activeSheet = typeof active === 'number' && Number.isInteger(active) && active >= 0 && active < sheets.length
		? active
		: 0;
	return { ok: true, workbook: { ...parsed, sheets, activeSheet } };
}
