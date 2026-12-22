import type { OperationKind } from '@anytime-markdown/trail-activity';

/**
 * 判断ログ（`<docsRoot>/records/tasks/<タスク ID>/log.md`）の機械可読の書式の型。
 * 書式の正本は spec `31.trail/24.judgment-log-ingest` §2 と、判断ログ定義書の「機械可読の書式」節。
 */

/** 項目のラベル（spec §2.2）。この 11 種類以外は `unknown_label` で警告して取り込まない。 */
export const JUDGMENT_LOG_LABELS = [
  '目的',
  '完了',
  '承認',
  '決定',
  '却下',
  '訂正',
  '残り',
  'drift 解決',
  'レビュー対処',
  '緊急操作',
  '振り返り訂正',
] as const;
export type JudgmentLogLabel = (typeof JUDGMENT_LOG_LABELS)[number];

/** 承認を伴わない判断の記録。構造を持たず、本文をそのまま残す。 */
export type JudgmentLogNoteLabel = '決定' | '却下' | '訂正' | '残り';

/** 子項目 `  - <キー>: <値>`。 */
export interface JudgmentLogChild {
  readonly key: string;
  readonly value: string;
  /** 1 始まりの行番号 */
  readonly lineNo: number;
}

/** 解釈前の項目（`- <ラベル>: <本文>` とその子項目）。 */
export interface JudgmentLogRawEntry {
  readonly label: JudgmentLogLabel;
  readonly body: string;
  readonly children: readonly JudgmentLogChild[];
  /** 1 始まりの行番号 */
  readonly lineNo: number;
}

export interface JudgmentLogEntry extends JudgmentLogRawEntry {
  /** ラベルごとの解釈結果。書式外の本文は `{ kind: 'invalid' }`（警告も出る）。 */
  readonly detail: JudgmentLogDetail;
}

/** 1 回の記入（`## YYYY-MM-DD HH:MM 判断ログ` からセッション ID 行と項目まで）。 */
export interface JudgmentLogBlock {
  /** 見出しの時刻（UTC）を ISO 8601（ミリ秒付き・Z）にしたもの */
  readonly headingAt: string;
  readonly sessionId: string;
  /** 見出しの行番号 */
  readonly lineNo: number;
  readonly entries: readonly JudgmentLogEntry[];
}

export type JudgmentLogWarningKind =
  /** パスのディレクトリ名が `TASK-YYYYMMDD-<slug>` でない */
  | 'invalid_task_dir'
  /** `## ` で始まるが `## YYYY-MM-DD HH:MM 判断ログ` でない（実在しない日時を含む） */
  | 'invalid_heading'
  /** 見出しの直後に `セッション ID: <UUID>` が無い。ブロックごと取り込まない */
  | 'missing_session_id'
  /** 最初の見出しより前の、frontmatter・H1・空行以外の行 */
  | 'outside_block'
  /** ブロック内で項目・子項目の形をしていない行 */
  | 'invalid_line'
  | 'unknown_label'
  /** 親の項目が無い子項目（直前の項目が取り込まれなかった場合を含む） */
  | 'orphan_child'
  /** そのラベルが取らない子項目のキー。子項目自体は children に残す */
  | 'unknown_child_key'
  /** 1 回だけ書くキーの 2 回目以降。最初の値を使う */
  | 'duplicate_child'
  /** ラベルの本文が書式に合わない */
  | 'invalid_body'
  /** 子項目の値が書式に合わない。その子項目は解釈結果から外す */
  | 'invalid_child_value'
  /** 代行の承認に必須の子項目が欠けているか、代行の条件に反する。代行として数えない */
  | 'invalid_delegation'
  /**
   * 人の承認に判断の材料（根拠・却下案・想定失敗）か成果物版が欠けている。承認そのものは取り込む。
   * caravan_failed_items には積むが、get_doctrine_agreement の unreadableDeclarations には数えない
   * （材料の規則より前の承認がすべて該当し、一致率の解釈が永久に保留になるため）
   */
  | 'missing_materials';

/**
 * 判断ログの記録として書いてよいが、取り込みの対象にならない行の警告。
 * log.md は人とエージェントが自由に書く記録でもあり、書式外のラベル（`事実:` など）や見出し・散文は正当に現れる。
 * これらを読めない申告として数えると get_doctrine_agreement の unreadableDeclarations が恒常的に 0 にならず、
 * 一致率の解釈が永久に保留になるため、パーサの戻り値には残すが caravan_failed_items へは書かない。
 */
const INFORMATIONAL_WARNING_KINDS: ReadonlySet<JudgmentLogWarningKind> = new Set<JudgmentLogWarningKind>([
  'unknown_label',
  'invalid_line',
  'invalid_heading',
  'outside_block',
  'orphan_child',
]);

/** 取り込みの失敗として記録すべき警告か（導出対象の項目が読めなかったことを示すか） */
export function isRecordableJudgmentLogWarning(kind: JudgmentLogWarningKind): boolean {
  return !INFORMATIONAL_WARNING_KINDS.has(kind);
}

export interface JudgmentLogWarning {
  readonly lineNo: number;
  readonly kind: JudgmentLogWarningKind;
  readonly message: string;
}

export interface ParsedJudgmentLog {
  /** ディレクトリ名から取ったタスク ID（＝指示 ID）。取れなければ null */
  readonly taskId: string | null;
  readonly blocks: readonly JudgmentLogBlock[];
  readonly warnings: readonly JudgmentLogWarning[];
}

