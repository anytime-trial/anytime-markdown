/**
 * sourceModeController の「ソースモード折り返し」リグレッションテスト。
 *
 * 以前は textarea が white-space:pre 固定で、幅を狭めても折り返さず横スクロールだった
 * （行番号と 1:1 対応させるコードエディタ流の意図的設計）。比較モード（MergeEditorPanel）は
 * pre-wrap で折り返しつつ、ミラーで各論理行の折り返し高さを計測して行番号ガターへ同期する。
 * ソースモードも同方式へ揃え、折り返し＋行番号整列を両立することを保証する。
 */

import StarterKit from "@anytime-markdown/markdown-starter-kit";
import { Editor } from "@anytime-markdown/markdown-core";

import { createSourceModeController } from "../host/sourceModeController";

import { Markdown } from "@anytime-markdown/markdown-md";
import { ReviewModeExtension } from "../extensions/reviewModeExtension";
import { SearchReplaceExtension, type TextSearchTarget } from "../searchReplaceExtension";
import { createSearchReplaceBar } from "../components-vanilla/SearchReplaceBar";
import { installGlobalShortcuts } from "../host/chrome/editorShortcuts";

const t = (key: string): string => key;

function createController(contentEl: HTMLElement) {
  const editor = new Editor({ extensions: [StarterKit], content: "# Hello" });
  contentEl.appendChild(editor.view.dom);
  return createSourceModeController({
    editor,
    contentEl,
    t,
    getFrontmatter: () => null,
    setFrontmatter: () => {},
    onModeApplied: () => {},
    persistMode: false,
  });
}

describe("sourceModeController 折り返し", () => {
  let contentEl: HTMLElement;

  beforeEach(() => {
    contentEl = document.createElement("div");
    document.body.appendChild(contentEl);
  });

  afterEach(() => {
    contentEl.remove();
  });

  it("source textarea は pre-wrap で折り返す（横スクロール固定の pre にしない）", () => {
    const controller = createController(contentEl);
    controller.switchTo("source");

    const textarea = controller.getTextarea();
    expect(textarea).not.toBeNull();
    // 比較モードと同じく折り返す。以前の white-space:pre（折り返し無効）への回帰を防ぐ。
    expect(textarea?.style.whiteSpace).toBe("pre-wrap");

    controller.destroy();
  });

  it("行番号ガターとミラーが論理行ごとの個別要素で構成される（高さ同期の前提）", () => {
    const controller = createController(contentEl);
    controller.switchTo("source");
    controller.setSourceText("a\nb\nc");

    const wrap = contentEl.querySelector("[data-am-source-wrap]");
    const gutter = wrap?.querySelector("[data-am-source-gutter]");
    const mirror = wrap?.querySelector("[data-am-source-mirror]");

    expect(gutter).toBeTruthy();
    expect(mirror).toBeTruthy();
    // 折り返し後の各論理行高さを 1:1 で同期するため、ガター/ミラーとも 3 行分の子要素を持つ。
    expect(gutter?.children.length).toBe(3);
    expect(mirror?.children.length).toBe(3);
    expect(Array.from(gutter!.children).map((c) => c.textContent)).toEqual(["1", "2", "3"]);

    controller.destroy();
  });

  it("ミラーは textarea と同じ pre-wrap で折り返し高さを計測する", () => {
    const controller = createController(contentEl);
    controller.switchTo("source");

    const mirror = contentEl.querySelector<HTMLElement>("[data-am-source-mirror]");
    expect(mirror).not.toBeNull();
    expect(mirror?.style.whiteSpace).toBe("pre-wrap");
    expect(mirror?.style.overflowWrap).toBe("break-word");

    controller.destroy();
  });

  it("非表示→再表示で行高同期が再スケジュールされる（保留 rAF の取りこぼし回帰）", () => {
    // rAF を発火させず捕捉のみ。source 表示中に保留した同期 rAF が、wysiwyg へ抜けた後も
    // syncScheduled=true のまま残ると、次の source 表示で scheduleSync がスキップされ初期
    // applyHeights が走らない。doHideTextarea で syncScheduled を reset することを保証する。
    const raf = jest
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation(() => 0 as unknown as number);
    try {
      const controller = createController(contentEl);
      controller.switchTo("source"); // 同期を rAF にキュー（発火させない）→ syncScheduled=true
      const afterFirstShow = raf.mock.calls.length;
      expect(afterFirstShow).toBeGreaterThan(0);

      controller.switchTo("wysiwyg"); // doHideTextarea が syncScheduled を reset
      controller.switchTo("source"); // reset されていれば再び scheduleSync が rAF を積む
      expect(raf.mock.calls.length).toBeGreaterThan(afterFirstShow);

      controller.destroy();
    } finally {
      raf.mockRestore();
    }
  });
});

