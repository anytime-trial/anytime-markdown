'use client';

import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';

import { useThemeMode } from '../providers';
import {
  BriefingAgent,
  BriefingPrimary,
  BriefingProcess,
  BriefingSecondary,
} from './components/Briefing';
import { Caravan } from './components/Caravan';
import { Colophon } from './components/Colophon';
import { CtaActions } from './components/CtaStrip';
import { Dispatch } from './components/Dispatch';
import { GithubTrending } from './components/GithubTrending';
import { Headline } from './components/Headline';
import { Masthead } from './components/Masthead';
import { PressDocsSection } from './components/PressDocsSection';
import { PressReports } from './components/PressReports';
import { ProgressRule } from './components/ProgressRule';
import { PullQuote } from './components/PullQuote';
import { SpotifyCharts } from './components/SpotifyCharts';
import { Ticker } from './components/Ticker';
import { TravelApp } from './components/TravelApp';
import { WeatherForecast } from './components/WeatherForecast';
import { bodoni, jetbrains, shippori, yujiBoku } from './fonts';
import styles from './press.module.css';

const FONT_CLASSES = `${bodoni.variable} ${shippori.variable} ${jetbrains.variable} ${yujiBoku.variable}`;

// 2 言語分のテンプレートを紙面の初期チャンクに含めないため、遅延読み込みする。
const MarkdownTemplatePreview = dynamic(
  () => import('./components/MarkdownTemplatePreview'),
  { ssr: false },
);

const MARKDOWN_PREVIEW_HEIGHT = 'clamp(300px, 42vh, 520px)';

export function PressBody() {
  const { themeMode } = useThemeMode();
  const tCta = useTranslations('press.cta');
  const tAgent = useTranslations('press.agent');
  return (
    <div className={`${styles.root} ${FONT_CLASSES}`} data-cp-mode={themeMode}>
      <ProgressRule />
      <Masthead />
      <Headline />
      <Caravan />
      <Dispatch />
      <BriefingProcess />
      <BriefingAgent
        subtitle="- セッション"
        embed={
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.agentShot} src="/images/agent_mapping.png" alt={tAgent('shotAlt')} />
        }
        embedActions={
          <CtaActions
            primaryLabel={tCta('vsCode')}
            secondaryLabel="GitHub"
            primaryHref="https://marketplace.visualstudio.com/items?itemName=anytime-trial.anytime-agent"
            secondaryHref="https://github.com/anytime-trial/anytime-agent"
            primaryExternal
          />
        }
      />
      <BriefingPrimary
        id="trail"
        view="activity"
        subtitle="- アクティビティ"
        trailKeys={['trail2', 'trail3', 'trail5', 'trail6']}
      />
      <BriefingPrimary
        view="message"
        subtitle="- メッセージ"
        trailKeys={['trail3', 'trail7']}
      />
      <BriefingPrimary
        view="model"
        subtitle="- モデル"
        trailKeys={['trail1', 'trail8', 'trail9', 'trail10', 'trail11']}
      />
      <BriefingSecondary
        embed={
          <div style={{ height: MARKDOWN_PREVIEW_HEIGHT, overflow: 'hidden' }}>
            <MarkdownTemplatePreview
              minHeight={MARKDOWN_PREVIEW_HEIGHT}
              showFrontmatter
            />
          </div>
        }
        embedActions={
          <CtaActions
            primaryLabel={tCta('onlineEditor')}
            secondaryLabel={tCta('vsCode')}
            tertiaryLabel={tCta('chrome')}
            primaryHref="/markdown"
            secondaryHref="https://marketplace.visualstudio.com/items?itemName=anytime-trial.anytime-markdown"
            tertiaryHref="https://chromewebstore.google.com/detail/anytime-markdown-editor/joebjfjekfmmcpboldblhgdbbmldfngh"
          />
        }
      />
      <PullQuote />
      <PressReports />
      <GithubTrending />
      <TravelApp />
      <SpotifyCharts />
      <PressDocsSection />
      <WeatherForecast />
      <Ticker />
      <Colophon />
    </div>
  );
}
