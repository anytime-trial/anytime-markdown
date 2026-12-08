import { type CommandProps, type Editor,Extension } from "@anytime-markdown/markdown-core";
import type { Node as PMNode } from "@anytime-markdown/markdown-pm/model";
import { Plugin, PluginKey } from "@anytime-markdown/markdown-pm/state";
import { Decoration, DecorationSet } from "@anytime-markdown/markdown-pm/view";

export interface TextSearchTarget {
  getText(): string;
  getSelectedText(): string;
  replaceRanges(ranges: readonly { from: number; to: number }[], replacement: string): void;
  render(results: readonly { from: number; to: number }[], currentIndex: number, scroll: boolean): void;
  focus(): void;
}

export interface SearchReplaceStorage {
  textTarget: TextSearchTarget | null;
  replaceDisabled: boolean;
  searchTerm: string;
  replaceTerm: string;
  results: { from: number; to: number }[];
  currentIndex: number;
  caseSensitive: boolean;
  wholeWord: boolean;
  useRegex: boolean;
  isOpen: boolean;
  showReplace: boolean;
  onSearchStateChange?: (openRequested?: boolean) => void;
}

const searchReplacePluginKey = new PluginKey("searchReplace");

/** Detect ReDoS-prone patterns using linear-time string scan:
 * - nested quantifiers: (a+)+, (a*)+, (a+)*, (a{2,})+
 * - quantified groups with alternation: (a|b)+ where branches may overlap
 * - star/plus after optional groups: (a?)+ , (a?b*)+ */
/** Track per-group state for ReDoS detection */
interface GroupState {
  hasQuantifier: boolean;
  hasAlternation: boolean;
  hasOptional: boolean;
}

const QUANTIFIER_CHARS = new Set(["+", "*", "{"]);

function initGroupState(): GroupState {
  return { hasQuantifier: false, hasAlternation: false, hasOptional: false };
}

function isRiskyGroup(g: GroupState): boolean {
  return g.hasQuantifier || g.hasAlternation || g.hasOptional;
}

function updateGroupState(g: GroupState, c: string): void {
  if (c === "+" || c === "*" || c === "}") g.hasQuantifier = true;
  else if (c === "|") g.hasAlternation = true;
  else if (c === "?") g.hasOptional = true;
}

export function isRedosRisk(pattern: string): boolean {
  let depth = 0;
  let group = initGroupState();
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") { i++; continue; }
    if (c === "(") {
      depth++;
      group = initGroupState();
    } else if (c === ")") {
      depth--;
      const next = pattern[i + 1];
      if (next && QUANTIFIER_CHARS.has(next) && isRiskyGroup(group)) return true;
    } else if (depth > 0) {
      updateGroupState(group, c);
    }
  }
  return false;
}

/** Escape all regex special characters so the string matches literally. */
export function escapeRegExp(s: string): string {
  return s.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/** Maximum allowed pattern length to prevent excessive backtracking. */
const MAX_PATTERN_LENGTH = 1000;

function getRegex(storage: SearchReplaceStorage): RegExp | null {
  const { searchTerm, caseSensitive, wholeWord, useRegex } = storage;
  if (!searchTerm || searchTerm.length > MAX_PATTERN_LENGTH) return null;

  try {
    const flags = caseSensitive ? "g" : "gi";
    let pattern: string;
    if (useRegex) {
      if (isRedosRisk(searchTerm)) return null;
      pattern = searchTerm;
    } else {
      // All special regex characters are escaped; the resulting pattern is
      // a literal string match and cannot cause polynomial backtracking.
      pattern = escapeRegExp(searchTerm);
    }
    if (wholeWord && !useRegex) {
      pattern = String.raw`\b${pattern}\b`;
    }
    return new RegExp(pattern, flags);
  } catch (error) {
    console.warn("[searchReplaceExtension:getRegex] pattern のコンパイルに失敗しました", error);
    return null;
  }
}

const MAX_MATCH_ITERATIONS = 10000;

/** Search raw text using UTF-16 offsets without changing the caller's regex. */
export function findTextMatches(text: string, regex: RegExp): { from: number; to: number }[] {
  const flags = regex.flags + (regex.flags.includes("g") ? "" : "g") + (regex.flags.includes("m") ? "" : "m");
  const matcher = new RegExp(regex.source, flags);
  const results: { from: number; to: number }[] = [];
  let match: RegExpExecArray | null;
  while (results.length < MAX_MATCH_ITERATIONS && (match = matcher.exec(text)) !== null) {
    if (match[0].length === 0) break;
    results.push({ from: match.index, to: match.index + match[0].length });
  }
  return results;
}

function findMatches(
  doc: PMNode,
  regex: RegExp,
): { from: number; to: number }[] {
  const results: { from: number; to: number }[] = [];
  let iterations = 0;
  doc.descendants((node, pos) => {
    if (iterations >= MAX_MATCH_ITERATIONS) return false;
    if (!node.isText || !node.text) return;
    const text = node.text;
    let match: RegExpExecArray | null;
    regex.lastIndex = 0;
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) break;
      if (++iterations > MAX_MATCH_ITERATIONS) break;
      results.push({ from: pos + match.index, to: pos + match.index + match[0].length });
    }
  });
  return results;
}


