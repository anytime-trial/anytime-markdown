import { parseImageDataUrl } from '../imageDataUrl';

describe('parseImageDataUrl', () => {
  it.each([
    ['data:image/svg+xml;base64,PHN2Zz4=', { mime: 'image/svg+xml', extension: 'svg', base64: 'PHN2Zz4=' }],
    ['data:image/png;base64,YQ==', { mime: 'image/png', extension: 'png', base64: 'YQ==' }],
    ['data:image/jpeg;base64,YQ==', { mime: 'image/jpeg', extension: 'jpg', base64: 'YQ==' }],
    ['data:image/avif+foo;base64,YQ==', { mime: 'image/avif+foo', extension: 'avif', base64: 'YQ==' }],
  ])('parses %s', (url, expected) => {
    expect(parseImageDataUrl(url)).toEqual(expected);
  });

  it.each([
    'data:image/svg+xml;charset=utf-8;base64,YQ==',
    'data:image/png,YQ==',
    'data:text/plain;base64,YQ==',
    'data:image/png;base64,',
    'data:image/png;base64,not base64',
  ])('rejects %s', (url) => {
    expect(parseImageDataUrl(url)).toBeNull();
  });
});
