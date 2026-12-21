import { DocIndexScheduler } from '../docIndexScheduler';

describe('DocIndexScheduler', () => {
  const runners: Array<{ runOnce: jest.Mock; dispose: jest.Mock }> = [];
  const createRunner = jest.fn(() => {
    const runner = { runOnce: jest.fn(), dispose: jest.fn() };
    runners.push(runner);
    return runner;
  });

  beforeEach(() => {
    jest.useFakeTimers();
    runners.length = 0;
    createRunner.mockClear();
  });

  afterEach(() => jest.useRealTimers());

  it('starts after trust is granted and keeps the command first run available', () => {
    const scheduler = new DocIndexScheduler(createRunner, 1000);
    expect(scheduler.update({ docsRoot: '/docs', trusted: false, workspaceRoot: '/ws' })).toBeUndefined();
    expect(createRunner).not.toHaveBeenCalled();
    const runner = scheduler.update({ docsRoot: '/docs', trusted: true, workspaceRoot: '/ws' }, false);
    expect(runner).toBe(runners[0]);
    expect(runners[0].runOnce).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(runners[0].runOnce).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('starts on setting, replaces on change, and stops on clearing', () => {
    const scheduler = new DocIndexScheduler(createRunner, 1000);
    scheduler.update({ docsRoot: '', trusted: true, workspaceRoot: '/ws' });
    expect(createRunner).not.toHaveBeenCalled();
    scheduler.update({ docsRoot: '/one', trusted: true, workspaceRoot: '/ws' });
    expect(runners[0].runOnce).toHaveBeenCalledTimes(1);
    scheduler.update({ docsRoot: '/one', trusted: true, workspaceRoot: '/ws' });
    expect(createRunner).toHaveBeenCalledTimes(1);
    scheduler.update({ docsRoot: '/two', trusted: true, workspaceRoot: '/ws' });
    expect(runners[0].dispose).toHaveBeenCalledTimes(1);
    expect(runners[1].runOnce).toHaveBeenCalledTimes(1);
    scheduler.update({ docsRoot: '', trusted: true, workspaceRoot: '/ws' });
    expect(runners[1].dispose).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1000);
    expect(runners[0].runOnce).toHaveBeenCalledTimes(1);
    expect(runners[1].runOnce).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });
});