export const SearchReplaceExtension = Extension.create<Record<string, never>, SearchReplaceStorage>({
  name: "searchReplace",

  addStorage() {
    return {
      textTarget: null,
      replaceDisabled: false,
      searchTerm: "",
      replaceTerm: "",
      results: [],
      currentIndex: 0,
      caseSensitive: false,
      wholeWord: false,
      useRegex: false,
      isOpen: false,
      showReplace: false,
      onSearchStateChange: undefined,
    };
  },

  addCommands() {
    return {
      setSearchTextTarget: (target: TextSearchTarget | null) => ({ tr }: CommandProps) => {
        // 検索を伴わない no-op 経路では CommandManager の空 tr dispatch も止める
        // （source の毎キー入力・モード切替で非表示の PM を更新しない）。
        if (this.storage.textTarget === target) {
          tr.setMeta("preventDispatch", true);
          return true;
        }
        this.storage.textTarget?.render([], 0, false);
        this.storage.textTarget = target;
        this.storage.currentIndex = 0;
        if (!this.storage.searchTerm && this.storage.results.length === 0) {
          tr.setMeta("preventDispatch", true);
          return true;
        }
        updateSearchResults(this.editor, false);
        return true;
      },
      setSearchReplaceDisabled: (disabled: boolean) => () => {
        this.storage.replaceDisabled = disabled;
        if (disabled) this.storage.showReplace = false;
        this.storage.onSearchStateChange?.();
        return true;
      },
      refreshSearch: () => ({ tr }: CommandProps) => {
        if (!this.storage.searchTerm && this.storage.results.length === 0) {
          tr.setMeta("preventDispatch", true);
          return true;
        }
        updateSearchResults(this.editor, false);
        return true;
      },
      setSearchTerm:
        (term: string) =>
        () => {
          this.storage.searchTerm = term;
          this.storage.currentIndex = 0;
          updateSearchResults(this.editor);
          return true;
        },
      setReplaceTerm:
        (term: string) =>
        () => {
          this.storage.replaceTerm = term;
          return true;
        },
      toggleCaseSensitive:
        () =>
        () => {
          this.storage.caseSensitive = !this.storage.caseSensitive;
          this.storage.currentIndex = 0;
          updateSearchResults(this.editor);
          return true;
        },
      toggleWholeWord:
        () =>
        () => {
          this.storage.wholeWord = !this.storage.wholeWord;
          this.storage.currentIndex = 0;
          updateSearchResults(this.editor);
          return true;
        },
      toggleUseRegex:
        () =>
        () => {
          this.storage.useRegex = !this.storage.useRegex;
          this.storage.currentIndex = 0;
          updateSearchResults(this.editor);
          return true;
        },
      goToNextMatch:
        () =>
        () => {
          const s = this.storage;
          if (s.results.length === 0) return false;
          s.currentIndex = (s.currentIndex + 1) % s.results.length;
          if (!s.textTarget) scrollToMatch(this.editor);
          updateDecorations(this.editor, true);
          return true;
        },
      goToPrevMatch:
        () =>
        () => {
          const s = this.storage;
          if (s.results.length === 0) return false;
          s.currentIndex =
            (s.currentIndex - 1 + s.results.length) % s.results.length;
          if (!s.textTarget) scrollToMatch(this.editor);
          updateDecorations(this.editor, true);
          return true;
        },
      replaceCurrentMatch:
        () =>
        ({ tr, dispatch }: CommandProps) => {
          const s = this.storage;
          if (s.results.length === 0) return false;
          if (s.replaceDisabled) return false;
          const match = s.results[s.currentIndex];
          if (!match) return false;

          if (s.textTarget) {
            s.textTarget.replaceRanges([match], s.replaceTerm);
            updateSearchResults(this.editor);
            return true;
          }
          if (dispatch) tr.insertText(s.replaceTerm, match.from, match.to);
          return true;
        },
      replaceAllMatches:
        () =>
        ({ tr, dispatch }: CommandProps) => {
          const s = this.storage;
          if (s.results.length === 0) return false;

          if (s.replaceDisabled) return false;
          if (s.textTarget) {
            s.textTarget.replaceRanges(s.results, s.replaceTerm);
            updateSearchResults(this.editor);
            return true;
          }
          if (dispatch) {
            // 後ろから置換して位置のずれを回避。dispatch は CommandManager に委ねる。
            for (let i = s.results.length - 1; i >= 0; i--) {
              const match = s.results[i];
              tr.insertText(s.replaceTerm, match.from, match.to);
            }
          }
          return true;
        },
      openSearch:
        () =>
        () => {
          // 表示中の再押下では置換行を畳まない。閉じた状態から開くときだけ検索のみへ戻す。
          if (!this.storage.isOpen) this.storage.showReplace = false;
          this.storage.isOpen = true;
          this.storage.onSearchStateChange?.(true);
          return true;
        },
      openSearchReplace:
        () =>
        () => {
          this.storage.isOpen = true;
          this.storage.showReplace = !this.storage.replaceDisabled;
          this.storage.onSearchStateChange?.(true);
          return true;
        },
      closeSearch:
        () =>
        () => {
          const s = this.storage;
          s.isOpen = false;
          s.searchTerm = "";
          s.replaceTerm = "";
          s.results = [];
          s.currentIndex = 0;
          s.onSearchStateChange?.();
          updateDecorations(this.editor);
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-f": () => {
        this.editor.commands.openSearch();
        return true;
      },
      "Mod-h": () => {
        this.editor.commands.openSearchReplace();
        return true;
      },
      Escape: () => {
        const s = this.storage;
        if (s.searchTerm || s.replaceTerm) {
          this.editor.commands.closeSearch();
          return true;
        }
        return false;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: searchReplacePluginKey,
        state: {
          init() {
            return DecorationSet.empty;
          },
          apply(tr, oldDecorations) {
            const meta = tr.getMeta(searchReplacePluginKey);
            if (meta) return meta;
            if (tr.docChanged) {
              return oldDecorations.map(tr.mapping, tr.doc);
            }
            return oldDecorations;
          },
        },
        props: {
          decorations(state) {
            return searchReplacePluginKey.getState(state);
          },
        },
        view: () => {
          return {
            update: (view, prevState) => {
              const storage = this.storage;
              if (storage.textTarget || !storage.searchTerm) return;
              if (view.state.doc.eq(prevState.doc)) return;
              const regex = getRegex(storage);
              if (!regex) return;
              const newResults = findMatches(view.state.doc, regex);
              storage.results = newResults;
              if (storage.currentIndex >= newResults.length) {
                storage.currentIndex = 0;
              }
              // doc 変更でマッチ位置が変わったため装飾を再構築する。
              // updateDecorations は setMeta のみの tr を dispatch するため docChanged=false となり、
              // 次の update は doc.eq ガード（上）で早期 return し無限ループにならない。
              updateDecorations(this.editor);
            },
          };
        },
      }),
    ];
  },
});