// 実 Editor で source / WYSIWYG / review / readonly 間の検索連携を検証する。
describe("search across editor modes", () => {
  let editor: Editor;
  beforeEach(() => {
    editor = new Editor({ extensions: [StarterKit, Markdown, ReviewModeExtension, SearchReplaceExtension], content: '<p>cat cat</p>' });
    document.body.append(editor.view.dom);
    HTMLElement.prototype.scrollIntoView = jest.fn();
  });
  afterEach(() => {
    editor.destroy();
    document.body.replaceChildren();
    jest.useRealTimers();
  });

  function makeTarget() {
    let text = 'Cat cat\ncat';
    const render = jest.fn();
    const target: TextSearchTarget = {
      getText: () => text,
      getSelectedText: () => 'Cat',
      replaceRanges: (ranges, replacement) => {
        for (const range of [...ranges].reverse()) text = text.slice(0, range.from) + replacement + text.slice(range.to);
      },
      render,
      focus: jest.fn(),
    };
    return { target, render };
  }

  it('searches, navigates, replaces and restores the PM document with the same term', () => {
    const { target, render } = makeTarget();
    editor.commands.openSearch();
    editor.commands.setSearchTerm('cat');
    editor.commands.setSearchTextTarget(target);
    expect(editor.storage.searchReplace.results).toEqual([{from: 0, to: 3}, {from: 4, to: 7}, {from: 8, to: 11}]);
    expect(editor.view.dom.querySelector('.search-match-current')).toBeNull();
    editor.commands.goToNextMatch();
    expect(render).toHaveBeenCalledWith(expect.any(Array), 1, true);
    editor.commands.goToPrevMatch();
    expect(editor.storage.searchReplace.currentIndex).toBe(0);
    editor.commands.setReplaceTerm('dog');
    editor.commands.replaceCurrentMatch();
    expect(target.getText()).toBe('dog cat\ncat');
    editor.commands.replaceAllMatches();
    expect(target.getText()).toBe('dog dog\ndog');
    editor.commands.setSearchTextTarget(null);
    expect(render).toHaveBeenCalledWith([], 0, false);
    expect(editor.storage.searchReplace.searchTerm).toBe('cat');
    expect(editor.storage.searchReplace.results).toHaveLength(2);
    expect(editor.storage.searchReplace.isOpen).toBe(true);
  });

  it('renders the source target once when moving to the next match', () => {
    const { target, render } = makeTarget();
    editor.commands.setSearchTextTarget(target);
    editor.commands.setSearchTerm('cat');
    render.mockClear();
    editor.commands.goToNextMatch();
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith(expect.any(Array), 1, true);
  });

  it('finds each source heading with a line anchor', () => {
    const { controller } = makeController();
    controller.switchTo('source');
    controller.setSourceText('# One\nbody\n# Two');
    editor.commands.toggleUseRegex();
    editor.commands.setSearchTerm('^#');
    expect(editor.storage.searchReplace.results).toEqual([{ from: 0, to: 1 }, { from: 11, to: 12 }]);
    controller.destroy();
  });

  it('does not dispatch a ProseMirror transaction for source input with an empty search', () => {
    const { controller } = makeController();
    controller.switchTo('source');
    const textarea = controller.getTextarea();
    if (!textarea) throw new Error('Missing source textarea');
    const dispatch = jest.spyOn(editor.view, 'dispatch');
    textarea.value = 'changed';
    textarea.dispatchEvent(new Event('input'));
    expect(dispatch).not.toHaveBeenCalled();
    dispatch.mockRestore();
    controller.destroy();
  });

  it('uses insertText from the last source range and saves once per replacement', () => {
    const original = Object.getOwnPropertyDescriptor(document, 'execCommand');
    const { controller, onSourceSave } = makeController();
    controller.switchTo('source');
    controller.setSourceText('cat cat');
    const textarea = controller.getTextarea();
    if (!textarea) throw new Error('Missing source textarea');
    const selections: Array<[number, number]> = [];
    const insertText = jest.fn((_command: string, _ui: boolean, replacement: string) => {
      selections.push([textarea.selectionStart, textarea.selectionEnd]);
      textarea.setRangeText(replacement);
      textarea.dispatchEvent(new Event('input'));
      return true;
    });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: insertText });
    try {
      editor.commands.setSearchTerm('cat');
      editor.commands.setReplaceTerm('dog');
      onSourceSave.mockClear();
      editor.commands.replaceAllMatches();
      expect(insertText.mock.calls).toEqual([['insertText', false, 'dog'], ['insertText', false, 'dog']]);
      expect(selections).toEqual([[4, 7], [0, 3]]);
      expect(textarea.value).toBe('dog dog');
      expect(onSourceSave).toHaveBeenCalledTimes(2);
    } finally {
      if (original) Object.defineProperty(document, 'execCommand', original);
      else Reflect.deleteProperty(document, 'execCommand');
      controller.destroy();
    }
  });

  it('preserves source replacement through the assignment fallback when insertText is unavailable', () => {
    const original = Object.getOwnPropertyDescriptor(document, 'execCommand');
    Object.defineProperty(document, 'execCommand', { configurable: true, value: undefined });
    const { controller, onSourceSave } = makeController();
    try {
      controller.switchTo('source');
      controller.setSourceText('cat cat');
      editor.commands.setSearchTerm('cat');
      editor.commands.setReplaceTerm('dog');
      onSourceSave.mockClear();
      editor.commands.replaceAllMatches();
      expect(controller.getTextarea()?.value).toBe('dog dog');
      expect(onSourceSave).toHaveBeenCalledTimes(1);
    } finally {
      if (original) Object.defineProperty(document, 'execCommand', original);
      else Reflect.deleteProperty(document, 'execCommand');
      controller.destroy();
    }
  });

  it('preserves conditions, refreshes without scrolling, clears on close, and rejects risky regex', () => {
    const { target, render } = makeTarget();
    editor.commands.setSearchTextTarget(target);
    editor.commands.setSearchTerm('cat');
    editor.commands.toggleCaseSensitive();
    editor.commands.toggleWholeWord();
    expect(editor.storage.searchReplace.results).toHaveLength(2);
    render.mockClear();
    editor.commands.refreshSearch();
    expect(render).toHaveBeenCalledWith(expect.any(Array), 0, false);
    expect(render).not.toHaveBeenCalledWith(expect.any(Array), expect.any(Number), true);
    editor.commands.setSearchTextTarget(null);
    expect(editor.storage.searchReplace.caseSensitive).toBe(true);
    expect(editor.storage.searchReplace.wholeWord).toBe(true);
    editor.commands.setSearchTextTarget(target);
    editor.commands.toggleUseRegex();
    editor.commands.setSearchTerm('(a+)+');
    expect(editor.storage.searchReplace.results).toEqual([]);
    editor.commands.closeSearch();
    expect(render).toHaveBeenLastCalledWith([], 0, false);
  });

  it.each([false, true])('blocks both replacement commands for disabled target=%s', (rawText) => {
    if (rawText) editor.commands.setSearchTextTarget(makeTarget().target);
    editor.commands.setSearchTerm('cat');
    editor.commands.setReplaceTerm('dog');
    editor.commands.setSearchReplaceDisabled(true);
    editor.commands.openSearchReplace();
    expect(editor.storage.searchReplace.showReplace).toBe(false);
    expect(editor.commands.replaceCurrentMatch()).toBe(false);
    expect(editor.commands.replaceAllMatches()).toBe(false);
    expect(editor.state.doc.textContent).toBe('cat cat');
  });

  it('keeps the replace row on a repeated Ctrl+F but opens plain search after closing', () => {
    jest.useFakeTimers();
    const bar = createSearchReplaceBar({ editor, t });
    document.body.append(bar.el);
    const replaceRow = (): HTMLElement | null | undefined =>
      bar.el.querySelector('input[aria-label="replacePlaceholder"]')?.parentElement;
    editor.commands.openSearchReplace();
    expect(replaceRow()?.style.display).toBe('flex');
    editor.commands.openSearch();
    expect(replaceRow()?.style.display).toBe('flex');
    editor.commands.closeSearch();
    editor.commands.openSearch();
    expect(replaceRow()?.style.display).toBe('none');
    editor.commands.openSearchReplace();
    expect(replaceRow()?.style.display).toBe('flex');
    bar.destroy();
  });

  it('returns focus to the search bar after an insertText source replacement', () => {
    const original = Object.getOwnPropertyDescriptor(document, 'execCommand');
    const { controller } = makeController();
    controller.switchTo('source');
    controller.setSourceText('cat cat');
    const textarea = controller.getTextarea();
    if (!textarea) throw new Error('Missing source textarea');
    Object.defineProperty(document, 'execCommand', { configurable: true, value: (_c: string, _u: boolean, text: string) => {
      textarea.setRangeText(text);
      textarea.dispatchEvent(new Event('input'));
      return true;
    } });
    const searchInput = document.createElement('input');
    document.body.append(searchInput);
    try {
      editor.commands.setSearchTerm('cat');
      editor.commands.setReplaceTerm('dog');
      searchInput.focus();
      editor.commands.replaceCurrentMatch();
      expect(textarea.value).toBe('dog cat');
      expect(document.activeElement).toBe(searchInput);
    } finally {
      if (original) Object.defineProperty(document, 'execCommand', original);
      else Reflect.deleteProperty(document, 'execCommand');
      controller.destroy();
    }
  });

  function makeController() {
    const onSourceSave = jest.fn();
    const controller = createSourceModeController({ editor, contentEl: document.body, t,
      getFrontmatter: () => null, setFrontmatter: () => {}, onModeApplied: () => {},
      onSourceSave, persistMode: false });
    return { controller, onSourceSave };
  }

  it('retains search on source entry, highlights, saves replacements and syncs back', () => {
    const { controller, onSourceSave } = makeController();
    editor.commands.openSearchReplace();
    editor.commands.setSearchTerm('cat');
    controller.switchTo('source');
    const textarea = controller.getTextarea();
    if (!textarea) throw new Error('Missing source textarea');
    expect(editor.storage.searchReplace.searchTerm).toBe('cat');
    expect(editor.storage.searchReplace.results).toHaveLength(2);
    expect(document.querySelectorAll('mark[data-am-source-search]')).toHaveLength(2);
    editor.commands.setReplaceTerm('dog');
    editor.commands.replaceCurrentMatch();
    expect(textarea.value).toContain('dog cat');
    expect(onSourceSave).toHaveBeenLastCalledWith(textarea.value);
    editor.commands.goToNextMatch();
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledWith({block: 'center'});
    editor.commands.replaceAllMatches();
    expect(textarea.value).toContain('dog dog');
    expect(onSourceSave).toHaveBeenLastCalledWith(textarea.value);
    textarea.value = 'cat cat cat';
    textarea.dispatchEvent(new Event('input'));
    expect(editor.storage.searchReplace.results).toHaveLength(3);
    expect(document.querySelectorAll('mark[data-am-source-search]')).toHaveLength(3);
    controller.switchTo('wysiwyg');
    expect(editor.state.doc.textContent).toBe('cat cat cat');
    expect(editor.storage.searchReplace.textTarget).toBeNull();
    expect(editor.storage.searchReplace.results).toHaveLength(3);
    controller.destroy();
  });

  it('detaches and restores the source target across review/readonly modes', () => {
    const { controller } = makeController();
    controller.switchTo('source');
    controller.setSourceText('cat\ncat');
    editor.commands.setSearchTerm('cat');
    controller.detachStandaloneUi();
    expect(editor.storage.searchReplace.textTarget).toBeNull();
    controller.attachStandaloneUi();
    expect(editor.storage.searchReplace.textTarget).not.toBeNull();
    expect(document.querySelectorAll('mark[data-am-source-search]')).toHaveLength(2);
    controller.switchTo('review');
    expect(editor.storage.searchReplace.textTarget).toBeNull();
    controller.switchTo('readonly');
    expect(editor.storage.searchReplace.textTarget).toBeNull();
    controller.switchTo('wysiwyg');
    expect(editor.storage.searchReplace.textTarget).toBeNull();
    controller.destroy();
  });

  it('hides replacement UI, retains the open bar across modes and focuses the source selection on close', () => {
    jest.useFakeTimers();
    const { controller } = makeController();
    const bar = createSearchReplaceBar({ editor, t });
    document.body.append(bar.el);
    editor.commands.setSearchTerm('cat');
    editor.commands.openSearchReplace();
    controller.switchTo('source');
    expect(bar.el.style.display).toBe('flex');
    expect(editor.storage.searchReplace.isOpen).toBe(true);
    const input = bar.el.querySelector('input');
    expect(input?.value).toBe('cat');
    controller.switchTo('review');
    editor.commands.setSearchReplaceDisabled(true);
    expect(bar.el.querySelector('button[aria-label="replace"]')?.hasAttribute('hidden')).toBe(true);
    expect(bar.el.querySelector('input[aria-label="replacePlaceholder"]')?.parentElement?.style.display).toBe('none');
    controller.switchTo('source');
    editor.commands.setSearchReplaceDisabled(false);
    editor.commands.goToNextMatch();
    input?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    expect(document.activeElement).toBe(controller.getTextarea());
    expect(controller.getTextarea()?.selectionStart).toBeGreaterThan(0);
    expect(bar.el.style.display).toBe('none');
    bar.destroy();
    controller.destroy();
  });

  it('uses source selection when opened and refocuses an already open search bar', () => {
    jest.useFakeTimers();
    const { controller } = makeController();
    controller.switchTo('source');
    controller.setSourceText('selected other');
    controller.getTextarea()?.setSelectionRange(0, 8);
    const bar = createSearchReplaceBar({editor, t});
    document.body.append(bar.el);
    editor.commands.openSearch();
    expect(editor.storage.searchReplace.searchTerm).toBe('selected');
    jest.advanceTimersByTime(60);
    expect(document.activeElement).toBe(bar.el.querySelector('input'));
    controller.getTextarea()?.focus();
    editor.commands.openSearch();
    jest.advanceTimersByTime(60);
    expect(document.activeElement).toBe(bar.el.querySelector('input'));
    bar.destroy();
    controller.destroy();
  });

  it('keeps the replacement row and typed term when search is reopened', () => {
    jest.useFakeTimers();
    const { controller } = makeController();
    const bar = createSearchReplaceBar({ editor, t });
    document.body.append(bar.el);
    editor.commands.openSearchReplace();
    editor.commands.setSearchTerm('cat');
    const input = bar.el.querySelector<HTMLInputElement>('input[aria-label="searchPlaceholder"]');
    if (!input) throw new Error('Missing search input');
    input.value = 'typed';
    input.dispatchEvent(new Event('input'));
    editor.commands.setTextSelection({ from: 1, to: 4 });
    editor.commands.openSearch();
    jest.advanceTimersByTime(60);
    expect(bar.el.querySelector<HTMLInputElement>('input[aria-label="replacePlaceholder"]')?.parentElement?.style.display).toBe('flex');
    expect(input.value).toBe('typed');
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(5);
    bar.destroy();
    controller.destroy();
  });

  it('opens search from an unrelated input and respects prevented/modified shortcuts', () => {
    const openSearch = jest.fn();
    const dispose = installGlobalShortcuts({t, openSearch,
      fileHandlers: {onDownload: () => {}, onImport: () => {}, onClear: () => {}},
      modeHandlers: {onToggleOutline: () => {}, onMerge: () => {}, onSwitchToWysiwyg: () => {}, onSwitchToSource: () => {}},
      modeState: {outlineOpen: false, inlineMergeOpen: false, sourceMode: false, reviewMode: false, readonlyMode: false},
      isHostReadOnly: () => false, isReadonlyNow: () => false,
      getFullMarkdown: () => '', liveRegion: document.createElement('div')});
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    for (const key of ['f', 'H']) {
      const event = new KeyboardEvent('keydown', {key, ctrlKey: true, bubbles: true, cancelable: true});
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(openSearch.mock.calls).toEqual([[false], [true]]);
    openSearch.mockClear();
    const prevented = new KeyboardEvent('keydown', {key: 'f', metaKey: true, bubbles: true, cancelable: true});
    prevented.preventDefault();
    input.dispatchEvent(prevented);
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'f', ctrlKey: true, shiftKey: true, bubbles: true}));
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'h', ctrlKey: true, altKey: true, bubbles: true}));
    expect(openSearch).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'f', metaKey: true, bubbles: true}));
    expect(openSearch).toHaveBeenCalledWith(false);
    dispose();
  });

  it('still runs file shortcuts whose keys the editor keymap already handled (preventDefault)', () => {
    const onSaveAsFile = jest.fn();
    const dispose = installGlobalShortcuts({t, openSearch: jest.fn(),
      fileHandlers: {onDownload: () => {}, onImport: () => {}, onClear: () => {}, onSaveAsFile},
      modeHandlers: {onToggleOutline: () => {}, onMerge: () => {}, onSwitchToWysiwyg: () => {}, onSwitchToSource: () => {}},
      modeState: {outlineOpen: false, inlineMergeOpen: false, sourceMode: false, reviewMode: false, readonlyMode: false},
      isHostReadOnly: () => false, isReadonlyNow: () => false,
      getFullMarkdown: () => '', liveRegion: document.createElement('div')});
    // 本文の Mod-Shift-s（取り消し線）keymap が先に preventDefault しても名前を付けて保存は動く。
    const event = new KeyboardEvent('keydown', {key: 'S', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true});
    event.preventDefault();
    document.body.dispatchEvent(event);
    expect(onSaveAsFile).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('keeps WYSIWYG search live while the bar is open and supports replacement', () => {
    const bar = createSearchReplaceBar({editor, t});
    document.body.append(bar.el);
    editor.commands.openSearchReplace();
    editor.commands.setSearchTerm('cat');
    editor.commands.setReplaceTerm('dog');
    editor.commands.replaceCurrentMatch();
    expect(editor.state.doc.textContent).toBe('dog cat');
    expect(editor.storage.searchReplace.results).toHaveLength(1);
    editor.commands.replaceAllMatches();
    expect(editor.state.doc.textContent).toBe('dog dog');
    editor.commands.setContent('<p>cat cat cat</p>');
    expect(editor.storage.searchReplace.results).toHaveLength(3);
    expect(bar.el.style.display).toBe('flex');
    bar.destroy();
  });

  it('rejects multiline/long source selections and splits multiline matches into marks', () => {
    const {controller} = makeController();
    controller.switchTo('source');
    controller.setSourceText('cat\ncat ' + 'x'.repeat(200));
    const textarea = controller.getTextarea();
    if (!textarea) throw new Error('Missing source textarea');
    textarea.setSelectionRange(0, 7);
    expect(editor.storage.searchReplace.textTarget?.getSelectedText()).toBe('');
    textarea.setSelectionRange(8, 208);
    expect(editor.storage.searchReplace.textTarget?.getSelectedText()).toBe('');
    editor.commands.setSearchTerm('cat\ncat');
    expect(editor.storage.searchReplace.results).toHaveLength(1);
    expect(document.querySelectorAll('mark[data-am-source-search="current"]')).toHaveLength(2);
    controller.destroy();
  });

});
