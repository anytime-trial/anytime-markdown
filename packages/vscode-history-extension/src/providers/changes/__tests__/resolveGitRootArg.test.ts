import { ChangesGroupItem, resolveGitRootArg } from '../types';

describe('resolveGitRootArg', () => {
	it('文字列はそのまま gitRoot として返す', () => {
		expect(resolveGitRootArg('/repo')).toBe('/repo');
	});

	it('インラインボタンが渡すツリー要素からは gitRoot を取り出す', () => {
		expect(resolveGitRootArg(new ChangesGroupItem('changes', 1, '/repo'))).toBe('/repo');
	});

	it('引数なし・gitRoot を持たない値は undefined を返す', () => {
		expect(resolveGitRootArg(undefined)).toBeUndefined();
		expect(resolveGitRootArg(null)).toBeUndefined();
		expect(resolveGitRootArg({})).toBeUndefined();
		expect(resolveGitRootArg({ gitRoot: 1 })).toBeUndefined();
		expect(resolveGitRootArg('')).toBeUndefined();
	});
});
