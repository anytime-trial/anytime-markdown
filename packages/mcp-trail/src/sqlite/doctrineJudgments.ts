import type { Database } from 'better-sqlite3';
import {
  ALTER_DOCTRINE_JUDGMENTS_ADD_ACTION_SCOPE,
  ALTER_DOCTRINE_JUDGMENTS_ADD_DELEGATED_AT,
  ALTER_DOCTRINE_JUDGMENTS_ADD_INSTRUCTION_ID,
  ALTER_DOCTRINE_JUDGMENTS_ADD_MATERIALS_COLUMNS,
  ALTER_DOCTRINE_JUDGMENTS_ADD_REPRODUCTION_COLUMNS,
  ALTER_DOCTRINE_JUDGMENTS_ADD_SOURCE_PATH,
  ALTER_DOCTRINE_JUDGMENTS_ADD_TOOL_NAME,
  ALTER_DOCTRINE_JUDGMENTS_ADD_UNDERSPECIFIED_POINTS,
  CREATE_DOCTRINE_JUDGMENTS,
  CREATE_DOCTRINE_JUDGMENT_INDEXES,
  CREATE_DOCTRINE_POINT_RESOLUTIONS,
} from '@anytime-markdown/trail-activity';
import { renameLegacyFlightRecordTables } from './instructions';
import type { ResolvedCitation } from '../doctrine/resolveCitations';
import type { OddResolution } from '@anytime-markdown/trail-activity';

export type AgentJudgment = 'approve' | 'reject' | 'escalate';
export type Coverage = 'covered' | 'silent' | 'conflict' | 'odd_out';
export type HumanDecision = 'approve' | 'reject' | 'modified';

/**
 * K5: カバレッジゲートへ渡した入力のうち、判定行の他の列からは復元できないもの（gate_inputs_json）。
 * 判断ログ（log.md）由来の行は子項目（対象・重大度・操作・論点）から組み立てる。
 */
export interface GateInputs {
  readonly target_paths: ReadonlyArray<string> | null;
  readonly severity: string | null;
  readonly operation_kind: string | null;
  /**
   * 呼び出し時の申告そのもの（未申告は null）。underspecified_points_json 列は未申告を [] に畳むため、
   * ゲートが区別する「未申告（escalate）」と「空の宣言」をここで保つ
   */
  readonly underspecified_points: ReadonlyArray<string> | null;
  /**
   * ゲートが使った ODD の解決結果。MCP で記録していた旧行だけが持つ。log.md 由来の行は持たない
   * （log.md に ODD の子項目が無い。spec 31.trail/24 FR-JL-13）
   */
  readonly odd?: OddResolution;
}

/**
 * 引用文書の版（doctrine_versions_json の 1 要素）。旧 MCP 記録は作業ツリーの blob ハッシュ、
 * log.md 由来の行は `規範版: <文書>@<コミット SHA>` のコミット SHA を持つ。
 */
export interface StoredDoctrineVersion {
  readonly doc_path: string;
  readonly blob?: string | null;
  readonly commit_sha?: string;
}

/**
 * 承認の判断の材料（materials_json。spec 31.trail/24 §2.3）。log.md に書かれなかった項目は null、
 * `却下案: なし` は rejected = []。
 */
export interface StoredApprovalMaterials {
  readonly rationale: string | null;
  readonly rejected: ReadonlyArray<{ readonly alternative: string; readonly reason: string }> | null;
  readonly premortem: string | null;
}

/** 承認した成果物の版（artifact_versions_json の 1 要素）。version はコミット SHA か `sha256:<先頭 12 桁>` */
export interface StoredArtifactVersion {
  readonly path: string;
  readonly version: string;
}

