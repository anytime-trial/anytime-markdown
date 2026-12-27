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
  // 期待値の順序は修飾キーなし、Ctrl、Cmd、Ctrl + Cmd。
  // 修飾キー付きのダブルクリックは、1 回目の click で既に開いているので dblclick では開かない。
  it.each([
    ['wysiwyg', 'click', [false, true, true, true]],
    ['wysiwyg', 'dblclick', [true, false, false, false]],
    ['wysiwyg', 'auxclick', [true, true, true, true]],
    ['source', 'click', [false, true, true, true]],
    ['source', 'dblclick', [true, false, false, false]],
    ['source', 'auxclick', [true, true, true, true]],
    ['review', 'click', [true, true, true, true]],
    ['review', 'dblclick', [false, false, false, false]],
    ['review', 'auxclick', [true, true, true, true]],
    ['readonly', 'click', [true, true, true, true]],
    ['readonly', 'dblclick', [false, false, false, false]],
    ['readonly', 'auxclick', [true, true, true, true]],
  ] as const)('%s の %s で内部リンクを開くか', (mode, eventType, expected) => {
    const modifiers = [
      { ctrlKey: false, metaKey: false },
      { ctrlKey: true, metaKey: false },
      { ctrlKey: false, metaKey: true },
      { ctrlKey: true, metaKey: true },
    ];
    expect(modifiers.map((keys) => shouldOpenInternalLink({ mode, eventType, ...keys })))
      .toEqual(expected);
  });
});
