/**
 * emergencyPanel — Phase 5 S5。フローティング Kill Switch 表示（FAB）+ EmergencyPanel。
 *
 * 設計の要点（要件書 §17.1 / §17.2）:
 *   - **表示専用**。発動・解除・ロールバックの操作は置かない。オン・オフは遮断フックを配る
 *     Agent 拡張のコマンド、ロールバックは Trail 拡張のコマンドだけが行う（遮断しない側から
 *     停止できると「停止したのに遮断されない」状態が起き得るため）。
 *   - FAB は 3 状態（平常 / 発動中 / 状態不明）を**常時**提示する。状態不明を平常と同じ顔に
 *     しない（サーバー障害を「止まっていない」と誤読させない）。
 *   - 状態スタイルは data-status 属性 + 注入スタイルシートで表現し、色はテーマトークンから
 *     取る（ダーク / ライト両対応）。
 */
import { createFocusTrap } from '@anytime-markdown/ui-core';

import type { VanillaViewHandle } from '../shared/vanillaIsland';
import type { EmergencyEventDto, EmergencyViewState, SafePointDto } from '../data/emergencyStore';
import type { TrailThemeTokens } from '../theme/designTokens';

export interface EmergencyPanelProps {
  readonly isDark: boolean;
  readonly tokens: TrailThemeTokens;
  readonly t: (key: string) => string;
  readonly state: EmergencyViewState;
  readonly fetchSafePoints: () => Promise<readonly SafePointDto[]>;
  /** 緊急イベント（理由はサーバーが log.md から突き合わせ済み）。パネルを開いたときに 1 回取る。 */
  readonly fetchEmergencyEvents: () => Promise<readonly EmergencyEventDto[]>;
}

const STYLE_ID = 'am-emergency-panel-style';

function shortSha(commitHash: string): string {
  return commitHash.slice(0, 8);
}

/**
 * スタイルは 1 度だけ注入する。位置・状態色はここが正本で、要素側へインラインで置かない
 * （インラインは注入スタイルを上書きして状態表現を壊す）。
 */
function ensureStyle(doc: Document, tokens: TrailThemeTokens): void {
  const existing = doc.getElementById(STYLE_ID);
  if (existing) existing.remove();
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  const c = tokens.colors;
  style.textContent = `
[data-am-emergency-root] { position: relative; }
[data-am-emergency-fab] {
  position: fixed; right: 24px; bottom: 24px; z-index: 1300;
  display: inline-flex; align-items: center; gap: 8px;
  padding: 10px 16px; border-radius: 24px; cursor: pointer;
  font-size: 13px; font-weight: 600; line-height: 1.2;
  border: 1px solid ${c.border};
  box-shadow: 0 2px 8px rgba(0,0,0,0.28);
}
[data-am-emergency-fab][data-status="inactive"] {
  background: ${c.charcoal}; color: ${c.textSecondary};
}
[data-am-emergency-fab][data-status="active"] {
  background: ${c.error}; color: #FFFFFF; border-color: ${c.error};
}
[data-am-emergency-fab][data-status="unknown"] {
  background: ${c.warningBg}; color: ${c.warning}; border-color: ${c.warning};
  border-style: dashed;
}
[data-am-emergency-dot] { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
[data-am-emergency-backdrop] {
  position: fixed; inset: 0; z-index: 1400; background: rgba(0,0,0,0.5);
  display: flex; align-items: center; justify-content: center;
}
[data-am-emergency-panel] {
  width: min(560px, 92vw); max-height: 82vh; overflow-y: auto;
  background: ${c.charcoal}; color: ${c.textPrimary};
  border: 1px solid ${c.border}; border-radius: 8px; padding: 20px;
}
[data-am-emergency-panel] h2 { margin: 0 0 12px; font-size: 16px; }
[data-am-emergency-panel] h3 { margin: 20px 0 8px; font-size: 13px; color: ${c.textSecondary}; }
[data-am-emergency-active-box] {
  background: ${c.errorBg}; border: 1px solid ${c.error}; border-radius: 6px;
  padding: 12px; margin-bottom: 12px; font-size: 13px;
}
[data-am-emergency-unknown-notice] {
  background: ${c.warningBg}; border: 1px solid ${c.warning}; border-radius: 6px;
  padding: 12px; margin-bottom: 12px; font-size: 13px; color: ${c.textPrimary};
}
[data-am-emergency-hint] { font-size: 12px; color: ${c.textSecondary}; margin: 0 0 12px; }
[data-am-emergency-actions] { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
[data-am-emergency-root] button {
  padding: 8px 14px; border-radius: 4px; font-size: 13px; cursor: pointer;
  border: 1px solid ${c.border}; background: ${c.sectionBg}; color: ${c.textPrimary};
}
[data-am-safe-points] { list-style: none; margin: 0; padding: 0; }
[data-am-safe-point] {
  margin-bottom: 6px; padding: 6px 10px; border-radius: 4px;
  background: ${c.sectionBg}; color: ${c.textPrimary};
  font-size: 12px; font-family: ui-monospace, monospace; overflow-wrap: anywhere;
}
[data-am-safe-points-empty], [data-am-emergency-events-empty] { font-size: 13px; color: ${c.textSecondary}; }
[data-am-emergency-events] { list-style: none; margin: 0; padding: 0; }
[data-am-emergency-event] {
  margin-bottom: 6px; padding: 6px 10px; border-radius: 4px;
  background: ${c.sectionBg}; color: ${c.textPrimary}; font-size: 12px; overflow-wrap: anywhere;
}
[data-am-emergency-event-meta] { font-family: ui-monospace, monospace; }
[data-am-emergency-event-reason] { display: block; margin-top: 2px; }
[data-am-emergency-reason-missing] {
  display: inline-flex; align-items: center; gap: 4px; margin-top: 4px;
  padding: 1px 8px; border-radius: 4px; font-weight: 600;
  background: ${c.warningBg}; color: ${c.warning}; border: 1px solid ${c.warning};
}
[data-am-emergency-events-hint] { font-size: 12px; color: ${c.textSecondary}; margin: 6px 0 0; }
`;
  doc.head.appendChild(style);
}

