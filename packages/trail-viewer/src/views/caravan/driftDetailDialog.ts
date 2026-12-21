/**
 * DriftDetailDialog の vanilla 版（`components/caravan/DriftDetailDialog.tsx` の素 DOM 等価）。
 *
 * イベント詳細を Dialog でロード・表示する。未解決なら、タスクの log.md に `drift 解決` を書く方法を
 * event id 付きで案内する。解決の書き込み口は log.md だけで、解決 API は削除した（spec 31.trail/24）。
 * useEffect/useState 等の hooks は mountDriftDetailDialog の内部変数に置き換える。
 */
import {
  createButton,
  createChip,
  createDialog,
  createDialogActions,
  createDialogContent,
  createDialogTitle,
  createSpinner,
} from '@anytime-markdown/ui-core';
import type { CaravanDriftEventDetail } from '../../data/types';
import type { VanillaViewHandle } from '../../shared/vanillaIsland';

// MUI Chip color → CSS 変数マッピング（severity）
const SEVERITY_COLOR_VAR: Record<string, string> = {
  info: 'var(--am-color-info-main)',
  warn: 'var(--am-color-warning-main)',
  error: 'var(--am-color-error-main)',
};

export interface DriftDetailDialogProps {
  readonly t: (key: string) => string;
  readonly eventId: string;
  readonly onClose: () => void;
  readonly onLoadDetail: (id: string) => Promise<unknown>;
}

function makeDetailRow(label: string, valueNode: string | HTMLElement): HTMLDivElement {
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:8px;margin-bottom:4px;';

  const labelEl = document.createElement('span');
  labelEl.style.cssText =
    'font-size:0.75rem;color:var(--am-color-text-secondary);min-width:120px;flex-shrink:0;';
  labelEl.textContent = label;

  const valueEl = document.createElement('span');
  valueEl.style.cssText = 'font-size:0.75rem;color:var(--am-color-text-primary);word-break:break-all;';
  if (typeof valueNode === 'string') {
    valueEl.textContent = valueNode;
  } else {
    valueEl.appendChild(valueNode);
  }

  row.append(labelEl, valueEl);
  return row;
}

function severityChip(severity: string): HTMLElement {
  const { el } = createChip({ label: severity, size: 'small' });
  const colorVar = SEVERITY_COLOR_VAR[severity];
  if (colorVar) {
    el.style.outline = `1px solid ${colorVar}`;
    el.style.color = colorVar;
  }
  return el;
}

