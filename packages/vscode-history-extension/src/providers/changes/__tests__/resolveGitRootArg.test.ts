import { ChangesGroupItem, GitStatus, renamedFrom, resolveGitRootArg, unstagePaths } from '../types';
import type { ParsedChange } from '../types';

describe('renamedFrom / unstagePaths', () => {
	const base = { filePath: 'new.md', absPath: '/repo/new.md', origPath: 'old.md' };

	it('ステージ済みリネームは、元のパスも解除の対象にする', () => {
		const change: ParsedChange = { ...base, status: GitStatus.INDEX_RENAMED, group: 'staged' };
		expect(renamedFrom(change)).toBe('old.md');
		expect(unstagePaths({ filePath: change.filePath, renamedFrom: renamedFrom(change) })).toEqual(['new.md', 'old.md']);
	});

	it('コピーの元のパスは解除の対象にしない（コピー元のステージ済み変更を残す）', () => {
		// parseStatusCode は C を INDEX_MODIFIED として返す
		const change: ParsedChange = { ...base, status: GitStatus.INDEX_MODIFIED, group: 'staged' };
		expect(renamedFrom(change)).toBeUndefined();
		expect(unstagePaths({ filePath: change.filePath, renamedFrom: renamedFrom(change) })).toEqual(['new.md']);
	});

	it('未ステージ側の変更は、元のパスを持っていても対象にしない', () => {
		const change: ParsedChange = { ...base, status: GitStatus.MODIFIED, group: 'changes' };
		expect(renamedFrom(change)).toBeUndefined();
	});
});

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
