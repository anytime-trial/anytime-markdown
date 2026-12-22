/**
 * retrospectiveView — Phase 6 S3。Flight Review 詳細（RetrospectiveView）。
 *
 * 設計の要点（要件書 §14.4）:
 *   - 機体自己評価（self）/ 機械値を表示する。人の訂正（manual）はタスクの log.md の
 *     `振り返り訂正` から取り込まれる（spec 31.trail/24 FR-JL-12）。ここに編集フォームは置かない:
 *     同じ情報の書き込み口を 2 つにしないため（log.md だけを正とする）。
 *   - 監査 select の値はローカル状態（formAuditStatus）で保持し、update() の
 *     再描画で入力が消えない（ポーリングと編集の競合の pre-mortem 手当て）。
 *   - S2 項目（未解決・学習候補・user feedback）が空でも空状態表示で成立する（FR-18）。
 *   - 監査の保存の成否は視覚フィードバックで返す（成功 / サーバーの理由付き失敗）。
 */
import { createSelect } from '@anytime-markdown/ui-core';
import { escapeHtml } from '../shared/escapeHtml';
import type { VanillaViewHandle } from '../shared/vanillaIsland';
import type {
  FlightReviewDto,
  FlightReviewSaveResult,
  RationaleAuditStatusDto,
  RationaleNodeDto,
  UserFeedbackDto,
} from '../data/flightReviewStore';
import type { TrailThemeTokens } from '../theme/designTokens';

export interface RetrospectiveViewProps {
  readonly tokens: TrailThemeTokens;
  readonly t: (key: string) => string;
  readonly review: FlightReviewDto;
  readonly feedback: readonly UserFeedbackDto[];
  /** コミット紐付き Rationale ノード（S4。memory.db 不在・0 件は空配列）。 */
  readonly rationale: readonly RationaleNodeDto[];
  readonly saving: boolean;
  /** Rationale 監査ステータスの保存（outcome_source は変えない）。 */
  readonly onSaveAudit: (status: RationaleAuditStatusDto) => Promise<FlightReviewSaveResult>;
  /** 監査 select に触れたら true を親へ伝える（ポーリング反映の保留）。 */
  readonly onEditingChange: (editing: boolean) => void;
  readonly onClose: () => void;
}

const AUDIT_STATUSES: readonly RationaleAuditStatusDto[] = ['unaudited', 'valid', 'needs_fix', 'rejected'];

const CONFIDENCE_LABELS: readonly RationaleNodeDto['confidenceLabel'][] = ['EXTRACTED', 'INFERRED', 'AMBIGUOUS'];

/** i18n キーは camelCase 規約のため enum 値 needs_fix をキー用に変換する。 */
function auditStatusKey(status: RationaleAuditStatusDto): string {
  return status === 'needs_fix' ? 'needsFix' : status;
}

interface LessonCandidateDto {
  readonly kind: string;
  readonly summary: string;
  readonly evidence: string;
}

