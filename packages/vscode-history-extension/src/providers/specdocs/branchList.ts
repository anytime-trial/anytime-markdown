export type BranchChoice =
	| { kind: 'current'; label: string }
	| { kind: 'local'; label: string; checkoutArgs: string[] }
	| { kind: 'otherWorktree'; label: string; worktreePath: string }
	| { kind: 'remote'; label: string; checkoutArgs: string[] };

const LOCAL_PREFIX = 'refs/heads/';
const REMOTE_PREFIX = 'refs/remotes/';

export function parseBranchRefs(forEachRefStdout: string, remotes: readonly string[]): BranchChoice[] {
	const refs = Array.from(
		forEachRefStdout.matchAll(/^([^\0\n]+)\0([^\0\n]*)\0([^\0]*)\0([^\0\r\n]*)\r?$/gm),
		([, ref, head, worktreePath, symref]) => ({ ref, head, worktreePath, symref }),
	).filter(({ symref }) => !symref);
	const localNames = new Set(refs
		.filter(({ ref }) => ref.startsWith(LOCAL_PREFIX))
		.map(({ ref }) => ref.slice(LOCAL_PREFIX.length)));
	const longestFirst = [...remotes].sort((a, b) => b.length - a.length);
	const choices: BranchChoice[] = [];

	for (const { ref, head, worktreePath } of refs) {
		if (ref.startsWith(LOCAL_PREFIX)) {
			const label = ref.slice(LOCAL_PREFIX.length);
			if (head === '*') {
				choices.push({ kind: 'current', label });
			} else if (worktreePath) {
				choices.push({ kind: 'otherWorktree', label, worktreePath });
			} else {
				choices.push({ kind: 'local', label, checkoutArgs: ['switch', '--no-guess', '--', label] });
			}
		} else if (ref.startsWith(REMOTE_PREFIX)) {
			const label = ref.slice(REMOTE_PREFIX.length);
			const remote = longestFirst.find(name => label.startsWith(`${name}/`));
			if (!remote) continue;
			const name = label.slice(remote.length + 1);
			if (localNames.has(name)) continue;
			choices.push({
				kind: 'remote', label,
				checkoutArgs: ['switch', '--track', '-c', name, '--', ref],
			});
		}
	}
	return choices;
}
