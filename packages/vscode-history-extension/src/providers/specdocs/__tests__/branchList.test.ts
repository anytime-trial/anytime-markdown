import { parseBranchRefs } from '../branchList';

function ref(name: string, head = ' ', worktree = '', symref = ''): string {
	return [name, head, worktree, symref].join('\0');
}

it('classifies current, local and occupied refs and filters only symbolic refs and matching remotes', () => {
	const result = parseBranchRefs([
		ref('refs/heads/main', '*', '/repo'),
		ref('refs/heads/fix/HEAD-detach'),
		ref('refs/heads/in-use', ' ', '/worktrees/with spaces'),
		ref('refs/remotes/origin/HEAD', ' ', '', 'refs/remotes/origin/main'),
		ref('refs/remotes/origin/main'),
		ref('refs/remotes/upstream/in-use'),
		ref('refs/remotes/upstream/feature/HEAD-update'),
		ref('refs/remotes/unconfigured/old'),
	].join('\n'), ['origin', 'upstream']);

	expect(result.map(({ kind, label }) => [kind, label])).toEqual([
		['current', 'main'],
		['local', 'fix/HEAD-detach'],
		['otherWorktree', 'in-use'],
		['remote', 'upstream/feature/HEAD-update'],
	]);
	expect(result[2]).toHaveProperty('worktreePath', '/worktrees/with spaces');
});

it('matches the longest configured remote name before comparing the short branch name', () => {
	const result = parseBranchRefs([
		ref('refs/heads/team/feature'),
		ref('refs/remotes/upstream/team/feature'),
	].join('\n'), ['upstream', 'upstream/team']);

	expect(result[1]).toMatchObject({
		kind: 'remote',
		label: 'upstream/team/feature',
		checkoutArgs: expect.arrayContaining(['-c', 'feature', 'refs/remotes/upstream/team/feature']),
	});
});

it('returns an empty list for empty output', () => {
	expect(parseBranchRefs('', [])).toEqual([]);
});
