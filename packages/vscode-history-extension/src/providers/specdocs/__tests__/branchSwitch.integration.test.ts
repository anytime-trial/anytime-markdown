import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { switchBranch } from '../SpecDocsGitOps';
import { parseBranchRefs } from '../branchList';

let dir: string;
let repo: string;
let otherWorktree: string;

function git(...args: string[]): string {
	return execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

beforeAll(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-branches-'));
	repo = path.join(dir, 'repo');
	otherWorktree = path.join(dir, 'other worktree');
	fs.mkdirSync(repo);
	git('init', '-b', 'main');
	git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'Initial');
	git('branch', 'fix/HEAD-detach');
	git('worktree', 'add', '-b', 'occupied', otherWorktree);
	git('remote', 'add', 'origin', '.');
	git('remote', 'add', 'upstream', '.');
	git('update-ref', 'refs/remotes/origin/main', 'HEAD');
	git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
	git('update-ref', 'refs/remotes/upstream/x', 'HEAD');
});

afterAll(() => {
	if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

it('lists real branch refs and does not check out a branch held by another worktree', async () => {
	const host = { roots: [repo], addRoot: jest.fn(), fireTreeDataChange: jest.fn() };
	const showQuickPick = vscode.window.showQuickPick as jest.Mock;
	showQuickPick.mockImplementationOnce(async (items: vscode.QuickPickItem[]) =>
		items.find(item => item.label === 'occupied'));

	await switchBranch(host);

	const [items] = showQuickPick.mock.calls.at(-1)!;
	expect(items.map(({ label, description }: vscode.QuickPickItem) => [label, description ?? ''])).toEqual([
		['fix/HEAD-detach', ''],
		['main', '(current)'],
		['occupied', otherWorktree],
		['upstream/x', ''],
	]);
	expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining(otherWorktree));
	expect(host.fireTreeDataChange).not.toHaveBeenCalled();
	expect(git('branch', '--show-current')).toBe('main');
});

it('checks out a local branch with a same-named path and creates a tracking branch for upstream/x', () => {
	fs.mkdirSync(path.join(repo, 'fix'));
	fs.writeFileSync(path.join(repo, 'fix', 'HEAD-detach'), 'Keep this file');
	const refs = git('for-each-ref', '--format=%(refname)%00%(HEAD)%00%(worktreepath)%00%(symref)', 'refs/heads', 'refs/remotes');
	const choices = parseBranchRefs(refs, git('remote').split('\n'));
	const local = choices.find(choice => choice.kind === 'local' && choice.label === 'fix/HEAD-detach');
	const remote = choices.find(choice => choice.kind === 'remote' && choice.label === 'upstream/x');
	if (local?.kind !== 'local' || remote?.kind !== 'remote') throw new Error('Missing checkout choices');

	git(...local.checkoutArgs);
	expect(git('branch', '--show-current')).toBe('fix/HEAD-detach');
	expect(fs.readFileSync(path.join(repo, 'fix', 'HEAD-detach'), 'utf8')).toBe('Keep this file');

	git(...remote.checkoutArgs);
	expect(git('branch', '--show-current')).toBe('x');
	expect(git('rev-parse', '--abbrev-ref', '@{upstream}')).toBe('upstream/x');
});

it('switches to the remote-only branch picked in the list and refreshes the tree', async () => {
	git('switch', 'main');
	git('update-ref', 'refs/remotes/upstream/y', 'HEAD');
	const host = { roots: [repo], addRoot: jest.fn(), fireTreeDataChange: jest.fn() };
	(vscode.window.showQuickPick as jest.Mock).mockImplementationOnce(async (items: vscode.QuickPickItem[]) =>
		items.find(item => item.label === 'upstream/y'));

	await switchBranch(host);

	expect(git('branch', '--show-current')).toBe('y');
	expect(git('rev-parse', '--abbrev-ref', '@{upstream}')).toBe('upstream/y');
	expect(host.fireTreeDataChange).toHaveBeenCalledTimes(1);
});
