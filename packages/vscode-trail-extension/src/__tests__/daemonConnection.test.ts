import { createDaemonConnection } from '../trail/daemonConnection';
import { TrailPanel } from '../trail/TrailPanel';
import { TrailLogger } from '../utils/TrailLogger';

const OLD_URL = 'http://localhost:19841';
const NEW_URL = 'http://localhost:19842';
const flushed = () => new Promise((resolve) => setImmediate(resolve));

describe('daemonConnection', () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = jest.fn();
  const onConnected = jest.fn();
  let connection: ReturnType<typeof createDaemonConnection>;

  const sentTo = (text: string) =>
    fetchMock.mock.calls.filter(([, init]) => String((init as RequestInit).body).includes(text)).map(([url]) => url);

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
    onConnected.mockReset();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    connection = createDaemonConnection({ minLevel: 'info', onConnected });
  });

  afterEach(() => {
    connection.disconnect();
    connection.dispose();
    globalThis.fetch = originalFetch;
  });

  it.each([
    { kind: 'crashed', code: 1, signal: null, restartInMs: 1000 },
    { kind: 'gaveUp', code: 1, signal: null },
  ] as const)('$kind で接続先を外し、停止中のログを古いポートへ送らない', async (event) => {
    connection.connect(OLD_URL);
    expect(TrailPanel.getDaemonUrl()).toBe(OLD_URL);

    connection.handleLifecycle(event);
    TrailLogger.error('while-down');
    await flushed();
    expect(TrailPanel.getDaemonUrl()).toBeUndefined();
    expect(sentTo('while-down')).toEqual([]);

    connection.connect(NEW_URL);
    await flushed();
    expect(sentTo('while-down')).toEqual([`${NEW_URL}/api/logs`]);
  });

  it('接続するたびに通知する', () => {
    connection.connect(OLD_URL);
    connection.connect(NEW_URL);
    expect(onConnected).toHaveBeenCalledTimes(2);
  });
});
