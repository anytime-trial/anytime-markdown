import { readIntactText, UndecodableTextError, type TextCodec } from '../intactText';

function codecFor(bytes: Uint8Array): TextCodec {
  return {
    readFile: async () => bytes,
    decode: async (value, encoding) => new TextDecoder(encoding, { ignoreBOM: true }).decode(value),
    encode: async (value) => new TextEncoder().encode(value),
  };
}

// 「日本」の Shift_JIS
const SHIFT_JIS = Uint8Array.from([0x93, 0xfa, 0x96, 0x7b]);

it('UTF-8 の本文を返す', async () => {
  const codec = codecFor(new TextEncoder().encode('日本\r\n'));
  await expect(readIntactText('/a.md', 'utf-8', codec)).resolves.toBe('日本\r\n');
});

it('Shift_JIS を UTF-8 として読むと文字が失われるので断る', async () => {
  await expect(readIntactText('/a.md', 'utf-8', codecFor(SHIFT_JIS))).rejects.toBeInstanceOf(UndecodableTextError);
});

it('正しい文字コードを指定すれば Shift_JIS を読める', async () => {
  await expect(readIntactText('/a.md', 'shift_jis', codecFor(SHIFT_JIS))).resolves.toBe('日本');
});

it('置換文字そのものを含む正しい UTF-8 は断らない', async () => {
  const codec = codecFor(new TextEncoder().encode('化けた例: \uFFFD'));
  await expect(readIntactText('/a.md', 'utf-8', codec)).resolves.toBe('化けた例: \uFFFD');
});
