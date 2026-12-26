/**
 * settleWithin — 応答が返らない処理を、決めた時間で見切る。
 *
 * deactivate で daemon への IPC の応答を無期限に待つと、daemon が固まっているときに
 * 強制終了の手順まで届かず、プロセスが孤児として残る。
 */
import { settleWithin } from '../settleWithin';

describe('settleWithin', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('時間内に終われば settled を返す', async () => {
    await expect(settleWithin(Promise.resolve(), 100)).resolves.toBe('settled');
  });

  it('終わらなければ、決めた時間で timeout を返す', async () => {
    const never = new Promise<void>(() => undefined);
    const result = settleWithin(never, 100);

    jest.advanceTimersByTime(100);

    await expect(result).resolves.toBe('timeout');
  });

  it('時間内の失敗は、そのまま呼び出し元へ伝える', async () => {
    await expect(settleWithin(Promise.reject(new Error('ipc closed')), 100)).rejects.toThrow('ipc closed');
  });

  it('見切った後の失敗は、未処理の拒否にしない', async () => {
    let fail: (err: Error) => void = () => undefined;
    const late = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
    const result = settleWithin(late, 100);
    jest.advanceTimersByTime(100);
    await expect(result).resolves.toBe('timeout');

    fail(new Error('late'));
    await expect(late).rejects.toThrow('late');
  });
});