export interface DoctrineAgreementMetrics {
  readonly total: number;
  /**
   * 人の判断が記録されている件数。**代行後の抜き取り監査を含む**ため `delegated` と
   * 重なる。`decided + pending = total` は成り立たない
   * （`total = decided + delegated - delegatedAudited + pending`）。
   */
  readonly decided: number;
  /**
   * 人の判断も代行の記録も無い件数。代行済み (D2) を含めると「人が答えていない」件数と
   * 「人に聞かなかった」件数が混ざり、どちらの意味でも読めなくなるため分ける。
   */
  readonly pending: number;
  /** D2 でエージェントが代行した件数 */
  readonly delegated: number;
  /** 代行のうち、人が後から抜き取り監査で判断した件数（一致率の入力になる） */
  readonly delegatedAudited: number;
  /**
   * covered かつ人の判断記録済み かつ agent != escalate **かつ未確定論点の申告が空**を
   * 分母とする一致率。
   *
   * 申告が非空の判断を分母から外すのは、そこでの不一致が「較正の失敗」ではなく
   * 「指示の不足」だから (DCT-14)。両者を畳むと、D1 差し戻しでは減らない失敗を
   * 理由に D1 へ戻すことになる。指示の不足側は `instructionGapRate` が測る。
   */
  readonly agreementRate: number | null;
  /** 未確定論点を申告した件数 (DCT-14)。解消済み (DCT-19) も含む — 申告の事実は消えない */
  readonly underspecified: number;
  /**
   * 申告した論点が**すべて解消済み**の判断件数 (DCT-19)。これらは `agreementRate` の
   * 分母へ戻る（解消後の不一致は指示の不足ではなく較正の失敗であり、解消経由の代行を
   * 抜き取り監査の対象に含めるため）。
   */
  readonly underspecifiedResolved: number;
  /**
   * 申告列を配列として読めなかった件数 (DCT-14)。0 でない間は `agreementRate` /
   * `instructionGapRate` の解釈を保留する。破損行は「申告あり」に畳まず分母に残す
   * ため一致率は下がる方向にしか動かないが、原因が破損か実態かは本件数でしか判らない。
   */
  readonly unreadableDeclarations: number;
  /**
   * 指示不足率 (DCT-14)。未確定論点の申告が非空だった割合 (分母 = total)。
   * 高いときの是正は D1 差し戻しではなく、What 承認を出す前に不足論点を洗い出す運用の側。
   * 不自然に 0 へ張り付く場合は「代行したいから空で出す」申告の形骸化を疑う。
   */
  readonly instructionGapRate: number | null;
  /** escalate または coverage != covered の割合（分母 = total） */
  readonly escalationRate: number | null;
  /** 解決検査を通過した引用の割合 */
  readonly citationResolutionRate: number | null;
  /**
   * canon 接地率 (DCT-3)。covered 判断のうち、承認済み条項 (canon) または明文規約
   * (canon_by_document) の引用を 1 件以上持つものの割合。一致率が高くても未承認条項に
   * 依存した判断は代行根拠にならないため、D2 昇格ゲートは本指標を併せて見る。
   */
  readonly canonGroundedRate: number | null;
  /**
   * 代行可能率 (DCT-10〜12)。カバレッジゲートが `delegable` と判定した割合。分母は
   * ゲート判定を持つレコードのみ (ゲート導入前のレコードは判定していないため除く)。
   * D2 昇格時に「どれだけの What 承認が代行に置き換わるか」の見積りになる。
   */
  readonly delegableRate: number | null;
}

/**
 * テーブルは拡張 (TrailDatabase) 側でも作成されるが、拡張の再ビルド・再配布より
 * 先に本ツールが動けるよう、書込前に冪等作成する (DDL は trail-activity が単一の正)。
 */
/**
 * テーブル本体より後に追加した列。既存 DB には ALTER TABLE で足す (純追加・既存行は
 * NULL のまま)。DDL は trail-activity の CREATE 文と同じ制約を書き写す。
 */
