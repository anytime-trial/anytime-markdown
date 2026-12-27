'use client';

// barrel ではなく用途別の公開 subpath を使う（barrel は appLowlight 等まで再エクスポートするため、
// 設定 1 つのためにエディタ全体のモジュールグラフを起動してしまう）。
import { createMarkdownT } from '@anytime-markdown/markdown-editor/i18n/translator';
import { DEFAULT_SETTINGS } from '@anytime-markdown/markdown-editor/settings';
import type { MeasurePreset } from '@anytime-markdown/markdown-editor/utils/measure-preset';
import { Box, CircularProgress } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import dynamic from 'next/dynamic';
import { createContext, useContext, useMemo } from 'react';

import { useLocaleSwitch } from '../LocaleProvider';
import { usePreset, useThemeMode } from '../providers';
import { EmbedProvidersBoundary } from '../providers/EmbedProvidersBoundary';
import StaticMarkdownHtml from './StaticMarkdownHtml';

/**
 * サーバ生成の本文 HTML を、対話ビューアが立ち上がるまでの表示として配る。
 *
 * context を経由するのは、`next/dynamic` の `loading` がモジュールスコープで固定され、
 * 呼び出し側から props を渡せないため。ここを spinner のままにすると、チャンク取得の間だけ
 * 一度描画した本文がスピナーへ差し替わる（内容が消えて見える）。
 */
const StaticBodyContext = createContext<string | null>(null);

/**
 * サーバ生成の本文があればそれを、無ければスピナーを出す。
 * 本文取得中とチャンク取得中で静的本文を表示し続けるため、MarkdownViewer と同じ表示にする。
 */
const ViewerLoading = () => {
  const staticHtml = useContext(StaticBodyContext);
  if (staticHtml) return <StaticMarkdownHtml html={staticHtml} />;
  return (
    <Box
      sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}
      role="status"
      aria-busy="true"
      data-state="loading"
    >
      <CircularProgress aria-label="Loading viewer" />
    </Box>
  );
};

// 脱React G4: vanilla orchestrator（rich codeblock 注入版）へ一本化
const VanillaRichMarkdownEditor = dynamic(() => import('./VanillaRichMarkdownEditor'), {
  ssr: false,
  loading: ViewerLoading,
});

// read-only・最小（chromeless）表示用の Web Component ラッパ（minimal 指定時に使用）。
const VanillaMarkdownView = dynamic(() => import('./VanillaMarkdownView'), {
  ssr: false,
  loading: ViewerLoading,
});

interface MarkdownContentViewProps {
  content: string;
  contentKey?: string | number;
  untrustedContent: boolean;
  minHeight?: string;
  editorHeight?: number;
  noScroll?: boolean;
  showFrontmatter?: boolean;
  minimal?: boolean;
  measure?: MeasurePreset;
  staticHtml?: string;
}

export default function MarkdownContentView({
  content,
  contentKey,
  untrustedContent,
  minHeight = '60vh',
  editorHeight,
  noScroll,
  showFrontmatter,
  minimal,
  measure,
  staticHtml,
}: Readonly<MarkdownContentViewProps>) {
  const { themeMode, setThemeMode } = useThemeMode();
  const { presetName, setPresetName } = usePreset();
  const { locale, setLocale } = useLocaleSwitch();
  const muiTheme = useTheme();
  const isBelowMd = useMediaQuery(muiTheme.breakpoints.down('md'));
  const vanillaT = useMemo(() => createMarkdownT('MarkdownEditor', locale), [locale]);
  // measure（本文カラム幅）指定時のみ settings を上書きする。安定参照のため memo 化し
  // mount の不要な再適用を防ぐ（未指定時は undefined＝既定 standard）。
  const editorSettings = useMemo(
    () => (measure ? { ...DEFAULT_SETTINGS, measure } : undefined),
    [measure],
  );

  // minimal 時は read-only・chromeless の `<anytime-markdown-view>` 経由（report 記事等）。
  const EditorComponent = minimal ? VanillaMarkdownView : VanillaRichMarkdownEditor;

  return (
    <StaticBodyContext.Provider value={staticHtml ?? null}>
      {/* data-state: design.md 11.3 の状態属性。信頼境界属性は本文ノード側に付ける（untrustedContent） */}
      <Box sx={{ minHeight, overflow: 'hidden' }} data-state="idle">
        <EmbedProvidersBoundary>
          {/* 脱React G4: bottomOffset は vanilla 未対応（fixedEditorHeight で代替）。 */}
          <EditorComponent
            untrustedContent={untrustedContent}
            key={contentKey}
            t={vanillaT}
            locale={locale}
            initialContent={content}
            readOnly
            hideStatusBar
            noScroll={noScroll}
            settings={editorSettings}
            fixedEditorHeight={editorHeight}
            initialFontSize={isBelowMd ? 14 : undefined}
            defaultBlockAlign="left"
            themeMode={themeMode}
            onThemeModeChange={setThemeMode}
            presetName={presetName}
            onPresetChange={setPresetName}
            onLocaleChange={setLocale}
            showFrontmatter={showFrontmatter}
          />
        </EmbedProvidersBoundary>
      </Box>
    </StaticBodyContext.Provider>
  );
}
