import { createEmptyWorkbook, parseSheetDocument, serializeWorkbook } from '../sheetDocument';

const SHEET = { cells: [['a', 'b']], alignments: [[null, 'right']], range: { rows: 1, cols: 2 } };

describe('parseSheetDocument', () => {
	it.each(['', ' \n', '{}'])('データの無い本文 %j は空のブックとして開く', (text) => {
		expect(parseSheetDocument(text)).toEqual({ ok: true, workbook: createEmptyWorkbook() });
	});

	it('旧形式（シート 1 枚）は内容を保ってブックへ変換する', () => {
		expect(parseSheetDocument(JSON.stringify(SHEET))).toEqual({
			ok: true, workbook: { sheets: [{ name: 'Sheet1', ...SHEET }], activeSheet: 0 },
		});
	});

	it('書き出した本文を読み戻せる', () => {
		const workbook = { sheets: [{ name: 'A', ...SHEET }, { name: 'B', ...SHEET }], activeSheet: 1 };
		expect(parseSheetDocument(serializeWorkbook(workbook as never))).toEqual({
			ok: true, workbook: { version: 2, ...workbook },
		});
	});

	it('欠けた配置と範囲はセルから補う', () => {
		const result = parseSheetDocument(JSON.stringify({ version: 2, sheets: [{ name: 'A', cells: [['x', 'y']] }] }));
		expect(result).toMatchObject({
			ok: true,
			workbook: { sheets: [{ alignments: [[null, null]], range: { rows: 1, cols: 2 } }], activeSheet: 0 },
		});
	});

	it('範囲外の activeSheet は先頭のシートにする', () => {
		const result = parseSheetDocument(JSON.stringify({ version: 2, sheets: [{ name: 'A', ...SHEET }], activeSheet: 5 }));
		expect(result).toMatchObject({ ok: true, workbook: { activeSheet: 0 } });
	});

	it('競合の印が残った本文は invalid-json とする', () => {
		expect(parseSheetDocument('<<<<<<< HEAD\n{}')).toEqual({ ok: false, reason: 'invalid-json' });
	});

	it.each([
		['未知の版', { version: 3, sheets: [{ name: 'A', ...SHEET }] }],
		['シートが無い', { version: 2, sheets: [] }],
		['セルが無いシート', { version: 2, sheets: [{ name: 'A' }] }],
		['文字列でないセル', { cells: [[1]] }],
		['別物の JSON', { hello: 'world' }],
		['配列', [1]],
	])('%s は空で代用せず unsupported-structure とする', (_name, value) => {
		expect(parseSheetDocument(JSON.stringify(value))).toEqual({ ok: false, reason: 'unsupported-structure' });
	});
});
