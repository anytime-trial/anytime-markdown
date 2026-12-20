import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listMemoryStores, listMemoryVersions } from '@anytime-markdown/agent-core';

import { MemoryHistoryRecorder } from '../MemoryHistoryRecorder';

describe('MemoryHistoryRecorder', () => {
  let projectsDir: string;
  let memoryDir: string;
  const logger = { info: jest.fn(), warn: jest.fn() };
  const notify = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    projectsDir = mkdtempSync(join(tmpdir(), 'memory-recorder-'));
    memoryDir = join(projectsDir, '-work', 'memory');
    mkdirSync(memoryDir, { recursive: true });
  });
  afterEach(() => rmSync(projectsDir, { recursive: true, force: true }));

  const create = (): MemoryHistoryRecorder => new MemoryHistoryRecorder({ projectsDir, logger, notify });

  test('記憶の変更を保存する', async () => {
    writeFileSync(join(memoryDir, 'a.md'), 'a');
    await create().record();
    expect(await listMemoryVersions(listMemoryStores(projectsDir)[0])).toHaveLength(1);
  });

  test('秘密情報は 1 度だけ知らせる', async () => {
    writeFileSync(join(memoryDir, 'a.md'), ['sk', 'ant', 'abc123def456ghi789'].join('-'));
    const recorder = create();
    await recorder.record();
    await recorder.record();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  test('失敗が続いたときだけ、1 度知らせる', async () => {
    const recorder = create();
    await recorder.record();
    writeFileSync(join(memoryDir, 'a.md'), 'a');
    writeFileSync(join(projectsDir, '-work', 'memory-history', 'index.lock'), '');
    for (let i = 0; i < 4; i += 1) await recorder.record();
    expect(notify).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i += 1) await recorder.record();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  test('ほかのウィンドウが保存中なら警告せず、次の回で保存する', async () => {
    const recorder = create();
    await recorder.record();
    writeFileSync(join(memoryDir, 'a.md'), 'a');
    const lock = join(projectsDir, '-work', 'memory-history', 'index.lock');
    writeFileSync(lock, '');
    await recorder.record();
    expect(logger.warn).not.toHaveBeenCalled();
    rmSync(lock);
    await recorder.record();
    expect(await listMemoryVersions(listMemoryStores(projectsDir)[0])).toHaveLength(1);
  });

  test('1 つのプロジェクトが失敗しても、ほかは保存する', async () => {
    writeFileSync(join(memoryDir, 'a.md'), 'a');
    mkdirSync(join(projectsDir, '-broken', 'memory'), { recursive: true });
    writeFileSync(join(projectsDir, '-broken', 'memory-history'), 'not a directory');
    await create().record();
    const work = listMemoryStores(projectsDir).find((s) => s.project === '-work');
    expect(work && (await listMemoryVersions(work))).toHaveLength(1);
  });
});