const ADDED_COLUMNS: ReadonlyArray<{ readonly name: string; readonly ddl: string }> = [
  {
    name: 'gate_verdict',
    ddl: `ALTER TABLE caravan_doctrine_judgments ADD COLUMN gate_verdict TEXT CHECK (gate_verdict IS NULL OR gate_verdict IN ('delegable', 'escalate'))`,
  },
  {
    name: 'gate_reasons_json',
    ddl: `ALTER TABLE caravan_doctrine_judgments ADD COLUMN gate_reasons_json TEXT CHECK (gate_reasons_json IS NULL OR json_valid(gate_reasons_json))`,
  },
  {
    name: 'delegated_at',
    ddl: ALTER_DOCTRINE_JUDGMENTS_ADD_DELEGATED_AT,
  },
  {
    // 唯一 NOT NULL DEFAULT を持つ後付け列。既存行はこの ALTER で '[]' に確定する
    name: 'underspecified_points_json',
    ddl: ALTER_DOCTRINE_JUDGMENTS_ADD_UNDERSPECIFIED_POINTS,
  },
  // 行動範囲検証（共用 UI 優先 3・FR-04）。純追加・NULL 許容
  { name: 'instruction_id', ddl: ALTER_DOCTRINE_JUDGMENTS_ADD_INSTRUCTION_ID },
  { name: 'tool_name', ddl: ALTER_DOCTRINE_JUDGMENTS_ADD_TOOL_NAME },
  { name: 'action_scope', ddl: ALTER_DOCTRINE_JUDGMENTS_ADD_ACTION_SCOPE },
  // 判定の再現用（K5）。純追加・NULL 許容
  ...ALTER_DOCTRINE_JUDGMENTS_ADD_REPRODUCTION_COLUMNS,
  // 判断ログ（log.md）由来の行の出所（spec 31.trail/24 FR-JL-2）。純追加・NULL 許容
  { name: 'source_path', ddl: ALTER_DOCTRINE_JUDGMENTS_ADD_SOURCE_PATH },
  // 承認の判断の材料と成果物版（spec 31.trail/24 §2.3）。純追加・NULL 許容。source_path の後に足す
  ...ALTER_DOCTRINE_JUDGMENTS_ADD_MATERIALS_COLUMNS,
];

export function ensureDoctrineJudgmentsTable(db: Database): void {
  // 旧名（doctrine_judgments）が残る DB の改名を IF NOT EXISTS より先に済ませる（split-brain 防止）
  renameLegacyFlightRecordTables(db);
  db.exec(CREATE_DOCTRINE_JUDGMENTS);
  for (const idx of CREATE_DOCTRINE_JUDGMENT_INDEXES) {
    db.exec(idx);
  }
  const columns = db.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{
    name: string;
  }>;
  const existing = new Set(columns.map((column) => column.name));
  for (const column of ADDED_COLUMNS) {
    if (!existing.has(column.name)) {
      db.exec(column.ddl);
    }
  }
  // DCT-19: 解消記録テーブル。judgments 本体の後に作る（FK が judgments を参照する）
  db.exec(CREATE_DOCTRINE_POINT_RESOLUTIONS);
}

/**
 * 受け入れ確認 (DCT-13) の提示物 1・2・4 の供給元。JSON 列のパース失敗は当該
 * レコードを落とさず parseError へ落とす (1 件の破損で提示物全体を失わせない)。
 */
export interface DoctrineJudgmentView {
  readonly instructionId: string | null;
  readonly toolName: string | null;
  readonly actionScope: string | null;
  readonly id: number;
  readonly sessionId: string;
  readonly subject: string;
  readonly agentJudgment: AgentJudgment;
  readonly coverage: Coverage;
  readonly citations: ReadonlyArray<ResolvedCitation>;
  /** ゲート未評価 (導入前の記録) は null。delegable として扱わない */
  readonly gateVerdict: 'delegable' | 'escalate' | null;
  readonly gateReasons: readonly string[];
  readonly humanDecision: HumanDecision | null;
  readonly judgedAt: string;
  readonly decidedAt: string | null;
  /** D2 で代行した時刻。人へ聞いたものは null */
  readonly delegatedAt: string | null;
  /** 指示から一意に定まらないと事前申告した論点 (DCT-14)。空 = 一意に定まると宣言した */
  readonly underspecifiedPoints: readonly string[];
  /** 申告済み論点への人の回答 (DCT-19)。未解消の論点はここに現れない */
  readonly pointResolutions: ReadonlyArray<{
    readonly point: string;
    readonly answer: string;
    readonly resolvedAt: string;
  }>;
  /** K5: ゲートへ渡した申告。K5 より前の記録は null */
  readonly gateInputs: GateInputs | null;
  /** K5: 判定したモデル。申告が無ければ null */
  readonly modelId: string | null;
  /** K5: 引用文書ごとの版。K5 より前の記録は null（空配列は「引用なし」） */
  readonly doctrineVersions: ReadonlyArray<StoredDoctrineVersion> | null;
  /** K5: 人が示した理由と前提。示されなければ null */
  readonly humanReason: string | null;
  readonly humanPremises: readonly string[] | null;
  /** 判断の材料（根拠・却下案・想定失敗）。log.md に 1 つも書かれていない・列の無い旧 DB は null */
  readonly materials: StoredApprovalMaterials | null;
  /** 承認した成果物の版。書かれていない・列の無い旧 DB は null */
  readonly artifactVersions: ReadonlyArray<StoredArtifactVersion> | null;
  /** JSON 列のパース失敗理由。成功時は null */
  readonly parseError: string | null;
}