export function mountDriftDetailDialog(
  _container: HTMLElement,
  initial: DriftDetailDialogProps,
): VanillaViewHandle<DriftDetailDialogProps> {
  let props = initial;
  let detail: CaravanDriftEventDetail | null = null;
  let loading = true;

  // --- Dialog scaffold ---
  const titleEl = createDialogTitle({ children: props.t('flightRecord.drift.detail') });
  const contentEl = createDialogContent();
  const actionsEl = createDialogActions();

  // Build spinner (shown while loading)
  const spinnerWrap = document.createElement('div');
  spinnerWrap.style.cssText = 'display:flex;justify-content:center;padding:24px 0;';
  const spinner = createSpinner({ size: 24 });
  spinnerWrap.appendChild(spinner.el);

  // Detail body container (shown when loaded)
  const detailBody = document.createElement('div');

  // 解決の書き方の案内（未解決のときだけ出す）。書式は判断ログ定義書 §4 の `drift 解決`
  const resolveHint = document.createElement('div');
  resolveHint.setAttribute('data-am-drift-resolve-hint', '');
  resolveHint.style.cssText =
    'margin-top:12px;padding:8px;border-radius:4px;border:1px dashed var(--am-color-divider);' +
    'font-size:0.75rem;color:var(--am-color-text-secondary);';
  const resolveHintText = document.createElement('span');
  const resolveHintExample = document.createElement('code');
  resolveHintExample.style.cssText =
    'display:block;margin-top:4px;color:var(--am-color-text-primary);word-break:break-all;';
  resolveHint.append(resolveHintText, resolveHintExample);

  // Resolved box (shown when resolved)
  const resolvedBox = document.createElement('div');
  resolvedBox.style.cssText =
    'margin-top:12px;padding:8px;border-radius:4px;border:1px solid var(--am-color-divider);';

  const closeBtn = createButton({
    size: 'small',
    label: 'Close',
    onClick: () => props.onClose(),
  });
  closeBtn.el.style.fontSize = '0.75rem';

  actionsEl.el.append(closeBtn.el);

  const dialog = createDialog({
    maxWidth: 'sm',
    fullWidth: true,
    onClose: () => props.onClose(),
    children: [titleEl.el, contentEl.el, actionsEl.el],
  });

  function renderTitle(): void {
    titleEl.el.textContent = detail
      ? (detail.subjectDisplayName || detail.subjectEntityId)
      : props.t('flightRecord.drift.detail');
  }

  function renderContent(): void {
    contentEl.el.replaceChildren();
    if (loading) {
      contentEl.el.appendChild(spinnerWrap);
      return;
    }
    if (detail == null) {
      const empty = document.createElement('span');
      empty.style.cssText = 'font-size:0.875rem;color:var(--am-color-text-secondary);';
      empty.textContent = '—';
      contentEl.el.appendChild(empty);
      return;
    }
    detailBody.replaceChildren();
    detailBody.appendChild(makeDetailRow('Type', detail.driftType));
    detailBody.appendChild(makeDetailRow('Predicate', detail.predicate));
    detailBody.appendChild(makeDetailRow(props.t('flightRecord.drift.filterSeverity'), severityChip(detail.severity)));
    detailBody.appendChild(makeDetailRow('Detected', detail.detectedAt.slice(0, 10)));
    if (detail.conversationValue != null) {
      detailBody.appendChild(makeDetailRow('Conversation', detail.conversationValue));
    }
    if (detail.specValue != null) {
      detailBody.appendChild(makeDetailRow('Spec', detail.specValue));
    }
    if (detail.codeValue != null) {
      detailBody.appendChild(makeDetailRow('Code', detail.codeValue));
    }
    if (detail.detailJson != null) {
      const jsonBlock = document.createElement('div');
      jsonBlock.style.cssText = 'margin-top:8px;';
      const jsonLabel = document.createElement('span');
      jsonLabel.style.cssText = 'font-size:0.75rem;color:var(--am-color-text-secondary);';
      jsonLabel.textContent = 'Detail JSON';
      const pre = document.createElement('pre');
      pre.style.cssText =
        'margin:4px 0 0;padding:8px;border-radius:4px;background:var(--am-color-divider);' +
        'font-size:0.65rem;color:var(--am-color-text-primary);overflow:auto;' +
        'max-height:180px;white-space:pre-wrap;word-break:break-all;';
      pre.textContent = JSON.stringify(detail.detailJson, null, 2);
      jsonBlock.append(jsonLabel, pre);
      detailBody.appendChild(jsonBlock);
    }

    if (detail.resolvedAt != null) {
      resolvedBox.replaceChildren();
      const resolvedText = document.createElement('span');
      resolvedText.style.cssText = 'font-size:0.75rem;color:var(--am-color-text-secondary);';
      resolvedText.textContent = `${props.t('flightRecord.drift.resolved')} — ${detail.resolvedAt.slice(0, 10)}`;
      resolvedBox.appendChild(resolvedText);
      if (detail.resolutionNote) {
        const noteText = document.createElement('span');
        noteText.style.cssText =
          'display:block;font-size:0.75rem;color:var(--am-color-text-primary);margin-top:4px;';
        noteText.textContent = detail.resolutionNote;
        resolvedBox.appendChild(noteText);
      }
      detailBody.appendChild(resolvedBox);
    } else {
      resolveHintText.textContent = props.t('flightRecord.drift.resolveHint');
      resolveHintExample.textContent = `- drift 解決: #${detail.id} <是正 | 逸脱受容>。理由: <理由>`;
      detailBody.appendChild(resolveHint);
    }

    contentEl.el.appendChild(detailBody);
  }


  function render(): void {
    renderTitle();
    renderContent();
  }
  render();

  // Load detail asynchronously
  let cancelled = false;
  void props.onLoadDetail(props.eventId).then((d) => {
    if (cancelled) return;
    detail = d as CaravanDriftEventDetail | null;
    loading = false;
    render();
  });

  return {
    update(next) {
      props = next;
      render();
    },
    destroy() {
      cancelled = true;
      closeBtn.destroy();
      dialog.destroy();
    },
  };
}
