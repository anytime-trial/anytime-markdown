import * as vscode from 'vscode';

jest.mock('../../../utils/gitExec', () => {
	const actual = jest.requireActual('../../../utils/gitExec');
	return { ...actual, gitExec: jest.fn() };
});

import { gitExec, GitExecError } from '../../../utils/gitExec';
import { buildCloneArgs, cloneRepository, deriveRepoName, redactUrlCredentials } from '../SpecDocsGitOps';
import type { SpecDocsGitOpsHost } from '../SpecDocsGitOps';

const mockGitExec = gitExec as jest.MockedFunction<typeof gitExec>;

describe('buildCloneArgs', () => {
	it('URL と保存先を -- の後ろに置き、オプションとして解釈させない', () => {
		const args = buildCloneArgs('--upload-pack=touch /tmp/pwned', '/dest/repo');
		const separator = args.indexOf('--');
		expect(args.indexOf('clone')).toBeLessThan(separator);
		expect(args.slice(separator + 1)).toEqual(['--upload-pack=touch /tmp/pwned', '/dest/repo']);
	});

	it('コマンドを実行できる ext トランスポートを無効にする', () => {
		const args = buildCloneArgs('https://example.com/a.git', '/dest/a');
		const i = args.indexOf('-c');
		expect(i).toBeGreaterThanOrEqual(0);
		expect(args[i + 1]).toBe('protocol.ext.allow=never');
		expect(i).toBeLessThan(args.indexOf('clone'));
	});
});

describe('deriveRepoName', () => {
	it.each([
		['https://github.com/user/repo.git', 'repo'],
		['https://github.com/user/repo', 'repo'],
		['https://github.com/user/repo.git/', 'repo'],
		['git@github.com:user/repo.git', 'repo'],
		['git@host:repo.git', 'repo'],
		['C:\\work\\repo.git', 'repo'],
		['https://example.com/a/.', 'a'],
		['https://example.com/user/a.git?token=secret', 'a'],
		['ssh://git@example.com:2222/user/a.git', 'a'],
	])('%s から %s を取り出す', (url, expected) => {
		expect(deriveRepoName(url)).toBe(expected);
	});

	it.each([
		'https://example.com/a/..', '', '///', '.git',
		'https://evil.example/.git.git', 'https://evil.example/.GIT', 'https://evil.example/.git. ',
		'https://user:s3cret@example.com', 'https://user:s3cret@example.com/',
	])(
		'保存先の外へ出る名前や空の名前（%s）は repo に置き換える',
		(url) => {
			expect(deriveRepoName(url)).toBe('repo');
		},
	);
});

describe('deriveRepoName（長い入力）', () => {
	it('長い繰り返しでも短時間で終え、名前を上限の長さに収める', () => {
		const started = Date.now();

		const name = deriveRepoName(`https://example.com/${'.git'.repeat(500_000)}x`);

		expect(Date.now() - started).toBeLessThan(1000);
		expect(name.length).toBeLessThanOrEqual(255);
	});
});

describe('redactUrlCredentials', () => {
	it('URL に埋め込まれた認証情報を伏せる', () => {
		expect(redactUrlCredentials("fatal: unable to access 'https://user:s3cret@example.com/a.git/'"))
			.toBe("fatal: unable to access 'https://***@example.com/a.git/'");
		expect(redactUrlCredentials('https://token@example.com/a.git')).toBe('https://***@example.com/a.git');
	});

	it.each([
		'https://user:p@ss@example.com/a.git',
		'https://user:pa/ss@example.com/a.git',
		"https://user:pa'ss@example.com/a.git",
	])('エンコードされていない記号を含むパスワード（%s）も、入力した URL が分かれば伏せる', (url) => {
		const redacted = redactUrlCredentials(`Command failed: git clone -- ${url} /dest/a`, url);
		expect(redacted).not.toMatch(/p@ss|pa\/ss|pa'ss/);
	});

	it('入力した URL が分からなくても、空白までの最後の @ までを伏せる', () => {
		expect(redactUrlCredentials('fatal: https://user:p@ss@example.com/a.git not found'))
			.toBe('fatal: https://***@example.com/a.git not found');
	});

	it('巨大な入力でも、末尾だけを残して短時間で終える', () => {
		const huge = `${'a-'.repeat(2_000_000)}\nfatal: unable to access 'https://user:s3cret@example.com/a.git/'`;
		const started = Date.now();

		const redacted = redactUrlCredentials(huge);

		expect(Date.now() - started).toBeLessThan(1000);
		expect(redacted).toBe("fatal: unable to access 'https://***@example.com/a.git/'");
	});

	it('切れ目が行の途中に来る長い 1 行は、認証情報の断片を残さず省く', () => {
		const url = `https://user:${'s3cret'.repeat(1000)}@example.com/a.git`;

		const redacted = redactUrlCredentials(`fatal: unable to access '${url}'`);

		expect(redacted).not.toContain('s3cret');
	});

	it('URL に置換パターン（$&）が含まれていても、除いたクエリを復活させない', () => {
		const url = 'https://example.com/$&/a.git?token=s3cret';

		const redacted = redactUrlCredentials(`Command failed: git clone -- ${url} /dest/a`, url);

		expect(redacted).not.toContain('s3cret');
	});

	it('認証情報の無い文字列は変えない', () => {
		expect(redactUrlCredentials('fatal: repository not found: git@github.com:user/repo.git'))
			.toBe('fatal: repository not found: git@github.com:user/repo.git');
	});
});

describe('cloneRepository', () => {
	const showInputBox = vscode.window.showInputBox as unknown as jest.Mock;
	const showOpenDialog = vscode.window.showOpenDialog as unknown as jest.Mock;
	const showErrorMessage = vscode.window.showErrorMessage as unknown as jest.Mock;
	const withProgress = vscode.window.withProgress as unknown as jest.Mock;
	let host: SpecDocsGitOpsHost & { addRoot: jest.Mock };

	beforeEach(() => {
		jest.clearAllMocks();
		withProgress.mockImplementation((_options: unknown, task: () => Promise<unknown>) => task());
		showOpenDialog.mockResolvedValue([{ fsPath: '/dest' }]);
		host = { roots: [], getRepoInfo: jest.fn(), addRoot: jest.fn(), fireTreeDataChange: jest.fn() };
	});

	it('成功したら、クローン先をルートに加える', async () => {
		showInputBox.mockResolvedValue('  https://example.com/user/repo.git  ');
		mockGitExec.mockResolvedValue({ stdout: '', stderr: '' });

		await cloneRepository(host);

		expect(mockGitExec).toHaveBeenCalledWith(buildCloneArgs('https://example.com/user/repo.git', '/dest/repo'));
		expect(host.addRoot).toHaveBeenCalledWith('/dest/repo');
	});

	it('失敗したら、git のエラーを認証情報を伏せて表示し、ルートに加えない', async () => {
		showInputBox.mockResolvedValue('https://user:s3cret@example.com/a.git');
		mockGitExec.mockRejectedValue(new GitExecError(
			'Command failed: git clone https://user:s3cret@example.com/a.git',
			128,
			'',
			"fatal: unable to access 'https://user:s3cret@example.com/a.git/': Could not resolve host\n",
			undefined,
		));

		await expect(cloneRepository(host)).resolves.toBeUndefined();

		expect(host.addRoot).not.toHaveBeenCalled();
		expect(showErrorMessage).toHaveBeenCalledTimes(1);
		const message = showErrorMessage.mock.calls[0][0] as string;
		expect(message).toContain('Could not resolve host');
		expect(message).not.toContain('s3cret');
	});
});