interface JsonParseOutcome<T> {
  readonly value: T;
  readonly error: string | null;
}

/**
 * JSON 列を配列として読む。json_valid の CHECK があってもパース後の「形」までは
 * 保証されないため (`'"str"'` は valid JSON)、配列かどうかを別に検査する。
 */
function parseJsonArrayColumn<T>(column: string, raw: string | null): JsonParseOutcome<T[]> {
  if (raw === null) {
    return { value: [], error: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      value: [],
      error: `${column}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!Array.isArray(parsed)) {
    return { value: [], error: `${column}: expected an array, got ${typeof parsed}` };
  }
  return { value: parsed as T[], error: null };
}

/**
 * NULL を「記録されなかった」として null のまま返す JSON 列の読み出し（K5 の列）。
 * parseJsonArrayColumn と違って NULL を空へ畳まない。空配列は「引用なし」等の記録された値であり、
 * 未記録と区別するため。
 */
function parseNullableJsonColumn<T>(
  column: string,
  raw: string | null,
  isShape: (value: unknown) => boolean,
  shapeLabel: string,
): JsonParseOutcome<T | null> {
  if (raw === null) {
    return { value: null, error: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { value: null, error: `${column}: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!isShape(parsed)) {
    return { value: null, error: `${column}: expected ${shapeLabel}` };
  }
  return { value: parsed as T, error: null };
}

const isPlainObject = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** K5 の列。旧 DB に無い列は NULL として読む（読み取り経路で DDL を走らせない） */
const REPRODUCTION_COLUMN_NAMES = [
  'gate_inputs_json',
  'model_id',
  'doctrine_versions_json',
  'human_reason',
  'human_premises_json',
] as const;

/** 承認の材料の列（spec 31.trail/24 §2.3）。旧 DB に無ければ NULL として読む */
const MATERIALS_COLUMN_NAMES = ['materials_json', 'artifact_versions_json'] as const;

function tableColumns(db: Database, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((row) => row.name));
}

/**
 * 受け入れ確認 (DCT-13) の読み出し。**書込・DDL を行わない** (ensure を呼ばない)。
 * 提示のためだけに本番 DB のスキーマを変えないため、テーブル不在は空配列、
 * 後付け列 (gate_*) の不在は NULL として扱う。
 */
export function listDoctrineJudgmentsBySession(
  db: Database,
  sessionId: string,
): DoctrineJudgmentView[] {
  return listDoctrineJudgments(db, 'session_id', sessionId);
}

/** Read instruction judgments without creating or migrating tables. */
export function listDoctrineJudgmentsByInstruction(
  db: Database,
  instructionId: string,
): DoctrineJudgmentView[] {
  return listDoctrineJudgments(db, 'instruction_id', instructionId);
}