function updateSearchResults(editor: Editor, scroll = true) {
  const storage = editor.storage.searchReplace;
  const regex = getRegex(storage);
  if (!regex) {
    storage.results = [];
    storage.currentIndex = 0;
    updateDecorations(editor);
    return;
  }
  storage.results = storage.textTarget
    ? findTextMatches(storage.textTarget.getText(), regex)
    : findMatches(editor.state.doc, regex);
  if (storage.currentIndex >= storage.results.length) {
    storage.currentIndex = 0;
  }
  if (scroll && !storage.textTarget) scrollToMatch(editor);
  updateDecorations(editor, scroll);
}

function updateDecorations(editor: Editor, scroll = false) {
  const storage = editor.storage.searchReplace;
  const decorations: Decoration[] = [];

  storage.textTarget?.render(storage.results, storage.currentIndex, scroll);
  const results = storage.textTarget ? [] : storage.results;
  results.forEach((match, i) => {
    const className =
      i === storage.currentIndex ? "search-match-current" : "search-match";
    decorations.push(
      Decoration.inline(match.from, match.to, { class: className }),
    );
  });

  const decoSet = DecorationSet.create(editor.state.doc, decorations);
  const tr = editor.state.tr.setMeta(searchReplacePluginKey, decoSet);
  editor.view.dispatch(tr);
  storage.onSearchStateChange?.();
}

function scrollToMatch(editor: Editor) {
  const storage = editor.storage.searchReplace;
  if (storage.results.length === 0) return;
  const match = storage.results[storage.currentIndex];
  if (!match) return;

  try {
    const domAtPos = editor.view.domAtPos(match.from);
    const node =
      domAtPos.node instanceof HTMLElement
        ? domAtPos.node
        : domAtPos.node.parentElement;
    node?.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (error) {
    console.warn(`[searchReplaceExtension:scrollToMatch] pos=${match.from} の domAtPos/scrollIntoView に失敗しました`, error);
  }
}

declare module "@anytime-markdown/markdown-core" {
  interface Commands<ReturnType> {
    searchReplace: {
      setSearchTextTarget: (target: TextSearchTarget | null) => ReturnType;
      setSearchReplaceDisabled: (disabled: boolean) => ReturnType;
      refreshSearch: () => ReturnType;
      setSearchTerm: (term: string) => ReturnType;
      setReplaceTerm: (term: string) => ReturnType;
      toggleCaseSensitive: () => ReturnType;
      toggleWholeWord: () => ReturnType;
      toggleUseRegex: () => ReturnType;
      goToNextMatch: () => ReturnType;
      goToPrevMatch: () => ReturnType;
      replaceCurrentMatch: () => ReturnType;
      replaceAllMatches: () => ReturnType;
      openSearch: () => ReturnType;
      openSearchReplace: () => ReturnType;
      closeSearch: () => ReturnType;
    };
  }
  interface Storage {
    searchReplace: SearchReplaceStorage;
  }
}
