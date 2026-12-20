import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runWorker } from '../agentStatusWorkerMain';
import { agentWorkerJsonPath } from '../agentWorkerInfo';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

describe('runWorker', () => {
  it('ワークスペースを消されたら、作り直さずに終了する', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'worker-main-')));
    const before = new Map(SIGNALS.map((s) => [s, process.listeners(s)]));
    const exited = new Promise<number | string | null | undefined>((resolve) => {
      jest.spyOn(process, 'exit').mockImplementation(((code) => resolve(code)) as typeof process.exit);
    });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await runWorker(root);
      expect(existsSync(agentWorkerJsonPath(root))).toBe(true);
      rmSync(root, { recursive: true });
      const timeout = new Promise((resolve) => setTimeout(resolve, 8000, 'timeout').unref());
      expect(await Promise.race([exited, timeout])).toBe(0);
      expect(existsSync(root)).toBe(false);
    } finally {
      // 失敗時にもワーカーを止め、テストの実行を終わらせる。
      process.listeners('SIGTERM').filter((l) => !before.get('SIGTERM')?.includes(l)).forEach((l) => l('SIGTERM'));
      await exited;
      for (const s of SIGNALS) {
        for (const l of process.listeners(s)) if (!before.get(s)?.includes(l)) process.removeListener(s, l);
      }
      jest.restoreAllMocks();
      rmSync(root, { recursive: true, force: true });
    }
  }, 15_000);
});