function listDoctrineJudgments(
  db: Database,
  filterColumn: 'session_id' | 'instruction_id',
  filterValue: string,
): DoctrineJudgmentView[] {
  const columns = tableColumns(db, 'caravan_doctrine_judgments');
  if (!columns.has(filterColumn)) return [];
  const metadataExpr = ['instruction_id', 'tool_name', 'action_scope', ...REPRODUCTION_COLUMN_NAMES, ...MATERIALS_COLUMN_NAMES]
    .map(column => columns.has(column) ? column : `NULL AS ${column}`)
    .join(', ');
  if (columns.size === 0) {
    return [];
  }
  const gateVerdictExpr = columns.has('gate_verdict') ? 'gate_verdict' : 'NULL AS gate_verdict';
  const gateReasonsExpr = columns.has('gate_reasons_json')
    ? 'gate_reasons_json'
    : 'NULL AS gate_reasons_json';
  const delegatedAtExpr = columns.has('delegated_at') ? 'delegated_at' : 'NULL AS delegated_at';
  // 列を持たない旧 DB は「空の申告」に倒す（列の DEFAULT と同じ扱い。NULL を返すと
  // 「未申告」という第 3 の状態が読み取り側に生まれる）
  const underspecifiedExpr = columns.has('underspecified_points_json')
    ? 'underspecified_points_json'
    : `'[]' AS underspecified_points_json`;
  const rows = db
    .prepare(
      `SELECT id, session_id, subject, agent_judgment, coverage, citations_json,
              ${gateVerdictExpr}, ${gateReasonsExpr}, human_decision, judged_at, decided_at,
              ${delegatedAtExpr}, ${underspecifiedExpr}, ${metadataExpr}
         FROM caravan_doctrine_judgments
        WHERE ${filterColumn} = ?
        ORDER BY judged_at ASC, id ASC`,
    )
    .all(filterValue) as Array<{
    instruction_id: string | null;
    tool_name: string | null;
    action_scope: string | null;
    gate_inputs_json: string | null;
    model_id: string | null;
    doctrine_versions_json: string | null;
    human_reason: string | null;
    human_premises_json: string | null;
    materials_json: string | null;
    artifact_versions_json: string | null;
    id: number;
    session_id: string;
    subject: string;
    agent_judgment: AgentJudgment;
    coverage: Coverage;
    citations_json: string | null;
    gate_verdict: 'delegable' | 'escalate' | null;
    gate_reasons_json: string | null;
    human_decision: HumanDecision | null;
    judged_at: string;
    decided_at: string | null;
    delegated_at: string | null;
    underspecified_points_json: string | null;
  }>;

  // 解消記録 (DCT-19)。読み取り専用経路のためテーブル不在は「解消なし」に倒す
  const hasResolutions = tableColumns(db, 'caravan_doctrine_point_resolutions').size > 0;
  const selectResolutions = hasResolutions
    ? db.prepare(
        `SELECT point_text, answer_text, resolved_at FROM caravan_doctrine_point_resolutions WHERE judgment_id = ? ORDER BY id ASC`,
      )
    : null;

  return rows.map((row) => {
    const citations = parseJsonArrayColumn<ResolvedCitation>('citations_json', row.citations_json);
    const reasons = parseJsonArrayColumn<string>('gate_reasons_json', row.gate_reasons_json);
    const underspecified = parseJsonArrayColumn<string>(
      'underspecified_points_json',
      row.underspecified_points_json,
    );
    const pointResolutions =
      selectResolutions === null
        ? []
        : (
            selectResolutions.all(row.id) as Array<{
              point_text: string;
              answer_text: string;
              resolved_at: string;
            }>
          ).map((r) => ({ point: r.point_text, answer: r.answer_text, resolvedAt: r.resolved_at }));
    const gateInputs = parseNullableJsonColumn<GateInputs>(
      'gate_inputs_json',
      row.gate_inputs_json,
      isPlainObject,
      'an object',
    );
    const doctrineVersions = parseNullableJsonColumn<StoredDoctrineVersion[]>(
      'doctrine_versions_json',
      row.doctrine_versions_json,
      Array.isArray,
      'an array',
    );
    const humanPremises = parseNullableJsonColumn<string[]>(
      'human_premises_json',
      row.human_premises_json,
      Array.isArray,
      'an array',
    );
    const materials = parseNullableJsonColumn<StoredApprovalMaterials>(
      'materials_json',
      row.materials_json,
      isPlainObject,
      'an object',
    );
    const artifactVersions = parseNullableJsonColumn<StoredArtifactVersion[]>(
      'artifact_versions_json',
      row.artifact_versions_json,
      Array.isArray,
      'an array',
    );
    const errors = [
      citations.error,
      reasons.error,
      underspecified.error,
      gateInputs.error,
      doctrineVersions.error,
      humanPremises.error,
      materials.error,
      artifactVersions.error,
    ].filter(
      (e): e is string => e !== null,
    );
    return {
      instructionId: row.instruction_id,
      toolName: row.tool_name,
      actionScope: row.action_scope,
      id: row.id,
      sessionId: row.session_id,
      subject: row.subject,
      agentJudgment: row.agent_judgment,
      coverage: row.coverage,
      citations: citations.value,
      gateVerdict: row.gate_verdict,
      gateReasons: reasons.value,
      humanDecision: row.human_decision,
      judgedAt: row.judged_at,
      decidedAt: row.decided_at,
      delegatedAt: row.delegated_at,
      underspecifiedPoints: underspecified.value,
      pointResolutions,
      gateInputs: gateInputs.value,
      modelId: row.model_id,
      doctrineVersions: doctrineVersions.value,
      humanReason: row.human_reason,
      humanPremises: humanPremises.value,
      materials: materials.value,
      artifactVersions: artifactVersions.value,
      parseError: errors.length === 0 ? null : errors.join('; '),
    };
  });
}

