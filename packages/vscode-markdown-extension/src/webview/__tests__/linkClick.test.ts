/**
 * isInternalLink のテスト（webview リンククリックの判定）。
 *
 * リグレッション: 内部リンクのクリックがブラウザの vscode-resource URL へ遷移してしまう
 * バグ。ファイルを指す内部リンク（非 http(s)・非スキーム・非 `#`）を判定し、webview 側で
 * 横取りして extension host に開かせる。
 */
import { isInternalLink, shouldOpenInternalLink } from '../linkClick';

describe('isInternalLink', () => {
  it.each([
    ['http://example.com', false],
    ['https://example.com', false],
    ['mailto:user@example.com', false],
    ['vscode:extension/foo', false],
    ['tel:+81312345678', false],
    ['//example.com', false],
    ['#section', false],
    ['/README.ja.md', true],
    ['./other.md', true],
    ['../up.md', true],
    ['notes/x.md', true],
    [null, false],
    ['', false],
  ])('isInternalLink(%s) === %s', (href, expected) => {
    expect(isInternalLink(href as string | null)).toBe(expected);
  });
});

describe('shouldOpenInternalLink', () => {
  const NO_MODIFIER = { ctrlKey: false, metaKey: false };
  const CTRL = { ctrlKey: true, metaKey: false };
  const CMD = { ctrlKey: false, metaKey: true };
  const single = { button: 0, detail: 1 };

  describe.each(['wysiwyg', 'source'] as const)('編集できるモード（%s）', (mode) => {
    it('通常のクリックでは開かない', () => {
      expect(shouldOpenInternalLink({ mode, eventType: 'click', ...single, ...NO_MODIFIER })).toBe(false);
    });

    it.each([['Ctrl', CTRL], ['Cmd', CMD]])('%s クリックで開く', (_label, keys) => {
      expect(shouldOpenInternalLink({ mode, eventType: 'click', ...single, ...keys })).toBe(true);
    });

    it('修飾キーなしのダブルクリックで開く', () => {
      expect(shouldOpenInternalLink({ mode, eventType: 'dblclick', button: 0, detail: 2, ...NO_MODIFIER })).toBe(true);
    });
  });

  describe.each(['review', 'readonly'] as const)('編集できないモード（%s）', (mode) => {
    it('通常のクリックで開く', () => {
      expect(shouldOpenInternalLink({ mode, eventType: 'click', ...single, ...NO_MODIFIER })).toBe(true);
    });

    it('dblclick では開かない（1 回目の click で開いている）', () => {
      expect(shouldOpenInternalLink({ mode, eventType: 'dblclick', button: 0, detail: 2, ...NO_MODIFIER })).toBe(false);
    });
  });

  // ダブルクリックは click（detail 1）→ click（detail 2）→ dblclick の順に届く。
  // どのモード・修飾キーでも、この 3 つのうち開くのは 1 回だけであること。
  it.each([
    ['wysiwyg', NO_MODIFIER],
    ['wysiwyg', CTRL],
    ['wysiwyg', CMD],
    ['source', CTRL],
    ['review', NO_MODIFIER],
    ['review', CTRL],
    ['readonly', NO_MODIFIER],
    ['readonly', CMD],
  ] as const)('%s でダブルクリックしても 1 回だけ開く（修飾キー: %j）', (mode, keys) => {
    const sequence = [
      { eventType: 'click', button: 0, detail: 1 },
      { eventType: 'click', button: 0, detail: 2 },
      { eventType: 'dblclick', button: 0, detail: 2 },
    ];
    const opened = sequence.filter((event) => shouldOpenInternalLink({ mode, ...event, ...keys }));
    expect(opened).toHaveLength(1);
  });

  describe.each(['wysiwyg', 'source', 'review', 'readonly'] as const)('auxclick（%s）', (mode) => {
    it('中ボタンで開く', () => {
      expect(shouldOpenInternalLink({ mode, eventType: 'auxclick', button: 1, detail: 1, ...NO_MODIFIER })).toBe(true);
    });

    // リグレッション: 右クリック（コンテキストメニュー）でも auxclick が届き、ファイルが開いていた。
    it('右ボタンでは開かない', () => {
      expect(shouldOpenInternalLink({ mode, eventType: 'auxclick', button: 2, detail: 1, ...NO_MODIFIER })).toBe(false);
    });
  });
});
