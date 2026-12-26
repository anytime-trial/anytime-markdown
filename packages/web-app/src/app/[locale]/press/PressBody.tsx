'use client';

import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';

import { useThemeMode } from '../providers';
import type { RoadmapEntry } from './components/Briefing';
import {
  BriefingAgent,
  BriefingPrimary,
  BriefingProcess,
  BriefingRoadmap,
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

const TrailViewerEmbed = dynamic(
  () =>
    import('../trail/components/TrailViewer').then((m) => ({
      default: m.TrailViewer,
    })),
  { ssr: false },
);

const MarkdownViewerEmbed = dynamic(
  () => import('../components/MarkdownViewer'),
  { ssr: false },
);

const MARKDOWN_PREVIEW_HEIGHT = 'clamp(300px, 42vh, 520px)';

/**
 * ロードマップ項目の実装状況。実装が進んだら status を更新する（最終突合: 2026-08-03）。
 * partial は「説明文の主要機能の一部のみ稼働」を指す。
 * - trail16: 衝突検知（airspace クレーム台帳）と Section Lock は稼働。事前申告制の飛行計画は
 *   未着手だが、原案要素（file_locks / worktree_registry / 自動 WorktreeAllocator・Locking・
 *   Priority Control）は 2026-08-02 に棄却済みで、実装予定として残っているわけではない
 * - trail17: Kill Switch の手動 / 自動発動（ループ検知 10 連続）・セーフポイント・非破壊
 *   ロールバックは稼働（Phase 5 S1〜S5・実機受入合格）。ODD 逸脱と自己診断失敗を条件とする
 *   MRM 自律発動と管制通知は Phase 7 で未実装（trail-aircraft-requirements.ja.md §3.4）
 * - trail18: 型シグネチャ・テスト規約・pre-commit フック・ランタイム監視（Pre-write Snapshot
 *   と書込後のノード / エッジ差分検査）は稼働。テスト時の本番 DB 書込ガードが部分実装
 * - trail20: ODD 境界解決・カバレッジゲート（shadow mode）・接地判断の並走記録は稼働だが、
 *   説明文の主機能である ODD 内の自律承認が未着手のため planned に据え置く
 * - trail27〜29: ロードマップにありながら未掲載だった要件を製品価値の粒度でまとめたもの。
 *   trail27 は「未実装の時間軸要件」の Trace Waterfall / Sequence Numbering / Particle
 *   Animation と組み合わせ要件の Runtime Hotspot / Static-Runtime Drift Detection、
 *   trail28 は機体側 §3.3 Self-Diagnostics、trail29 は Phase 未割当の Architectural Drift
 *   Detection と組み合わせ要件の Architectural Alignment with Runtime Verification に対応する
 */
const ROADMAP_ENTRIES: readonly RoadmapEntry[] = [
  { key: 'trail14', status: 'planned' },
  { key: 'trail15', status: 'shipped' },
  { key: 'trail16', status: 'partial' },
  { key: 'trail17', status: 'partial' },
  { key: 'trail18', status: 'partial' },
  { key: 'trail19', status: 'planned' },
  { key: 'trail20', status: 'planned' },
  { key: 'trail21', status: 'planned' },
  { key: 'trail22', status: 'shipped' },
  { key: 'trail23', status: 'shipped' },
  { key: 'trail24', status: 'shipped' },
  { key: 'trail25', status: 'planned' },
  { key: 'trail26', status: 'planned' },
  { key: 'trail27', status: 'planned' },
  { key: 'trail28', status: 'planned' },
  { key: 'trail29', status: 'planned' },
];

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
            secondaryHref="https://github.com/anytime-trial/anytime-markdown/tree/master/packages/vscode-agent-extension"
            primaryExternal
          />
        }
      />
      <BriefingPrimary
        subtitle="- アクティビティ"
        captionKey="trailActivityCaption"
        trailKeys={['trail2', 'trail3', 'trail5', 'trail6']}
        embed={<TrailViewerEmbed containerHeight="clamp(400px, 62vh, 760px)" />}
        embedActions={
          <CtaActions
            primaryLabel={tCta('openViewer')}
            secondaryLabel={tCta('vsCode')}
            primaryHref="/trail"
            secondaryHref="https://marketplace.visualstudio.com/items?itemName=anytime-trial.anytime-trail"
          />
        }
      />
      <BriefingPrimary
        subtitle="- メッセージ"
        captionKey="trailMessageCaption"
        trailKeys={['trail3', 'trail7']}
        embed={<TrailViewerEmbed containerHeight="clamp(400px, 62vh, 760px)" initialTab={1} />}
        embedActions={
          <CtaActions
            primaryLabel={tCta('openViewer')}
            secondaryLabel={tCta('vsCode')}
            primaryHref="/trail?tab=1"
            secondaryHref="https://marketplace.visualstudio.com/items?itemName=anytime-trial.anytime-trail"
          />
        }
      />
      <BriefingPrimary
        subtitle="- モデル"
        captionKey="trailModelCaption"
        trailKeys={['trail1', 'trail8', 'trail9', 'trail10', 'trail11']}
        embed={<TrailViewerEmbed containerHeight="clamp(400px, 62vh, 760px)" initialTab={4} initialC4Level={2} />}
        embedActions={
          <CtaActions
            primaryLabel={tCta('openViewer')}
            secondaryLabel={tCta('vsCode')}
            primaryHref="/trail?tab=4&c4level=2"
            secondaryHref="https://marketplace.visualstudio.com/items?itemName=anytime-trial.anytime-trail"
          />
        }
      />
      <BriefingRoadmap subtitle="- 将来対応" entries={ROADMAP_ENTRIES} />
      <BriefingSecondary
        embed={
          <div style={{ height: MARKDOWN_PREVIEW_HEIGHT, overflow: 'hidden' }}>
            <MarkdownViewerEmbed
              docKey="docs/markdownAll/markdownAll.ja.md"
              docKeyByLocale={{ en: 'docs/markdownAll/markdownAll.en.md' }}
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
