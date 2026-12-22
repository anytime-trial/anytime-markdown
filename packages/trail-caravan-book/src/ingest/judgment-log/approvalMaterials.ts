import {
  APPROVAL_MATERIAL_KEYS,
  type ApprovalMaterialKey,
  type ArtifactVersion,
  type JudgmentLogChild,
  type JudgmentLogWarningKind,
  type RejectedAlternative,
} from './types';

/**
 * 承認の子項目のうち、判断の材料（根拠・却下案・想定失敗）と成果物版の解釈（spec 31.trail/24 §2.3）。
 * 人の承認か代行かを問わず必須で、欠けたときの扱い（人は missing_materials、代行は invalid_delegation）は
 * interpretEntry が決める。
 */
export interface MaterialsAccumulator {
  rationale: string | null;
  /** `却下案: なし` は空配列。書かれなければ null */
  rejected: RejectedAlternative[] | null;
  premortem: string | null;
  readonly artifactVersions: ArtifactVersion[];
}

export type MaterialProblem = { readonly kind: JudgmentLogWarningKind; readonly text: string } | null;

export function emptyMaterials(): MaterialsAccumulator {
  return { rationale: null, rejected: null, premortem: null, artifactVersions: [] };
}

export function isApprovalMaterialKey(key: string): key is ApprovalMaterialKey {
  return APPROVAL_MATERIAL_KEYS.some((k) => k === key);
}

/**
 * 材料が書かれているか。成果物版は対象（`対象` 子項目）ごとに 1 行が要るので、対象を申告した承認では
 * 全対象の版が揃って初めて書かれたとみなす。1 行だけで足りるとすると、版の分からない成果物を残したまま
 * 代行が成立する（fail-closed に反する）。対象を申告していなければ 1 行以上で足りる。
 */
export function hasMaterial(
  acc: MaterialsAccumulator,
  key: ApprovalMaterialKey,
  targetPaths: readonly string[] | null = null,
): boolean {
  switch (key) {
    case '根拠':
      return acc.rationale !== null;
    case '却下案':
      return acc.rejected !== null;
    case '想定失敗':
      return acc.premortem !== null;
    case '成果物版': {
      if (targetPaths === null || targetPaths.length === 0) return acc.artifactVersions.length > 0;
      const versioned = new Set(acc.artifactVersions.map((v) => v.path));
      return targetPaths.every((p) => versioned.has(p));
    }
    default: {
      const exhaustive: never = key;
      return exhaustive;
    }
  }
}

export function missingMaterials(
  acc: MaterialsAccumulator,
  targetPaths: readonly string[] | null = null,
): ApprovalMaterialKey[] {
  return APPROVAL_MATERIAL_KEYS.filter((key) => !hasMaterial(acc, key, targetPaths));
}

/** `<代替案>。理由: <却下理由>`。代替案に「。」を含めても最後の「。理由: 」で区切る。 */
const REJECTED_VALUE = /^(.+)。理由: (.+)$/;
const REJECTED_NONE = 'なし';
/** パスは '@' を含み得る（`node_modules/@scope`）ので、末尾の版の直前の '@' で区切る。 */
const ARTIFACT_VERSION_VALUE = /^(\/.+)@([0-9a-fA-F]{7,40}|sha256:[0-9a-fA-F]{12})$/;

/**
 * evaluate_doctrine_gate の雛形の置き場所（`<承認してよいとした根拠>` など、山括弧に日本語の説明）。
 * 埋め忘れた雛形を材料として数えると、材料の無い代行が成立してしまう（fail-closed に反する）。
 * `Array<string>` のような山括弧の本文と区別するため、括弧の中に日本語を含むものだけを雛形とみなす。
 */
const ANGLE_BRACKETED = /<[^<>]*>/g;
const JAPANESE_CHAR = /[\u3040-\u30ff\u4e00-\u9fff]/;

function hasTemplatePlaceholder(value: string): boolean {
  return (value.match(ANGLE_BRACKETED) ?? []).some((part) => JAPANESE_CHAR.test(part));
}

function badValue(child: JudgmentLogChild, expected: string): MaterialProblem {
  return { kind: 'invalid_child_value', text: `「${child.key}」の値「${child.value}」は ${expected} ではありません` };
}

/** 材料の子項目 1 件を積む。書式外の値は捨てて警告を返す。根拠と想定失敗は最初の値を使う。 */
export function applyMaterial(acc: MaterialsAccumulator, child: JudgmentLogChild, key: ApprovalMaterialKey): MaterialProblem {
  if (hasTemplatePlaceholder(child.value)) return badValue(child, '雛形の <…> を埋めた本文');
  switch (key) {
    case '根拠':
    case '想定失敗':
      return applySingleLine(acc, child, key === '根拠' ? 'rationale' : 'premortem');
    case '却下案': {
      if (child.value === REJECTED_NONE) {
        acc.rejected ??= [];
        return null;
      }
      const m = REJECTED_VALUE.exec(child.value);
      if (!m) return badValue(child, '「<代替案>。理由: <却下理由>」か「なし」');
      acc.rejected = [...(acc.rejected ?? []), { alternative: m[1].trim(), reason: m[2].trim() }];
      return null;
    }
    case '成果物版': {
      const m = ARTIFACT_VERSION_VALUE.exec(child.value);
      if (!m) return badValue(child, '「<絶対パス>@<コミット SHA | sha256:<先頭 12 桁>>」');
      acc.artifactVersions.push({ path: m[1].trim(), version: m[2].toLowerCase() });
      return null;
    }
    default: {
      const exhaustive: never = key;
      return exhaustive;
    }
  }
}

function applySingleLine(
  acc: MaterialsAccumulator,
  child: JudgmentLogChild,
  field: 'rationale' | 'premortem',
): MaterialProblem {
  if (child.value === '') return badValue(child, '1 行の本文');
  if (acc[field] !== null) return { kind: 'duplicate_child', text: `「${child.key}」が 2 回あります。最初の値を使います` };
  acc[field] = child.value;
  return null;
}