/** JSON 配列文字列を安全に読む。壊れたデータは空配列 + warn（silent にはしない）。 */
function parseJsonArray<T>(raw: string, label: string): readonly T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch (err) {
    console.warn(`[flightReview] broken JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

function formatDateTime(iso: string | null): string {
  if (iso === null || iso === '') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatDurationSeconds(seconds: number | null): string {
  if (seconds === null || seconds < 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${seconds}s`;
}


export function mountRetrospectiveView(
  container: HTMLElement,
  initialProps: RetrospectiveViewProps,
): VanillaViewHandle<RetrospectiveViewProps> {
  let props = initialProps;
  let destroyed = false;

  // 監査 select のローカル状態（再描画で消さない）
  let formAuditStatus: RationaleAuditStatusDto = props.review.rationaleAuditStatus;
  let rationaleFilter: RationaleNodeDto['confidenceLabel'] | '' = '';
  let auditMessage: { kind: 'success' | 'error'; text: string } | null = null;
  let auditTouched = false;

  const root = document.createElement('div');
  root.dataset['amRetroRoot'] = '';
  container.appendChild(root);

  // 再描画（innerHTML の差し替え）のたびに Select を作り直すため、前回分は必ず destroy する。
  // open 中の overlay（backdrop + listbox）は document.body 側にあり、スロット要素を捨てても残る。
  let selectHandles: { destroy: () => void }[] = [];

  function destroySelects(): void {
    for (const handle of selectHandles) handle.destroy();
    selectHandles = [];
  }

  /**
   * スロット要素へ ui-core Select を差し込む。
   *
   * 生の `<select>` を使わないのは、ネイティブの popup が OS 既定の背景色で描かれ、
   * ダークテーマでは白地に白文字になって選択肢が読めないため（2026-08-05 実測）。
   * `createSelect` は button + ポータル listbox で、配色は `--am-color-*` に追従する。
   */
  function mountSelect<T extends string>(
    slotAttr: string,
    opts: {
      value: T;
      options: ReadonlyArray<{ value: T; label: string }>;
      ariaLabel: string;
      minWidth: number;
      onChange: (value: T) => void;
    },
  ): void {
    const slot = root.querySelector<HTMLElement>(`[${slotAttr}]`);
    if (slot === null) {
      console.warn(`[retrospectiveView] select slot not found: ${slotAttr}`);
      return;
    }
    const handle = createSelect<T>({ ...opts, fullWidth: false });
    slot.appendChild(handle.el);
    selectHandles.push(handle);
  }

  function markAuditTouched(): void {
    if (auditTouched) return;
    auditTouched = true;
    props.onEditingChange(true);
  }

  async function handleAuditSave(): Promise<void> {
    const result = await props.onSaveAudit(formAuditStatus);
    if (destroyed) return;
    auditTouched = false;
    auditMessage = result.ok
      ? { kind: 'success', text: props.t('flightRecord.audit.saveSuccess') }
      : { kind: 'error', text: `${props.t('flightRecord.audit.saveError')}: ${result.error ?? ''}` };
    render();
  }

  function renderRationaleSection(): string {
    const { t, rationale } = props;
    const filtered = rationaleFilter === '' ? rationale : rationale.filter((n) => n.confidenceLabel === rationaleFilter);
    const list =
      filtered.length === 0
        ? `<p data-am-retro-empty>${escapeHtml(rationale.length === 0 ? t('flightRecord.rationale.empty') : t('flightRecord.detail.none'))}</p>`
        : `<ul data-am-rationale-list>${filtered
            .map(
              (n) => `<li>
                <code>${escapeHtml(n.commitHash.slice(0, 8))}</code>
                <span data-am-confidence-badge data-confidence="${escapeHtml(n.confidenceLabel)}">${escapeHtml(n.confidenceLabel)}</span>
                ${escapeHtml(n.summary)}
              </li>`,
            )
            .join('')}</ul>`;
    return `
      <section data-am-retro-rationale>
        <h4>${escapeHtml(t('flightRecord.rationale.title'))}</h4>
        <div data-am-rationale-controls>
          <label>${escapeHtml(t('flightRecord.rationale.confidenceFilter'))}
            <span data-am-rationale-filter></span>
          </label>
          <label>${escapeHtml(t('flightRecord.audit.label'))}
            <span data-am-audit-status></span>
          </label>
          <button type="button" data-am-audit-save ${props.saving ? 'disabled' : ''}>${escapeHtml(t('flightRecord.audit.save'))}</button>
        </div>
        ${
          auditMessage
            ? `<p data-am-retro-feedback data-kind="${auditMessage.kind}" role="status">${escapeHtml(auditMessage.text)}</p>`
            : ''
        }
        ${list}
      </section>`;
  }

  function renderListSection(title: string, items: readonly string[]): string {
    const { t } = props;
    const body =
      items.length === 0
        ? `<p data-am-retro-empty>${escapeHtml(t('flightRecord.detail.none'))}</p>`
        : `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
    return `<section><h4>${escapeHtml(title)}</h4>${body}</section>`;
  }

  /**
   * 人の訂正（タグ・メモ）を読み取り専用で出し、訂正の書き方を案内する（spec 31.trail/24 FR-JL-12）。
   * 訂正の書き込み口は log.md の `振り返り訂正` だけにする。
   */
  function renderCorrectionSection(): string {
    const { t, review } = props;
    const tags = parseJsonArray<string>(review.tags, 'tags');
    const tagsText = tags.length === 0 ? t('flightRecord.detail.none') : tags.join(', ');
    const notesText = review.notes === '' ? t('flightRecord.detail.none') : review.notes;
    return `
      <section data-am-retro-correction>
        <h4>${escapeHtml(t('flightRecord.correction.title'))}</h4>
        <dl data-am-retro-events>
          <dt>${escapeHtml(t('flightRecord.correction.tags'))}</dt><dd data-am-retro-tags>${escapeHtml(tagsText)}</dd>
          <dt>${escapeHtml(t('flightRecord.correction.notes'))}</dt><dd data-am-retro-notes>${escapeHtml(notesText)}</dd>
        </dl>
        <p data-am-retro-correction-hint>${escapeHtml(t('flightRecord.correction.hint'))}</p>
      </section>`;
  }

  function render(): void {
    if (destroyed) return;
    const { t, review, feedback } = props;
    const unresolved = parseJsonArray<string>(review.unresolvedItems, 'unresolvedItems');
    const concerns = parseJsonArray<string>(review.nextConcerns, 'nextConcerns');
    const lessons = parseJsonArray<LessonCandidateDto>(review.lessonCandidates, 'lessonCandidates');

    destroySelects();
    root.innerHTML = `
      <header data-am-retro-header>
        <h3>${escapeHtml(t('flightRecord.detail.title'))} — ${escapeHtml(review.sessionId)}</h3>
        <button type="button" data-am-retro-close aria-label="${escapeHtml(t('flightRecord.detail.close'))}">✕</button>
      </header>
      <div data-am-retro-outcome>
        <span data-am-outcome-badge data-outcome="${review.outcome}">${escapeHtml(t(`flightRecord.outcome.${review.outcome}`))}</span>
        <span data-am-source-badge data-source="${review.outcomeSource}">${escapeHtml(t(`flightRecord.source.${review.outcomeSource}`))}</span>
        <span data-am-audit-badge data-audit="${review.rationaleAuditStatus}">${escapeHtml(t(`flightRecord.audit.${auditStatusKey(review.rationaleAuditStatus)}`))}</span>
      </div>
      <section>
        <h4>${escapeHtml(t('flightRecord.detail.keyEvents'))}</h4>
        <dl data-am-retro-events>
          <dt>${escapeHtml(t('flightRecord.column.endedAt'))}</dt><dd>${escapeHtml(formatDateTime(review.endedAt))}</dd>
          <dt>${escapeHtml(t('flightRecord.column.duration'))}</dt><dd>${escapeHtml(formatDurationSeconds(review.durationSeconds))}</dd>
          <dt>${escapeHtml(t('flightRecord.detail.toolCalls'))}</dt><dd>${review.toolCallCount}</dd>
          <dt>${escapeHtml(t('flightRecord.column.toolFailures'))}</dt><dd>${review.toolFailureCount}</dd>
          <dt>${escapeHtml(t('flightRecord.column.rework'))}</dt><dd>${review.reworkCount}</dd>
        </dl>
      </section>
      ${renderListSection(t('flightRecord.detail.unresolved'), unresolved)}
      ${renderListSection(t('flightRecord.detail.nextConcerns'), concerns)}
      ${renderListSection(
        t('flightRecord.detail.lessonCandidates'),
        lessons.map((l) => `[${l.kind}] ${l.summary}`),
      )}
      ${renderListSection(
        t('flightRecord.detail.userFeedback'),
        feedback.map((f) => `${formatDateTime(f.occurredAt)} — ${f.promptExcerpt}`),
      )}
      ${renderRationaleSection()}
      ${renderCorrectionSection()}
    `;

    mountSelect<RationaleNodeDto['confidenceLabel'] | ''>('data-am-rationale-filter', {
      value: rationaleFilter,
      options: [
        { value: '', label: t('flightRecord.rationale.filterAll') },
        // confidence ラベルは enum の表示値そのものが仕様（訳さない）
        ...CONFIDENCE_LABELS.map((label) => ({ value: label as RationaleNodeDto['confidenceLabel'] | '', label })),
      ],
      ariaLabel: t('flightRecord.rationale.confidenceFilter'),
      minWidth: 148,
      onChange: (value) => {
        rationaleFilter = value;
        render();
        // 再描画で Select 要素ごと差し替わりフォーカスが外れる。同じスロットの新しい
        // combobox へ戻す（キーボード操作の連続性）。
        root.querySelector<HTMLElement>('[data-am-rationale-filter] [role="combobox"]')?.focus();
      },
    });
    mountSelect<RationaleAuditStatusDto>('data-am-audit-status', {
      value: formAuditStatus,
      options: AUDIT_STATUSES.map((status) => ({
        value: status,
        label: t(`flightRecord.audit.${auditStatusKey(status)}`),
      })),
      ariaLabel: t('flightRecord.audit.label'),
      minWidth: 132,
      onChange: (value) => {
        formAuditStatus = value;
        markAuditTouched();
      },
    });
    root.querySelector<HTMLButtonElement>('[data-am-audit-save]')?.addEventListener('click', () => void handleAuditSave());
    root.querySelector<HTMLButtonElement>('[data-am-retro-close]')?.addEventListener('click', () => props.onClose());
  }

  render();

  return {
    update(next) {
      const reviewChanged = next.review.sessionId !== props.review.sessionId;
      props = next;
      if (reviewChanged) {
        // 別セッションへ切り替わったらフォームを初期化する
        formAuditStatus = next.review.rationaleAuditStatus;
        rationaleFilter = '';
        auditMessage = null;
        auditTouched = false;
      }
      render();
    },
    destroy() {
      destroyed = true;
      destroySelects();
      root.remove();
    },
  };
}
