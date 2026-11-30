import { z } from 'zod';
import type { Trust } from '@anytime-markdown/trail-caravan-book/query';

/**
 * 区分の値。trail-caravan-book の TRUSTS を実行時に import しないのは、ツールのテストが
 * `@anytime-markdown/trail-caravan-book/query` を jest.mock で差し替えており、値が undefined になるため。
 * 型だけを import し、区分の過不足は下の型検査で検出する。
 */
const TRUST_VALUES = ['primary', 'agent', 'external'] as const satisfies readonly Trust[];
type MissingTrust = Exclude<Trust, (typeof TRUST_VALUES)[number]>;
// trail-caravan-book に区分が増えたら、ここが型エラーになる
const _allTrustsListed: [MissingTrust] extends [never] ? true : never = true;
void _allTrustsListed;

/**
 * R2（取得系）共通の `exclude_trust` 引数（mcp-trail 要件 FR-22、提案 K3）。
 *
 * 各項目には trust（primary = 機械が書いた事実 / agent = エージェント生成 / external = 外部のモデル・PR 由来）
 * が付く。ゲート役が注入され得る本文を判定材料から外すときに agent・external を指定する。
 * 省略時は何も除外しない（既存の呼び出し側の結果を変えない。2026-11-30 人の判断）。
 */
export const excludeTrustParam = z
  .array(z.enum(TRUST_VALUES))
  .optional()
  .describe(
    'Trust classes to exclude (FR-22). Every item carries trust: primary (machine-recorded fact: commit, code analysis, bug history), agent (agent-written: session reviews, conversations, spec edges), external (external model / PR comment, e.g. Codex reviews). Default: exclude nothing',
  );
