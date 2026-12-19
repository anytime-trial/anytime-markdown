/** トークンバジェット設定の解決。設定は Agent 拡張（anytimeAgent.budget）から移した。 */

export const BUDGET_SECTION = 'anytimeTrail.budget';
/** 旧キー。利用者が設定済みの値を引き継ぐため、新キーが未設定の項目だけ読む。 */
export const LEGACY_BUDGET_SECTION = 'anytimeAgent.budget';

export interface TokenBudgetSettings {
	dailyLimitTokens: number | null;
	sessionLimitTokens: number | null;
	alertThresholdPct: number;
}

/** vscode.WorkspaceConfiguration のうち、ここで使う部分。 */
export interface InspectableConfig {
	inspect<T>(key: string):
		| { globalValue?: T; workspaceValue?: T; workspaceFolderValue?: T }
		| undefined;
}

/**
 * 利用者が明示した値だけを返す。get() は package.json の既定値も返すため、
 * 「新キーが未設定」を判定できず、旧キーの値が既定値に隠れてしまう。
 * null は「無効化」の明示なので、未設定（undefined）と区別する。
 */
function explicitValue<T>(config: InspectableConfig, key: string): T | undefined {
	const found = config.inspect<T>(key);
	if (found?.workspaceFolderValue !== undefined) return found.workspaceFolderValue;
	if (found?.workspaceValue !== undefined) return found.workspaceValue;
	return found?.globalValue;
}

export function resolveTokenBudgetConfig(
	getConfiguration: (section: string) => InspectableConfig,
): TokenBudgetSettings {
	const current = getConfiguration(BUDGET_SECTION);
	const legacy = getConfiguration(LEGACY_BUDGET_SECTION);
	const resolve = <T>(key: keyof TokenBudgetSettings, fallback: T): T => {
		const value = explicitValue<T>(current, key);
		if (value !== undefined) return value;
		const legacyValue = explicitValue<T>(legacy, key);
		return legacyValue === undefined ? fallback : legacyValue;
	};
	return {
		dailyLimitTokens: resolve<number | null>('dailyLimitTokens', null),
		sessionLimitTokens: resolve<number | null>('sessionLimitTokens', null),
		alertThresholdPct: resolve<number>('alertThresholdPct', 80),
	};
}
