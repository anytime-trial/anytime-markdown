import { gitExec, GitExecError } from '../gitExec';

describe('gitExec', () => {
  it('returns stdout for a successful git command', async () => {
    const result = await gitExec(['--version']);
    expect(result.stdout).toMatch(/^git version /);
    expect(result.stderr).toBe('');
  });

  it('throws GitExecError with stderr/exitCode/cwd on failure', async () => {
    await expect(gitExec(['rev-parse', '--git-dir'], { cwd: '/tmp' }))
      .rejects.toMatchObject({
        name: 'GitExecError',
        cwd: '/tmp',
        exitCode: 128,
      });
  });

  it('honors cwd option', async () => {
    const result = await gitExec(['rev-parse', '--show-toplevel'], { cwd: process.cwd() });
    expect(result.stdout.trim().length).toBeGreaterThan(0);
  });

  it('runs git with GIT_OPTIONAL_LOCKS=0 so that background status does not take index.lock', async () => {
    const result = await gitExec(['-c', 'alias.show-locks=!printenv GIT_OPTIONAL_LOCKS', 'show-locks']);
    expect(result.stdout.trim()).toBe('0');
  });

  it('keeps the caller env but always forces GIT_OPTIONAL_LOCKS=0', async () => {
    const result = await gitExec(
      ['-c', 'alias.show-env=!echo "$ANYTIME_TEST_VAR-$GIT_OPTIONAL_LOCKS"', 'show-env'],
      { env: { ANYTIME_TEST_VAR: 'kept', GIT_OPTIONAL_LOCKS: '1' } },
    );
    expect(result.stdout.trim()).toBe('kept-0');
  });
});
