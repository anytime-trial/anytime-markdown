import { serializeJsonLd } from '../../lib/jsonLd';

describe('serializeJsonLd（レビュー指摘 #7）', () => {
  it('</script> を含む値で script 要素を閉じさせない', () => {
    const out = serializeJsonLd({ headline: '</script><meta http-equiv="refresh" content="0;url=https://evil">' });
    expect(out).not.toMatch(/<\/script/i);
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
  });

  it('<!-- と & と行区切り文字をエスケープする', () => {
    const out = serializeJsonLd({ a: '<!-- & \u2028 \u2029' });
    expect(out).not.toContain('<!--');
    expect(out).not.toContain('&');
    expect(out).not.toContain('\u2028');
    expect(out).not.toContain('\u2029');
  });

  it('JSON として読み戻すと元の値になる', () => {
    const value = { headline: '</script> & <b> \u2028', n: 1, nested: [{ x: '>' }] };
    expect(JSON.parse(serializeJsonLd(value))).toEqual(value);
  });
});
