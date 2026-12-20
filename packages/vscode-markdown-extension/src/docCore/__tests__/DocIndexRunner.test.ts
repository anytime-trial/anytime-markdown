import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { DocIndexRunner } from '../DocIndexRunner';
import { MarkdownLogger } from '../../utils/MarkdownLogger';

jest.mock('vscode', () => ({}), { virtual: true });
jest.mock('node:child_process', () => ({ spawn: jest.fn() }));
jest.mock('../../utils/MarkdownLogger', () => ({ MarkdownLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

type MockChild = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };
const spawnMock = spawn as jest.MockedFunction<typeof spawn>;

function child(): MockChild {
  const proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
  spawnMock.mockReturnValue(proc as never);
  return proc;
}

beforeEach(() => jest.clearAllMocks());

it('returns the parsed index counts and passes docsRoot to the child', async () => {
  const proc = child();
  const result = new DocIndexRunner('/tmp/doc-index.js', '/tmp/docs').runOnce();
  expect(spawnMock).toHaveBeenCalledWith(process.execPath, ['/tmp/doc-index.js'], expect.objectContaining({
    env: expect.objectContaining({ ELECTRON_RUN_AS_NODE: '1', ANYTIME_MARKDOWN_DOCS_ROOT: '/tmp/docs' }),
  }));
  proc.stdout.emit('data', Buffer.from('{"docIndexes":{"written":2,"unchanged":3}}\n'));
  proc.emit('close', 0);
  await expect(result).resolves.toEqual({ docIndexes: { written: 2, unchanged: 3 } });
});

it('returns null and logs a nonzero exit', async () => {
  const proc = child();
  const result = new DocIndexRunner('script', 'docs').runOnce();
  proc.emit('close', 1);
  await expect(result).resolves.toBeNull();
  expect(MarkdownLogger.error).toHaveBeenCalled();
});

it('returns null and logs a spawn error', async () => {
  const proc = child();
  const result = new DocIndexRunner('script', 'docs').runOnce();
  proc.emit('error', new Error('spawn failed'));
  await expect(result).resolves.toBeNull();
  expect(MarkdownLogger.error).toHaveBeenCalled();
});

it('skips a concurrent call', async () => {
  const proc = child();
  const runner = new DocIndexRunner('script', 'docs');
  const first = runner.runOnce();
  await expect(runner.runOnce()).resolves.toBeNull();
  expect(spawnMock).toHaveBeenCalledTimes(1);
  proc.stdout.emit('data', Buffer.from('{"docIndexes":{"written":0,"unchanged":1}}'));
  proc.emit('close', 0);
  await first;
});
