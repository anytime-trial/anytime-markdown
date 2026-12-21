import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import { fetchOgp, fetchRemoteImage, isPrivateAddress } from '../embedFetchHelpers';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));

const lookupMock = lookup as unknown as jest.Mock;
const fetchMock = jest.fn();
const originalFetch = globalThis.fetch;

beforeEach(() => {
  fetchMock.mockReset();
  lookupMock.mockReset();
  // 実物と同じく、IP リテラルはそのまま返し、角括弧つきは失敗させる。ドメイン名は公開アドレスへ解決する
  lookupMock.mockImplementation(async (host: string) => {
    if (host.startsWith('[')) throw new Error('ENOTFOUND');
    return [{ address: isIP(host) ? host : '93.184.216.34', family: isIP(host) || 4 }];
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

const redirectTo = (location: string): Response => new Response(null, { status: 302, headers: { location } });

describe('isPrivateAddress', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', '::127.0.0.1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%eth0', 'ff02::1',
    '::ffff:127.0.0.1', '::FFFF:10.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:c0a8:0101',
    '64:ff9b::127.0.0.1', '64:ff9b::a9fe:a9fe',
    '64:ff9b:1::7f00:1', '::ffff:0:127.0.0.1', '2002:a9fe:a9fe::', 'fec0::1',
  ])('%s を内部アドレスと判定する', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '64:ff9b::8.8.8.8'])(
    '%s を公開アドレスと判定する',
    (ip) => {
      expect(isPrivateAddress(ip)).toBe(false);
    },
  );

  it.each(['', 'localhost', '999.1.1.1', 'not-an-ip'])('解釈できない %p は拒否側に倒す', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });
});

describe.each([
  ['fetchOgp', fetchOgp],
  ['fetchRemoteImage', fetchRemoteImage],
] as const)('%s の SSRF ガード', (_name, fetcher) => {
  it('内部アドレスの URL へは要求を送らない', async () => {
    await expect(fetcher('http://127.0.0.1:8080/x')).rejects.toThrow('private-address');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['http://[::1]:8080/x', 'http://[::ffff:127.0.0.1]/x', 'http://[fd00::1]/x'])(
    'IPv6 で直書きした内部アドレス %s へは要求を送らない',
    async (url) => {
      await expect(fetcher(url)).rejects.toThrow('private-address');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('IPv6 で直書きした公開アドレスへは要求を送る', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    await Promise.resolve(fetcher('http://[2606:4700::1111]/x')).catch(() => undefined);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('IPv4 射影アドレスへ解決されるドメインへは要求を送らない', async () => {
    lookupMock.mockResolvedValue([{ address: '::ffff:127.0.0.1', family: 6 }]);
    await expect(fetcher('http://evil.example:8080/x')).rejects.toThrow('private-address');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('リダイレクト先が内部アドレスなら追わない', async () => {
    fetchMock.mockResolvedValueOnce(redirectTo('http://169.254.169.254/latest/meta-data'));
    await expect(fetcher('https://evil.example/x')).rejects.toThrow('private-address');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://evil.example/x', expect.objectContaining({ redirect: 'manual' }));
  });
});

describe('fetchOgp', () => {
  it('公開アドレスへのリダイレクトは追って解析する', async () => {
    fetchMock
      .mockResolvedValueOnce(redirectTo('https://www.example.com/'))
      .mockResolvedValueOnce(new Response('<title>T</title>', { headers: { 'content-type': 'text/html' } }));
    await expect(fetchOgp('https://example.com/')).resolves.toMatchObject({ url: 'https://example.com/', title: 'T' });
  });

  it.each([
    ['upstream-404', () => new Response('', { status: 404 })],
    ['unsupported-content', () => new Response('x', { headers: { 'content-type': 'text/plain' } })],
    ['too-large', () => new Response('x', { headers: { 'content-type': 'text/html', 'content-length': '3000000' } })],
  ])('%s を例外で返す', async (code, makeResponse) => {
    fetchMock.mockResolvedValueOnce(makeResponse());
    await expect(fetchOgp('https://example.com/')).rejects.toThrow(code);
  });
});

describe('fetchRemoteImage', () => {
  it('画像の中身と拡張子を返す', async () => {
    fetchMock.mockResolvedValueOnce(new Response('png!', { headers: { 'content-type': 'image/png; x=1' } }));
    const image = await fetchRemoteImage('https://example.com/a');
    expect(image?.ext).toBe('png');
    expect(image?.data.toString()).toBe('png!');
  });

  it.each([
    ['取得失敗', () => new Response('', { status: 404 })],
    ['画像以外', () => new Response('x', { headers: { 'content-type': 'text/html' } })],
    ['10MB 超', () => new Response('x', { headers: { 'content-type': 'image/png', 'content-length': '10485761' } })],
  ])('%s は null を返す', async (_label, makeResponse) => {
    fetchMock.mockResolvedValueOnce(makeResponse());
    await expect(fetchRemoteImage('https://example.com/a')).resolves.toBeNull();
  });
});
