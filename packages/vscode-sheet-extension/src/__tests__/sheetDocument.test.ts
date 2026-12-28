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

	it('数値・真偽値・null のセルは文字列にして開く', () => {
		const result = parseSheetDocument(JSON.stringify({ version: 2, sheets: [{ name: 'A', cells: [['売上', 100, true, null]] }] }));
		expect(result).toMatchObject({ ok: true, workbook: { sheets: [{ cells: [['売上', '100', 'true', '']] }] } });
	});

	it.each(['9007199254740993', '1e999', '0.12345678901234567'])('丸められる数値 %s は、値を変えないよう編集させない', (source) => {
		expect(parseSheetDocument(`{"version":2,"sheets":[{"name":"A","cells":[[${source}]]}]}`))
			.toEqual({ ok: false, reason: 'unsupported-structure' });
	});

	it.each([['0.1', '0.1'], ['-12.5', '-12.5'], ['0', '0']])('正確に読める数値 %s は開く', (source, cell) => {
		expect(parseSheetDocument(`{"cells":[[${source}]]}`)).toMatchObject({ ok: true, workbook: { sheets: [{ cells: [[cell]] }] } });
	});

	it.each([
		{ alignments: [null], range: { rows: -1, cols: 1.5 } },
		{ alignments: [['middle']], range: { rows: 1, cols: 0 } },
	])('不正な配置と範囲 %j は、セルから作り直す', (broken) => {
		const result = parseSheetDocument(JSON.stringify({ version: 2, sheets: [{ name: 'A', cells: [['x', 'y']], ...broken }] }));
		expect(result).toMatchObject({
			ok: true, workbook: { sheets: [{ alignments: [[null, null]], range: { rows: 1, cols: 2 } }] },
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
		['オブジェクトのセル', { cells: [[{ v: 1 }]] }],
		['行でない行', { version: 2, sheets: [{ name: 'A', cells: ['x'] }] }],
		['別物の JSON', { hello: 'world' }],
		['配列', [1]],
	])('%s は空で代用せず unsupported-structure とする', (_name, value) => {
		expect(parseSheetDocument(JSON.stringify(value))).toEqual({ ok: false, reason: 'unsupported-structure' });
	});
});
