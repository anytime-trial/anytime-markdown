import type { SheetData, WorkbookSnapshot } from '@anytime-trial/spreadsheet-core';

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

function isStringGrid(value: unknown): value is string[][] {
	return Array.isArray(value)
		&& value.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === 'string'));
}

/** 欠けた配置と範囲だけを補う。セルが読めないシートは null（空で代用すると編集時に内容が消える）。 */
function readSheet(raw: unknown, fallbackName: string): SheetData | null {
	if (!isRecord(raw) || !isStringGrid(raw.cells)) return null;
	const { cells } = raw;
	const alignments = Array.isArray(raw.alignments)
		? raw.alignments as SheetData['alignments']
		: cells.map((row) => row.map(() => null));
	const range = isRecord(raw.range) && typeof raw.range.rows === 'number' && typeof raw.range.cols === 'number'
		? { rows: raw.range.rows, cols: raw.range.cols }
		: { rows: Math.max(1, cells.length), cols: Math.max(1, ...cells.map((row) => row.length)) };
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
