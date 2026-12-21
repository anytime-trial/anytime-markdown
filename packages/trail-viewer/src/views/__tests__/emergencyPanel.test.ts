import type { EmergencyPanelProps } from '../emergencyPanel';
import type { EmergencyEventDto } from '../../data/emergencyStore';
import { mountEmergencyPanel } from '../emergencyPanel';
import { getTokens } from '../../theme/designTokens';
import { createTrailI18n } from '../../i18n/createTrailI18n';

function baseProps(overrides: Partial<EmergencyPanelProps> = {}): EmergencyPanelProps {
  return {
    isDark: true,
    tokens: getTokens(true),
    t: createTrailI18n('ja'),
    state: { status: 'inactive' },
    fetchSafePoints: async () => [],
    fetchEmergencyEvents: async () => [],
    ...overrides,
  };
}

function q(root: HTMLElement, sel: string): HTMLElement | null {
  return root.querySelector(sel);
}

/** マイクロタスクを消化する。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

describe('emergencyPanel', () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  describe('FAB の 3 状態', () => {
    it('inactive は data-status="inactive"（平常）', () => {
      const handle = mountEmergencyPanel(container, baseProps({ state: { status: 'inactive' } }));
      expect(q(container, '[data-am-emergency-fab]')?.dataset['status']).toBe('inactive');
      handle.destroy();
    });

    it('active は data-status="active" で理由・発動者・時刻を提示する', () => {
      const handle = mountEmergencyPanel(
        container,
        baseProps({
          state: {
            status: 'active',
            reason: 'runaway loop',
            triggeredBy: 'loop-detector',
            triggeredAt: '2026-07-16T10:00:00.000Z',
          },
        }),
      );
      const fab = q(container, '[data-am-emergency-fab]');
      expect(fab?.dataset['status']).toBe('active');
      expect(fab?.getAttribute('title')).toContain('runaway loop');
      expect(fab?.getAttribute('title')).toContain('loop-detector');
      handle.destroy();
    });

    it('unknown は data-status="unknown"（inactive と別表示）', () => {
      const handle = mountEmergencyPanel(container, baseProps({ state: { status: 'unknown' } }));
      const fab = q(container, '[data-am-emergency-fab]');
      expect(fab?.dataset['status']).toBe('unknown');
      // 平常（inactive）と同じ見た目にしない
      const inactiveContainer = document.createElement('div');
      const other = mountEmergencyPanel(inactiveContainer, baseProps({ state: { status: 'inactive' } }));
      expect(fab?.dataset['status']).not.toBe(
        (inactiveContainer.querySelector('[data-am-emergency-fab]') as HTMLElement).dataset['status'],
      );
      other.destroy();
      handle.destroy();
    });

    it('update で状態が差し替わる', () => {
      const handle = mountEmergencyPanel(container, baseProps({ state: { status: 'inactive' } }));
      handle.update(baseProps({ state: { status: 'active', reason: 'r', triggeredBy: 'human', triggeredAt: 't' } }));
      expect(q(container, '[data-am-emergency-fab]')?.dataset['status']).toBe('active');
      handle.destroy();
    });
  });

  describe('表示専用', () => {
    it('発動中でも操作ボタン・理由入力・確認モーダルを出さない（閉じるのみ）', async () => {
      const handle = mountEmergencyPanel(
        container,
        baseProps({ state: { status: 'active', reason: 'r', triggeredBy: 'human', triggeredAt: 't' } }),
      );
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();

      const panel = q(container, '[data-am-emergency-panel]') as HTMLElement;
      const buttons = [...panel.querySelectorAll('button')];
      expect(buttons.map((b) => b.hasAttribute('data-am-emergency-close'))).toEqual([true]);
      expect(panel.querySelector('input')).toBeNull();
      expect(q(container, '[data-am-emergency-confirm]')).toBeNull();
      handle.destroy();
    });

    it('操作は VS Code コマンドで行う旨を案内する', async () => {
      const handle = mountEmergencyPanel(container, baseProps());
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();

      expect(q(container, '[data-am-emergency-hint]')?.textContent).toContain('Anytime Agent: Kill Switch');
      handle.destroy();
    });
  });

  describe('セーフポイント', () => {
    const points = [
      {
        id: 1,
        createdAt: '2026-07-16T10:00:00.000Z',
        commitHash: 'abc12345deadbeef',
        branch: 'develop',
        worktree: '/w',
        label: 'before migration',
        source: 'manual',
        sessionId: null,
      },
    ];

    it('パネルを開くと一覧を取得して表示する', async () => {
      const handle = mountEmergencyPanel(container, baseProps({ fetchSafePoints: async () => points }));
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();

      const items = container.querySelectorAll('[data-am-safe-point]');
      expect(items).toHaveLength(1);
      expect(items[0]?.textContent).toContain('abc12345');
      expect(items[0]?.textContent).toContain('before migration');
      handle.destroy();
    });

    it('一覧の項目は操作できない（ボタンではない）', async () => {
      const handle = mountEmergencyPanel(container, baseProps({ fetchSafePoints: async () => points }));
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();

      expect(q(container, '[data-am-safe-point]')?.tagName).toBe('LI');
      expect(q(container, '[data-am-safe-points] button')).toBeNull();
      handle.destroy();
    });

    it('一覧が空なら空状態を表示する（無言の空白にしない）', async () => {
      const handle = mountEmergencyPanel(container, baseProps({ fetchSafePoints: async () => [] }));
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();

      expect(q(container, '[data-am-safe-points-empty]')).not.toBeNull();
      handle.destroy();
    });
  });

  // 手動の Rollback / Kill Switch は理由を記録しない。理由は log.md の `緊急操作` から入り、
  // 無ければ「理由未記入」を目立たせる（spec 31.trail/24 FR-JL-11・§6.2）
  describe('緊急イベントの理由', () => {
    const event = (over: Partial<EmergencyEventDto> = {}): EmergencyEventDto => ({
      id: 1,
      occurredAt: '2026-12-21T03:00:00.000Z',
      event: 'rollback_executed',
      reason: '',
      actor: 'human',
      sessionId: null,
      detailJson: '{}',
      reasonSource: null,
      reasonSourcePath: null,
      ...over,
    });

    async function open(events: EmergencyEventDto[], locale: 'ja' | 'en' = 'ja'): Promise<ReturnType<typeof mountEmergencyPanel>> {
      const handle = mountEmergencyPanel(
        container,
        baseProps({ t: createTrailI18n(locale), fetchEmergencyEvents: async () => events }),
      );
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();
      return handle;
    }

    it('理由が無い行は「理由未記入」をラベル付きで目立たせる', async () => {
      const handle = await open([event()]);
      const items = container.querySelectorAll('[data-am-emergency-event]');
      expect(items).toHaveLength(1);
      const missing = items[0]?.querySelector('[data-am-emergency-reason-missing]');
      expect(missing?.textContent).toContain('理由未記入');
      handle.destroy();
    });

    it('en では Reason not recorded と出す', async () => {
      const handle = await open([event()], 'en');
      expect(q(container, '[data-am-emergency-reason-missing]')?.textContent).toContain('Reason not recorded');
      handle.destroy();
    });

    it('log.md から入った理由を表示し、未記入の印を付けない', async () => {
      const handle = await open([
        event({ reason: '暴走したので戻す', reasonSource: 'judgment_log', reasonSourcePath: '/d/log.md' }),
      ]);
      const item = q(container, '[data-am-emergency-event]');
      expect(item?.textContent).toContain('暴走したので戻す');
      expect(item?.querySelector('[data-am-emergency-reason-missing]')).toBeNull();
      handle.destroy();
    });

    it('未記入の行があれば log.md への追記を案内する', async () => {
      const handle = await open([event()]);
      expect(q(container, '[data-am-emergency-events-hint]')?.textContent).toContain('緊急操作');
      handle.destroy();
    });

    it('一覧が空なら空状態を表示する', async () => {
      const handle = await open([]);
      expect(q(container, '[data-am-emergency-events-empty]')).not.toBeNull();
      handle.destroy();
    });
  });

  describe('キーボード操作（cross-review 合意指摘）', () => {
    function press(el: Element, key: string): void {
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    }

    it('パネルを開くと内部の要素へフォーカスが移る', async () => {
      const handle = mountEmergencyPanel(container, baseProps());
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();

      const panel = q(container, '[data-am-emergency-panel]') as HTMLElement;
      expect(panel.contains(document.activeElement)).toBe(true);
      handle.destroy();
    });

    it('Escape でパネルを閉じられる', async () => {
      const handle = mountEmergencyPanel(container, baseProps());
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();

      press(q(container, '[data-am-emergency-panel]') as HTMLElement, 'Escape');
      await settle();

      expect(q(container, '[data-am-emergency-panel]')).toBeNull();
      handle.destroy();
    });

  });

  describe('unknown 状態の案内', () => {
    it('サーバー不明時は状態を取得できない旨を表示する', async () => {
      const handle = mountEmergencyPanel(container, baseProps({ state: { status: 'unknown' } }));
      (q(container, '[data-am-emergency-fab]') as HTMLElement).click();
      await settle();

      const notice = q(container, '[data-am-emergency-unknown-notice]');
      expect(notice?.textContent).toBeTruthy();
      handle.destroy();
    });
  });

  describe('i18n', () => {
    it('ja / en とも生キーを表示しない', async () => {
      for (const locale of ['ja', 'en'] as const) {
        const c = document.createElement('div');
        document.body.appendChild(c);
        const handle = mountEmergencyPanel(
          c,
          baseProps({ t: createTrailI18n(locale), state: { status: 'active', reason: 'r', triggeredBy: 'human', triggeredAt: 't' } }),
        );
        (c.querySelector('[data-am-emergency-fab]') as HTMLElement).click();
        await settle();

        expect(c.textContent).not.toContain('emergency.');
        handle.destroy();
        c.remove();
      }
    });
  });

  describe('destroy', () => {
    it('DOM を残さない', () => {
      const handle = mountEmergencyPanel(container, baseProps());
      expect(q(container, '[data-am-emergency-fab]')).not.toBeNull();
      handle.destroy();
      expect(q(container, '[data-am-emergency-fab]')).toBeNull();
    });
  });
});