/**
 * 承認済み条項 (canon) または明文規約 (canon_by_document) の引用を 1 件以上持つか。
 * 本機能より前に記録されたレコードは approval を持たないため canon 接地なしと数える
 * (記録時点で承認状態を検査していないものを遡って canon 扱いにしない)。
 */
function hasCanonCitation(citationsJson: string): boolean {
  const citations = JSON.parse(citationsJson) as ReadonlyArray<{ approval?: string }>;
  return citations.some((c) => c.approval === 'canon' || c.approval === 'canon_by_document');
}

/** 一致率集計の入力行。(session_id, subject) は過渡期の memory / trail 重複排除キー。 */
export interface DoctrineAgreementRow {
  readonly session_id: string;
  readonly subject: string;
  readonly agent_judgment: AgentJudgment;
  readonly coverage: Coverage;
  readonly human_decision: HumanDecision | null;
  readonly citation_count: number;
  readonly resolved_count: number;
  readonly citations_json: string;
  readonly gate_verdict: 'delegable' | 'escalate' | null;
  readonly delegated_at: string | null;
  readonly underspecified_points_json: string;
  /** 解消済み論点の JSON 配列 (DCT-19)。テーブルを持たない旧 DB は '[]' */
  readonly resolved_points_json: string;
}

/**
 * 一致率集計の入力行を読む（**読み取り専用**。ensure も DDL も行わない）。
 * テーブル不在は空配列、後付け列（gate_verdict / delegated_at）の不在は NULL 扱い
 * （listDoctrineJudgmentsBySession と同じ縮退耐性）。
 */