// ── ラベルごとの解釈結果 ───────────────────────────────────────────

export type AgentJudgment = 'approve' | 'reject' | 'escalate';
export type JudgmentCoverage = 'covered' | 'silent' | 'conflict' | 'odd_out';
export type GateSeverity = 'low' | 'medium' | 'high';
export type HumanOutcome = 'approve' | 'modified' | 'reject';

/** 代行の承認を不成立にした理由（欠けた子項目か、反した条件）。 */
export type DelegationDefect =
  | '引用'
  | '規範版'
  | '論点の回答'
  | 'ゲート'
  | '重大度'
  | '操作'
  | 'エージェント判断'
  | 'カバレッジ'
  | ApprovalMaterialKey;

/** 人の承認か代行かを問わず、承認に必須の子項目（承認記録定義書 §2 の「判断の材料」「承認した版」）。 */
export const APPROVAL_MATERIAL_KEYS = ['根拠', '却下案', '想定失敗', '成果物版'] as const;
export type ApprovalMaterialKey = (typeof APPROVAL_MATERIAL_KEYS)[number];

export type ApprovalDecision =
  | { readonly kind: 'human'; readonly outcome: HumanOutcome }
  | { readonly kind: 'delegated' }
  /** `代行: 承認` と書かれたが条件を満たさない。代行の件数に数えない（fail-closed） */
  | { readonly kind: 'invalid_delegation'; readonly missing: readonly DelegationDefect[] };

export interface ApprovalCitation {
  /** 絶対パス */
  readonly path: string;
  readonly section: string;
  /** 逐語の引用 */
  readonly quote: string;
}

export interface DoctrineVersion {
  readonly document: string;
  readonly commitSha: string;
}

export interface UnderspecifiedPoint {
  readonly point: string;
  /** 回答の無い論点は null */
  readonly answer: string | null;
}

export interface RejectedAlternative {
  readonly alternative: string;
  readonly reason: string;
}

/** 判断の材料。書かれなかった項目は null（`却下案: なし` は空配列で、書かれなかった null と区別する）。 */
export interface ApprovalMaterials {
  readonly rationale: string | null;
  readonly rejected: readonly RejectedAlternative[] | null;
  readonly premortem: string | null;
}

/** 承認した成果物の版。version は小文字のコミット SHA か `sha256:<先頭 12 桁>` */
export interface ArtifactVersion {
  /** 絶対パス */
  readonly path: string;
  readonly version: string;
}

export interface ApprovalDetail {
  readonly kind: 'approval';
  readonly subject: string;
  readonly decision: ApprovalDecision;
  /** 本文の `。` 以降。省略時は空文字 */
  readonly reason: string;
  readonly agentJudgment: AgentJudgment | null;
  readonly coverage: JudgmentCoverage | null;
  readonly gate: { readonly verdict: 'delegable' | 'escalate'; readonly reasons: readonly string[] } | null;
  readonly severity: GateSeverity | null;
  readonly operationKind: OperationKind | null;
  readonly targetPaths: readonly string[];
  readonly points: readonly UnderspecifiedPoint[];
  readonly citations: readonly ApprovalCitation[];
  readonly doctrineVersions: readonly DoctrineVersion[];
  /** 判断したモデルの ID（`モデル` 子項目）。判断の再現に使う。省略時は null */
  readonly modelId: string | null;
  readonly materials: ApprovalMaterials;
  readonly artifactVersions: readonly ArtifactVersion[];
}

export interface DriftResolutionDetail {
  readonly kind: 'drift_resolution';
  readonly driftId: string;
  /** `是正` → fixed、`逸脱受容` → accepted_deviation（caravan_drift_events.resolution_kind の値） */
  readonly resolutionKind: 'fixed' | 'accepted_deviation';
  readonly reason: string;
}

export interface ReviewAddressDetail {
  readonly kind: 'review_address';
  readonly findingId: string;
  /** 小文字に揃えたコミット SHA（7〜40 桁） */
  readonly commitSha: string;
}

/** activity_emergency_log.event の値域（trail-activity EmergencyEventKind と同じ） */
export const EMERGENCY_EVENT_KINDS = [
  'kill_switch_on',
  'kill_switch_off',
  'rollback_executed',
  'anomaly_detected',
  'section_lock_denied',
  'section_lock_tamper',
] as const;
export type EmergencyEventKind = (typeof EMERGENCY_EVENT_KINDS)[number];

export interface EmergencyDetail {
  readonly kind: 'emergency';
  readonly event: EmergencyEventKind;
  /** UTC の ISO 8601（ミリ秒付き・Z） */
  readonly occurredAt: string;
  readonly reason: string;
}

export interface FlightReviewCorrectionDetail {
  readonly kind: 'flight_review_correction';
  readonly sessionId: string;
  /** `結果=` の値を caravan_flight_reviews.outcome へ写したもの */
  readonly outcome: 'achieved' | 'partial' | 'unachieved';
  readonly tags: readonly string[];
  readonly notes: string | null;
}

export type JudgmentLogDetail =
  | { readonly kind: 'purpose' }
  | { readonly kind: 'completion' }
  | { readonly kind: 'note'; readonly label: JudgmentLogNoteLabel }
  | ApprovalDetail
  | DriftResolutionDetail
  | ReviewAddressDetail
  | EmergencyDetail
  | FlightReviewCorrectionDetail
  | { readonly kind: 'invalid'; readonly message: string };
