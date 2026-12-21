/**
 * AnalyzeAll の実行可否（VS Code 設定）と実行範囲（lep.json の stage）の合成。
 *
 * 設定を lep.json の生成時だけ stage へ変換する方式は採らない。生成後に設定を変えても効かず、
 * オフにしても取込が続き、オフのまま生成された lep.json ではオンにしても動かなかった。
 *
 * 「明示的なオフ」だけを優先する方式も採らない。設定画面で既定値のオフへ戻すとキーが消え、
 * 未設定と区別できないため。
 */
import type { LepStage } from '@anytime-markdown/trail-caravan-book';

/** 設定がオンで、lep.json が範囲を指定していないときの実行範囲。 */
const DEFAULT_ENABLED_STAGE: LepStage = 'primary+memory';

export const STAGE_NOTICE_KEY = 'anytimeTrail.analyzeAll.stageIgnoredNoticeShown';

export function resolveEffectiveStage(enabled: boolean, configuredStage: LepStage): LepStage {
	if (!enabled) return 'disabled';
	return configuredStage === 'disabled' ? DEFAULT_ENABLED_STAGE : configuredStage;
}

export interface StageNoticeDeps {
	readonly state: {
		get(key: string): unknown;
		update(key: string, value: unknown): PromiseLike<void>;
	};
	readonly warn: (message: string) => void;
	readonly ask: (message: string) => PromiseLike<'Enable' | undefined>;
	readonly enable: () => PromiseLike<void>;
}

/**
 * 設定がオフのために lep.json の stage が無視されることを知らせる。
 * 以前は lep.json だけで動いていたため、黙って止めると取込の停止に気づけない。
 * 意図してオフにした人の妨げにならないよう、通知はワークスペースごとに 1 回にする。
 */
export async function notifyStageIgnored(
	enabled: boolean,
	configuredStage: LepStage,
	deps: StageNoticeDeps,
): Promise<void> {
	if (enabled || configuredStage === 'disabled') return;
	const message =
		`AnalyzeAll is off (anytimeTrail.analyzeAll.enabled), so stage="${configuredStage}" in lep.json is ignored ` +
		'and this window does not run imports or analysis.';
	deps.warn(`[LepConfig] ${message}`);
	if (deps.state.get(STAGE_NOTICE_KEY)) return;
	await deps.state.update(STAGE_NOTICE_KEY, true);
	if ((await deps.ask(message)) === 'Enable') await deps.enable();
}

/** 設定をオフに変えた本人には知らせる必要が無いため、通知済みとして扱う。 */
export async function suppressStageNotice(state: StageNoticeDeps['state']): Promise<void> {
	await state.update(STAGE_NOTICE_KEY, true);
}
