/**
 * @jest-environment node
 */
/**
 * CloudFront の取得失敗は例外でなく null を返し、呼び出し元の S3 フォールバックへ回す（レビュー指摘 #9）。
 */
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn(() => ({ send: jest.fn() })),
  GetObjectCommand: jest.fn(),
}));

function loadFetchFromCdn(): typeof import('../lib/s3Client').fetchFromCdn {
  process.env.CLOUDFRONT_DOCS_URL = 'https://cdn.example.com';
  let mod: typeof import('../lib/s3Client') | undefined;
  jest.isolateModules(() => {
    mod = require('../lib/s3Client');
  });
  if (!mod) throw new Error('failed to load s3Client');
  return mod.fetchFromCdn;
}

describe('fetchFromCdn の失敗', () => {
  const originalFetch = global.fetch;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    errorSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
    errorSpy.mockRestore();
  });

  test('ネットワークエラーで null を返し、タイマーを残さない', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('fetch failed'));
    const fetchFromCdn = loadFetchFromCdn();

    await expect(fetchFromCdn('docs/a.md')).resolves.toBeNull();
    expect(jest.getTimerCount()).toBe(0);
    expect(errorSpy).toHaveBeenCalled();
  });

  test('タイムアウト（AbortError）で null を返す', async () => {
    global.fetch = jest.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    const fetchFromCdn = loadFetchFromCdn();

    await expect(fetchFromCdn('docs/a.md')).resolves.toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('本文の読み出しが失敗しても null を返す', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: () => Promise.reject(new Error('reset')) });
    const fetchFromCdn = loadFetchFromCdn();

    await expect(fetchFromCdn('docs/a.md')).resolves.toBeNull();
  });
});
