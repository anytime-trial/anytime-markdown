import { HOST_TEXT, hostText } from '../hostText';

describe('hostText', () => {
  it.each(Object.entries(HOST_TEXT))('%s に日本語と英語の文言がある', (_key, translations) => {
    expect(translations.ja).toEqual(expect.any(String));
    expect(translations.en).toEqual(expect.any(String));
    expect(translations.ja).not.toBe('');
    expect(translations.en).not.toBe('');
  });

  it('両言語で引数を順番に埋める', () => {
    expect(hostText('ja', 'cursorPosition', 8, 3)).toBe('行 8、列 3');
    expect(hostText('en', 'cursorPosition', 8, 3)).toBe('Ln 8, Col 3');
    expect(hostText('en', 'cannotOpenFile', 'note.md')).toBe('Cannot open file: note.md');
    expect(hostText('ja', 'charCount', 0)).toBe('0 文字');
  });
});
