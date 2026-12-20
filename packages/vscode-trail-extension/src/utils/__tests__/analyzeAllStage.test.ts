import { STAGE_NOTICE_KEY, notifyStageIgnored, resolveEffectiveStage } from '../analyzeAllStage';

describe('resolveEffectiveStage', () => {
	it.each(['disabled', 'sources', 'primary', 'memory', 'primary+memory', 'all'] as const)(
		'設定がオフなら lep.json の stage=%s に関係なく止める',
		(stage) => {
			expect(resolveEffectiveStage(false, stage)).toBe('disabled');
		},
	);

	it.each(['sources', 'primary', 'memory', 'primary+memory', 'all'] as const)(
		'設定がオンなら lep.json の stage=%s を実行範囲として使う',
		(stage) => {
			expect(resolveEffectiveStage(true, stage)).toBe(stage);
		},
	);

	it('オフのまま生成された lep.json（stage=disabled）でも、オンにすれば既定の範囲で動く', () => {
		expect(resolveEffectiveStage(true, 'disabled')).toBe('primary+memory');
	});
});

describe('notifyStageIgnored', () => {
	function setup(answer?: 'Enable', alreadyShown = false) {
		const store = new Map<string, unknown>(alreadyShown ? [[STAGE_NOTICE_KEY, true]] : []);
		const deps = {
			state: {
				get: (key: string) => store.get(key),
				update: jest.fn(async (key: string, value: unknown) => void store.set(key, value)),
			},
			warn: jest.fn(),
			ask: jest.fn(async () => answer),
			enable: jest.fn(async () => undefined),
		};
		return deps;
	}

	it('lep.json の stage が無視されるときは、ログに残して 1 回だけ通知する', async () => {
		const deps = setup();
		await notifyStageIgnored(false, 'all', deps);
		await notifyStageIgnored(false, 'all', deps);
		expect(deps.ask).toHaveBeenCalledTimes(1);
		expect(deps.warn).toHaveBeenCalledTimes(2);
		expect(deps.enable).not.toHaveBeenCalled();
	});

	it('Enable を選ぶと設定をオンにする', async () => {
		const deps = setup('Enable');
		await notifyStageIgnored(false, 'primary', deps);
		expect(deps.enable).toHaveBeenCalledTimes(1);
	});

	it.each([
		[true, 'all'],
		[true, 'disabled'],
		[false, 'disabled'],
	] as const)('設定と stage が食い違わないとき（enabled=%s, stage=%s）は何もしない', async (enabled, stage) => {
		const deps = setup();
		await notifyStageIgnored(enabled, stage, deps);
		expect(deps.ask).not.toHaveBeenCalled();
		expect(deps.warn).not.toHaveBeenCalled();
	});
});
