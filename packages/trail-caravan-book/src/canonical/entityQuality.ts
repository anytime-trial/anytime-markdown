/**
 * 検索結果に混ぜる価値のない「低情報エンティティ」の判定。
 *
 * 廃止した会話の取り込みはエンティティ名を確定できないとき
 * `undefined` / 「不明のバグ」「未命名のバグ」等のプレースホルダ名で
 * エンティティを生成していた（2026-08-09 実測で active 77 件）。これらは
 * 汎用語彙だけで成り立つため検索の上位を占拠しやすい。
 * 既存の行はグラフに残るため、検索（retrieve / rag）のランク付けから除外する。
 */

const EXACT_PLACEHOLDER = new Set([
  'undefined',
  'unknown',
  'null',
  'n/a',
  'none',
  '不明',
  '無名',
  '未命名',
  '未定',
]);

/** 「<不明系修飾>の<総称>」の全体一致のみ。修飾に続く具体的な説明文は除外しない */
// \s*の?\s* は 2 つの \s* が空白の並びを分け合えるため super-linear（Sonar S8786）。
// 省略可能な「の」を含めて 1 つの任意グループに畳む（受理する文字列の集合は同じ）。
const QUALIFIED_GENERIC = /^(不明|未命名|無名|特定)\s*(?:の\s*)?(バグ|bug|エラー|error|問題|issue)$/i;

const BARE_GENERIC = new Set(['バグ', 'bug', 'エラー', 'error', '問題', 'issue']);

const RESCUE_SUMMARY_MIN_LENGTH = 20;

export function isLowInformationEntity(displayName: string, summary: string): boolean {
  const name = displayName.trim();
  if (name === '') return true; // 名前が無いものは summary の有無によらず表示不能

  if (summary.trim().length >= RESCUE_SUMMARY_MIN_LENGTH) return false;

  const lower = name.toLowerCase();
  if (EXACT_PLACEHOLDER.has(lower)) return true;
  if (BARE_GENERIC.has(lower)) return true;
  return QUALIFIED_GENERIC.test(name);
}