export function fetchDoctrineAgreementRows(
  db: Database,
  range: { readonly since?: string; readonly until?: string } = {},
): DoctrineAgreementRow[] {
  const columns = tableColumns(db, 'caravan_doctrine_judgments');
  if (columns.size === 0) return [];
  const gateVerdictExpr = columns.has('gate_verdict') ? 'gate_verdict' : 'NULL AS gate_verdict';
  const delegatedAtExpr = columns.has('delegated_at') ? 'delegated_at' : 'NULL AS delegated_at';
  // 移行過渡期の activity.db 側は列を持たない。空の申告に倒すことで、旧レコードは
  // 従来どおり一致率の分母に入る（遡って分母から外し、自分に有利に再計算しない）
  const underspecifiedExpr = columns.has('underspecified_points_json')
    ? 'underspecified_points_json'
    : `'[]' AS underspecified_points_json`;
  // DCT-19: 解消済み論点。テーブルを持たない DB（移行過渡期の activity.db 側等）は
  // 「解消なし」に倒す（解消を勝手に補って分母を動かさない）
  const resolvedExpr =
    tableColumns(db, 'caravan_doctrine_point_resolutions').size > 0
      ? `COALESCE((SELECT json_group_array(r.point_text) FROM caravan_doctrine_point_resolutions r WHERE r.judgment_id = caravan_doctrine_judgments.id), '[]') AS resolved_points_json`
      : `'[]' AS resolved_points_json`;
  const conditions: string[] = [];
  const params: string[] = [];
  if (range.since !== undefined) {
    conditions.push('judged_at >= ?');
    params.push(range.since);
  }
  if (range.until !== undefined) {
    conditions.push('judged_at <= ?');
    params.push(range.until);
  }
  const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT session_id, subject, agent_judgment, coverage, human_decision, citation_count, resolved_count, citations_json, ${gateVerdictExpr}, ${delegatedAtExpr}, ${underspecifiedExpr}, ${resolvedExpr} FROM caravan_doctrine_judgments${where}`,
    )
    .all(...params) as DoctrineAgreementRow[];
}

/**
 * memory 側と trail 側（移行過渡期の残存）の行を (session_id, subject) で重複排除して結合する。
 * memory 側優先 — 移設後の新規記録・マージ済みの人の判断が正のため。
 */
export function mergeDoctrineAgreementRows(
  caravanRows: readonly DoctrineAgreementRow[],
  trailRows: readonly DoctrineAgreementRow[],
): DoctrineAgreementRow[] {
  const seen = new Set(caravanRows.map((r) => `${r.session_id} ${r.subject}`));
  const merged = [...caravanRows];
  for (const row of trailRows) {
    if (!seen.has(`${row.session_id} ${row.subject}`)) merged.push(row);
  }
  return merged;
}

/**
 * 未確定論点の申告の読み取り結果 (DCT-14)。**破損を「申告あり」に畳まない**。
 *
 * 破損を申告ありに倒すと当該行が一致率の分母から外れ、**破損が起きるほど
 * `agreementRate` が良く出る**（差し戻しを駆動する指標が壊れる方向に動く）。
 * かといって空扱いにすると指示不足を較正の失敗として数えてしまう。
 * どちらにも倒さず、分母には残しつつ (= 一致率は下がる方向にしか動かない)
 * 別カウントで可視化する。
 */
type DeclarationState = 'empty' | 'declared' | 'resolved' | 'unreadable';

function readDeclaration(row: DoctrineAgreementRow): DeclarationState {
  const parsed = parseJsonArrayColumn<string>(
    'underspecified_points_json',
    row.underspecified_points_json,
  );
  if (parsed.error !== null) {
    return 'unreadable';
  }
  if (parsed.value.length === 0) {
    return 'empty';
  }
  // DCT-19: 全論点に人の回答が記録済みなら `resolved`。解消記録の破損は「未解消」に倒す
  // （解消を勝手に補うと一致率の分母が自分に有利に動く）
  const resolved = parseJsonArrayColumn<string>('resolved_points_json', row.resolved_points_json);
  if (resolved.error !== null) {
    return 'declared';
  }
  const resolvedSet = new Set(resolved.value);
  return parsed.value.every((point) => resolvedSet.has(point)) ? 'resolved' : 'declared';
}

export function aggregateDoctrineAgreement(rows: readonly DoctrineAgreementRow[]): DoctrineAgreementMetrics {
  const total = rows.length;
  const declarations = new Map(rows.map((r) => [r, readDeclaration(r)] as const));
  // 申告件数は解消済みを含む（申告の事実は解消では消えない。instructionGapRate も同じ分子）
  const underspecifiedRows = rows.filter(
    (r) => declarations.get(r) === 'declared' || declarations.get(r) === 'resolved',
  );
  const underspecifiedResolved = rows.filter((r) => declarations.get(r) === 'resolved').length;
  const unreadableDeclarations = rows.filter((r) => declarations.get(r) === 'unreadable').length;
  const decided = rows.filter((r) => r.human_decision !== null).length;
  const delegatedRows = rows.filter((r) => r.delegated_at !== null);
  const delegatedAudited = delegatedRows.filter((r) => r.human_decision !== null).length;
  const pending = rows.filter(
    (r) => r.human_decision === null && r.delegated_at === null,
  ).length;
  const agreementTargets = rows.filter(
    (r) =>
      r.coverage === 'covered' &&
      r.human_decision !== null &&
      r.agent_judgment !== 'escalate' &&
      declarations.get(r) !== 'declared',
  );
  const matched = agreementTargets.filter(
    (r) =>
      (r.agent_judgment === 'approve' && r.human_decision === 'approve') ||
      (r.agent_judgment === 'reject' && r.human_decision === 'reject'),
  ).length;
  const escalations = rows.filter(
    (r) => r.agent_judgment === 'escalate' || r.coverage !== 'covered',
  ).length;
  const citationTotal = rows.reduce((sum, r) => sum + r.citation_count, 0);
  const citationResolved = rows.reduce((sum, r) => sum + r.resolved_count, 0);
  const coveredRows = rows.filter((r) => r.coverage === 'covered');
  const canonGrounded = coveredRows.filter((r) => hasCanonCitation(r.citations_json)).length;
  const gatedRows = rows.filter((r) => r.gate_verdict !== null);
  const delegable = gatedRows.filter((r) => r.gate_verdict === 'delegable').length;

  return {
    total,
    decided,
    pending,
    delegated: delegatedRows.length,
    delegatedAudited,
    agreementRate: agreementTargets.length > 0 ? matched / agreementTargets.length : null,
    underspecified: underspecifiedRows.length,
    underspecifiedResolved,
    unreadableDeclarations,
    instructionGapRate: total > 0 ? underspecifiedRows.length / total : null,
    escalationRate: total > 0 ? escalations / total : null,
    citationResolutionRate: citationTotal > 0 ? citationResolved / citationTotal : null,
    canonGroundedRate: coveredRows.length > 0 ? canonGrounded / coveredRows.length : null,
    delegableRate: gatedRows.length > 0 ? delegable / gatedRows.length : null,
  };
}

/**
 * 材料の欠けた人の承認の警告の reason（trail-caravan-book の JudgmentLogWarningKind 'missing_materials'）。
 * 取り込みは caravan_failed_items.reason に警告の種類をそのまま入れる。
 */
export const MISSING_MATERIALS_REASON = 'missing_materials';

/**
 * 判断ログの取り込み警告（caravan_failed_items の指定 scope）のうち、読めない申告に数えるものの件数。
 * **読み取り専用**。テーブルが無い DB（取り込み前・旧 DB）は 0。
 *
 * 材料の欠けた人の承認（missing_materials）は除く。承認自体は読めており、材料の規則より前の承認が
 * すべて該当するため、数えると unreadableDeclarations が恒常的に 0 にならず一致率の解釈が永久に保留になる。
 * その件数は {@link countJudgmentLogMissingMaterials} が別に返す。
 */
export function countJudgmentLogIngestWarnings(db: Database, scope: string): number {
  if (tableColumns(db, 'caravan_failed_items').size === 0) return 0;
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM caravan_failed_items WHERE scope = ? AND reason IS NOT ?`)
    .get(scope, MISSING_MATERIALS_REASON) as { n: number };
  return row.n;
}

/** 判断の材料か成果物版の欠けた人の承認の件数（caravan_failed_items の指定 scope）。**読み取り専用**。 */
export function countJudgmentLogMissingMaterials(db: Database, scope: string): number {
  if (tableColumns(db, 'caravan_failed_items').size === 0) return 0;
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM caravan_failed_items WHERE scope = ? AND reason = ?`)
    .get(scope, MISSING_MATERIALS_REASON) as { n: number };
  return row.n;
}

/** 互換 API: 単一 DB の読み + 集計。**読み取り専用**（ensure・移行を行わない）。 */
export function getDoctrineAgreementDirect(
  db: Database,
  range: { readonly since?: string; readonly until?: string } = {},
): DoctrineAgreementMetrics {
  return aggregateDoctrineAgreement(fetchDoctrineAgreementRows(db, range));
}
