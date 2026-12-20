import * as fs from 'node:fs';
import * as path from 'node:path';

import {
	BUDGET_SECTION,
	type InspectableConfig,
	LEGACY_BUDGET_SECTION,
	resolveTokenBudgetConfig,
} from '../tokenBudgetConfig';

type Scope = 'globalValue' | 'workspaceValue' | 'workspaceFolderValue';
type Values = Record<string, Partial<Record<Scope, unknown>>>;

/** 実際の VS Code と同じく、未設定でも inspect は defaultValue だけを持つ結果を返す。 */
function configOf(sections: Record<string, Values>): (section: string) => InspectableConfig {
	return (section) => ({
		inspect: <T>(key: string) =>
			({ defaultValue: 'default', ...sections[section]?.[key] }) as { globalValue?: T },
	});
}

describe('resolveTokenBudgetConfig', () => {
	it('未設定なら既定値を返す', () => {
		expect(resolveTokenBudgetConfig(configOf({}))).toEqual({
			dailyLimitTokens: null,
			sessionLimitTokens: null,
			alertThresholdPct: 80,
		});
	});

	it('旧キーだけが設定されていれば引き継ぐ', () => {
		const legacy = { dailyLimitTokens: { globalValue: 1000 }, alertThresholdPct: { workspaceValue: 50 } };
		expect(resolveTokenBudgetConfig(configOf({ [LEGACY_BUDGET_SECTION]: legacy }))).toEqual({
			dailyLimitTokens: 1000,
			sessionLimitTokens: null,
			alertThresholdPct: 50,
		});
	});

	it('項目ごとに新キーを優先する', () => {
		const result = resolveTokenBudgetConfig(
			configOf({
				[BUDGET_SECTION]: { dailyLimitTokens: { globalValue: 2000 } },
				[LEGACY_BUDGET_SECTION]: {
					dailyLimitTokens: { workspaceValue: 1000 },
					sessionLimitTokens: { globalValue: 300 },
				},
			}),
		);
		expect(result.dailyLimitTokens).toBe(2000);
		expect(result.sessionLimitTokens).toBe(300);
	});

	it('新キーの null は無効化の明示として扱い、旧キーへ戻らない', () => {
		const result = resolveTokenBudgetConfig(
			configOf({
				[BUDGET_SECTION]: { dailyLimitTokens: { globalValue: null } },
				[LEGACY_BUDGET_SECTION]: { dailyLimitTokens: { globalValue: 1000 } },
			}),
		);
		expect(result.dailyLimitTokens).toBeNull();
	});

	it('フォルダー、ワークスペース、ユーザーの順に優先する', () => {
		const get = (scopes: Partial<Record<Scope, unknown>>) =>
			resolveTokenBudgetConfig(configOf({ [BUDGET_SECTION]: { dailyLimitTokens: scopes } })).dailyLimitTokens;
		expect(get({ globalValue: 1, workspaceValue: 2, workspaceFolderValue: 3 })).toBe(3);
		expect(get({ globalValue: 1, workspaceValue: 2 })).toBe(2);
	});

	it('package.json の定義と既定値が一致し、説明文が両言語にある', () => {
		const root = path.resolve(__dirname, '../../..');
		const json = (name: string) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
		const properties = json('package.json').contributes.configuration.properties;
		for (const [key, fallback] of Object.entries(resolveTokenBudgetConfig(configOf({})))) {
			const property = properties[`${BUDGET_SECTION}.${key}`];
			expect(property.default).toBe(fallback);
			const nlsKey = property.markdownDescription.replaceAll('%', '');
			expect(json('package.nls.json')[nlsKey]).toBeTruthy();
			expect(json('package.nls.ja.json')[nlsKey]).toBeTruthy();
		}
	});
});