export function mountEmergencyPanel(
  container: HTMLElement,
  initialProps: EmergencyPanelProps,
): VanillaViewHandle<EmergencyPanelProps> {
  let props = initialProps;
  let destroyed = false;

  let panelOpen = false;
  let safePoints: readonly SafePointDto[] = [];
  let events: readonly EmergencyEventDto[] = [];
  /** セーフポイントと緊急イベントは同時に取る。どちらも取得済みかを 1 つで表す。 */
  let safePointsLoaded = false;

  // 再 render のたびに DOM を作り直すため、trap も張り直す。release を保持して二重付与を防ぐ。
  let releasePanelTrap: (() => void) | null = null;

  const doc = container.ownerDocument;
  ensureStyle(doc, props.tokens);

  const root = doc.createElement('div');
  root.setAttribute('data-am-emergency-root', '');
  container.appendChild(root);

  function statusLabel(status: EmergencyViewState['status']): string {
    return props.t(`emergency.status.${status}`);
  }

  async function openPanel(): Promise<void> {
    panelOpen = true;
    render();
    if (!safePointsLoaded) {
      [safePoints, events] = await Promise.all([props.fetchSafePoints(), props.fetchEmergencyEvents()]);
      safePointsLoaded = true;
      if (destroyed) return;
      render();
    }
  }

  function closePanel(): void {
    panelOpen = false;
    render();
  }

  function button(label: string, marker: string, onClick: () => void): HTMLButtonElement {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute(marker, '');
    b.addEventListener('click', onClick);
    return b;
  }

  function renderFab(): HTMLElement {
    const fab = doc.createElement('button');
    fab.type = 'button';
    fab.setAttribute('data-am-emergency-fab', '');
    fab.dataset['status'] = props.state.status;
    fab.setAttribute('aria-label', props.t('emergency.fab.label'));

    const dot = doc.createElement('span');
    dot.setAttribute('data-am-emergency-dot', '');
    fab.appendChild(dot);
    fab.appendChild(doc.createTextNode(statusLabel(props.state.status)));

    // 発動中は理由・発動者・時刻を hover でも読めるようにする（一目で「なぜ止まっているか」）
    if (props.state.status === 'active') {
      fab.title = `${props.state.reason ?? ''} (${props.state.triggeredBy ?? ''} / ${props.state.triggeredAt ?? ''})`;
    } else {
      fab.title = statusLabel(props.state.status);
    }
    fab.addEventListener('click', () => void openPanel());
    return fab;
  }

  function renderSafePoints(): HTMLElement {
    const wrap = doc.createElement('div');
    const heading = doc.createElement('h3');
    heading.textContent = props.t('emergency.safePoints.title');
    wrap.appendChild(heading);

    if (safePoints.length === 0) {
      const empty = doc.createElement('div');
      empty.setAttribute('data-am-safe-points-empty', '');
      empty.textContent = props.t('emergency.safePoints.empty');
      wrap.appendChild(empty);
      return wrap;
    }

    const list = doc.createElement('ul');
    list.setAttribute('data-am-safe-points', '');
    for (const p of safePoints) {
      const li = doc.createElement('li');
      li.setAttribute('data-am-safe-point', '');
      const detail = p.label || (p.source === 'stop_hook' ? props.t('emergency.safePoints.autoLabel') : '');
      li.textContent = `${p.createdAt}  ${shortSha(p.commitHash)}  ${p.branch}  ${detail}`;
      list.appendChild(li);
    }
    wrap.appendChild(list);
    return wrap;
  }

  /**
   * 理由の無い行は「理由未記入」を色・記号・文言の三重で目立たせる（spec 31.trail/24 §6.2）。
   * 手動の Rollback / Kill Switch は理由を聞かないため、log.md に書かれない限りここに残る。
   */
  function renderEventReason(e: EmergencyEventDto): HTMLElement {
    const reason = doc.createElement('span');
    reason.setAttribute('data-am-emergency-event-reason', '');
    if (e.reasonSource === null) {
      const missing = doc.createElement('span');
      missing.setAttribute('data-am-emergency-reason-missing', '');
      missing.textContent = `⚠ ${props.t('emergency.events.reasonMissing')}`;
      reason.appendChild(missing);
    } else {
      reason.textContent = e.reason;
      if (e.reasonSourcePath !== null) reason.title = e.reasonSourcePath;
    }
    return reason;
  }

  function renderEmergencyEvents(): HTMLElement {
    const wrap = doc.createElement('div');
    const heading = doc.createElement('h3');
    heading.textContent = props.t('emergency.events.title');
    wrap.appendChild(heading);

    if (events.length === 0) {
      const empty = doc.createElement('div');
      empty.setAttribute('data-am-emergency-events-empty', '');
      empty.textContent = props.t('emergency.events.empty');
      wrap.appendChild(empty);
      return wrap;
    }

    const list = doc.createElement('ul');
    list.setAttribute('data-am-emergency-events', '');
    for (const e of events) {
      const li = doc.createElement('li');
      li.setAttribute('data-am-emergency-event', '');
      const meta = doc.createElement('span');
      meta.setAttribute('data-am-emergency-event-meta', '');
      meta.textContent = `${e.occurredAt}  ${e.event}  ${e.actor}`;
      li.appendChild(meta);
      li.appendChild(renderEventReason(e));
      list.appendChild(li);
    }
    wrap.appendChild(list);

    if (events.some((e) => e.reasonSource === null)) {
      const hint = doc.createElement('p');
      hint.setAttribute('data-am-emergency-events-hint', '');
      hint.textContent = props.t('emergency.events.reasonHint');
      wrap.appendChild(hint);
    }
    return wrap;
  }

  function renderPanel(): HTMLElement {
    const backdrop = doc.createElement('div');
    backdrop.setAttribute('data-am-emergency-backdrop', '');

    const panel = doc.createElement('div');
    panel.setAttribute('data-am-emergency-panel', '');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');

    const title = doc.createElement('h2');
    title.textContent = props.t('emergency.panel.title');
    panel.appendChild(title);

    if (props.state.status === 'active') {
      const box = doc.createElement('div');
      box.setAttribute('data-am-emergency-active-box', '');
      box.textContent =
        `${statusLabel('active')} — ${props.state.reason ?? ''}\n` +
        `${props.t('emergency.triggeredBy')}: ${props.state.triggeredBy ?? ''} / ` +
        `${props.t('emergency.activeSince')}: ${props.state.triggeredAt ?? ''}`;
      panel.appendChild(box);
    }

    if (props.state.status === 'unknown') {
      const notice = doc.createElement('div');
      notice.setAttribute('data-am-emergency-unknown-notice', '');
      notice.textContent = props.t('emergency.unknown.notice');
      panel.appendChild(notice);
    }

    const hint = doc.createElement('p');
    hint.setAttribute('data-am-emergency-hint', '');
    hint.textContent = props.t('emergency.operateHint');
    panel.appendChild(hint);

    const actions = doc.createElement('div');
    actions.setAttribute('data-am-emergency-actions', '');
    actions.appendChild(button(props.t('emergency.panel.close'), 'data-am-emergency-close', closePanel));
    panel.appendChild(actions);

    panel.appendChild(renderEmergencyEvents());
    panel.appendChild(renderSafePoints());
    backdrop.appendChild(panel);
    return backdrop;
  }

  function render(): void {
    if (destroyed) return;
    // 旧 DOM の trap を先に解除する（背景 aria-hidden / スクロールロックを残さない）
    releasePanelTrap?.();
    releasePanelTrap = null;

    root.replaceChildren();
    root.appendChild(renderFab());

    if (panelOpen) {
      const panel = renderPanel();
      root.appendChild(panel);
      const paper = panel.querySelector<HTMLElement>('[data-am-emergency-panel]');
      if (paper) {
        releasePanelTrap = createFocusTrap({ container: paper, onClose: closePanel }).release;
      }
    }
  }

  render();

  return {
    update(newProps: EmergencyPanelProps) {
      props = newProps;
      ensureStyle(doc, props.tokens);
      render();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      releasePanelTrap?.();
      root.remove();
      doc.getElementById(STYLE_ID)?.remove();
    },
  };
}
