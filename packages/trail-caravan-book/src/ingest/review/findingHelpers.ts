import { KNOWN_FILE_EXT_SOURCE, normalizeTargetPath } from './normalizeTargetPath';

// ── Shared types ──────────────────────────────────────────────────────────────

export type ParsedFinding = {
  finding_index: number;
  target_file_path: string | null;
  target_symbol: string | null;
  target_line_start: number | null;
  target_line_end: number | null;
  category: 'design' | 'a11y' | 'security' | 'perf' | 'naming' | 'spec' | 'logic' | 'other';
  severity: 'info' | 'warn' | 'error';
  finding_text: string;
  suggestion_text: string;
  chapter_path: string;
  /**
   * code-review-checklist スキルの観点キー。'§14' 等の章番号 / 'none'（該当章なし）/
   * null（マーカー未記載＝未記録）。章番号は旧 code-quality.md と同一体系。
   */
  checklist_ref: string | null;
};

// ── Shared helpers ────────────────────────────────────────────────────────────

/**
 * 指摘群の最大重大度を返す（error > warn > info）。caravan_reviews.severity_overall に使う。
 * 指摘が無ければ 'info'。
 */
export function maxSeverity(
  findings: ReadonlyArray<{ severity: ParsedFinding['severity'] }>,
): ParsedFinding['severity'] {
  let result: ParsedFinding['severity'] = 'info';
  for (const f of findings) {
    if (f.severity === 'error') return 'error';
    if (f.severity === 'warn') result = 'warn';
  }
  return result;
}

/**
 * Category inference from chapter title. どの語にも当たらなければ 'other'。
 * Note: a11y is checked before design so that コントラスト (a11y) takes precedence
 * over カラー (design) when both appear in the same title.
 */
export function inferCategory(chapterTitle: string): ParsedFinding['category'] {
  if (/アクセシビリティ|aria|コントラスト|キーボード|フォーカス/i.test(chapterTitle)) return 'a11y';
  if (/カラー|タイポグラフィ|CTA|レイアウト|余白|デザイン/i.test(chapterTitle)) return 'design';
  if (/XSS|SQL injection|認証|認可|機密情報|セキュリティ/i.test(chapterTitle)) return 'security';
  if (/パフォーマンス|レンダリング|キャッシュ|バンドルサイズ/i.test(chapterTitle)) return 'perf';
  if (/命名|スタイル|可読性/i.test(chapterTitle)) return 'naming';
  if (/仕様|spec|要件/i.test(chapterTitle)) return 'spec';
  if (/ロジック|条件分岐|Off-by-one|例外/i.test(chapterTitle)) return 'logic';
  return 'other';
}

/**
 * Severity inference from chapter body text.
 *
 * 優先順位 (上位を満たした時点で確定):
 * 1. admonition `> [!CAUTION]` / `> [!WARNING]` → error
 * 2. body キーワード (セキュリティ侵害 / XSS / Critical 等) → error
 * 3. admonition `> [!IMPORTANT]` / `**注意:**` → warn
 * 4. body キーワード (NULL ref / 非推奨 / 競合状態 等) → warn
 * 5. body キーワード (命名 / 可読性 等) → info (明示)
 * 6. default → info
 */
const ERROR_KEYWORDS_RE =
  /Critical|致命的|セキュリティ侵害|データ漏洩|XSS|SQL injection|RCE|認証バイパス|権限昇格/i;
const WARN_KEYWORDS_RE =
  /NULL ref|null 参照|競合状態|race condition|off-by-one|非推奨|deprecated|メモリリーク|memory leak|未定義動作/i;
const INFO_KEYWORDS_RE = /命名|可読性|リファクタリング|refactor|スタイル/i;

export function inferSeverity(chapterBody: string): ParsedFinding['severity'] {
  if (/^>\s*\[!CAUTION\]|^>\s*\[!WARNING\]/m.test(chapterBody)) {
    return 'error';
  }
  if (ERROR_KEYWORDS_RE.test(chapterBody)) {
    return 'error';
  }
  if (/(?:^>\s*\[!IMPORTANT\]|\*\*注意:\*\*)/m.test(chapterBody)) {
    return 'warn';
  }
  if (WARN_KEYWORDS_RE.test(chapterBody)) {
    return 'warn';
  }
  if (INFO_KEYWORDS_RE.test(chapterBody)) {
    return 'info';
  }
  return 'info';
}

/**
 * Extract backtick-enclosed paths from a line.
 *
 * バッククォート内容を無検証で返してはならない。`レビュー対象:` 行とセッションの
 * user prompt から呼ばれるため、無検証だと散文・コマンド行・URL がそのまま
 * `target_refs` と既定 target になる（本番 caravan-book.db にその実例が残っている）。
 * `normalizeTargetPath` を通し、パスとして成立するものだけを返す。
 */
export function extractBacktickPaths(line: string): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const re = /`([^`]+)`/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const normalized = normalizeTargetPath(m[1]);
    if (normalized === null || seen.has(normalized.path)) continue;
    seen.add(normalized.path);
    paths.push(normalized.path);
  }
  return paths;
}

export type ChapterBlock = {
  heading: string;
  lines: string[];
};

/**
 * Split body lines into chapter blocks keyed by ## / ### headings.
 * Lines before the first heading are collected under a synthetic '' heading.
 */
export function splitIntoChapters(bodyLines: string[]): ChapterBlock[] {
  const chapters: ChapterBlock[] = [];
  let current: ChapterBlock = { heading: '', lines: [] };

  for (const line of bodyLines) {
    // 空本文の見出し（"## " など）も章境界として扱う。mcp-markdown / markdown-catalog /
    // section-lock-core と同じ解釈に揃える（CommonMark の空 ATX 見出し）。
    const headingMatch = /^#{2,3}\s+(\S.*)?$/.exec(line);
    if (headingMatch) {
      chapters.push(current);
      current = { heading: (headingMatch[1] ?? '').trim(), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  chapters.push(current);
  return chapters;
}

// ── Finding extraction (Sample 0: paired markers) ────────────────────────────

/**
 * 問題マーカーとして認識する語。`**<marker>:**` または `**<marker>**:` の形で
 * 行頭（bullet 接頭辞 `- `/`* `/`+ ` 許容）に現れた場合に finding 開始とみなす。
 */
const PROBLEM_MARKERS = [
  '問題', '問題点', '指摘', '指摘事項', '内容',
  'Issue', 'Problem', 'Finding',
] as const;

/**
 * 提案マーカーとして認識する語。`**<marker>:**` または `**<marker>**:` の形で
 * 行頭（bullet 接頭辞許容）に現れた場合に suggestion 開始とみなす。
 */
const SUGGESTION_MARKERS = [
  '提案', '改善方法', '改善案', '推奨', '推奨修正', '対処案', '修正',
  'Recommendation', 'Suggestion', 'Fix',
] as const;

/** bullet 接頭辞 `- ` / `* ` / `+ ` を吸収する prefix 正規表現片 */
const BULLET_PREFIX = String.raw`(?:[-*+]\s+)?`;

/** `**marker:**` または `**marker**:` 形式の判定正規表現を marker 配列から生成する。 */
function buildMarkerRegex(markers: readonly string[]): RegExp {
  const escaped = markers.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join('|');
  // ^[bullet]? **(marker)[：:]** または **(marker)**[：:]
  return new RegExp(
    String.raw`^${BULLET_PREFIX}\*\*(?:${escaped})[：:]\*\*|^${BULLET_PREFIX}\*\*(?:${escaped})\*\*[：:]`,
    'i',
  );
}

const PROBLEM_LINE_RE = buildMarkerRegex(PROBLEM_MARKERS);
const SUGGESTION_LINE_RE = buildMarkerRegex(SUGGESTION_MARKERS);

/** 行頭マーカー（bullet + `**marker:**` or `**marker**:`）を除去して残りを返す */
function stripMarker(line: string, markers: readonly string[]): string {
  const escaped = markers.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join('|');
  const re = new RegExp(
    String.raw`^${BULLET_PREFIX}\*\*(?:${escaped})[：:]\*\*|^${BULLET_PREFIX}\*\*(?:${escaped})\*\*[：:]`,
    'i',
  );
  return line.replace(re, '').trim();
}

/**
 * Given the lines of a chapter, extract all (problem, suggestion) pairs.
 * Returns an array of [findingText, suggestionText] tuples.
 *
 * 認識する書式（行頭 bullet 接頭辞 `- ` 等を許容）:
 * - `**問題:** ... **提案:** ...` （既存）
 * - `**問題点:** / **内容:** / **指摘:** ...` 等の問題マーカー
 * - `**改善方法:** / **推奨修正:** / **対処案:** / **修正:** ...` 等の提案マーカー
 * - `- **内容**:` のように bullet 接頭辞付き（Sample 1 形式）
 */
/** 行走査の読み位置。ヘルパーが進めた位置を呼び出し側と共有する。 */
type LineCursor = { index: number };

/**
 * 問題マーカー行から 1 ペア（問題本文・提案本文）を切り出す。
 * cursor は次の走査開始位置（＝切り出しの終端）まで進む。
 */
function extractPairAt(lines: string[], cursor: LineCursor): [string, string] {
  const isProblemLine = (l: string) => PROBLEM_LINE_RE.test(l);
  const isSuggestionLine = (l: string) => SUGGESTION_LINE_RE.test(l);

  const findingLines: string[] = [];
  const problemRest = stripMarker(lines[cursor.index], PROBLEM_MARKERS);
  if (problemRest) findingLines.push(problemRest);
  cursor.index++;

  while (
    cursor.index < lines.length &&
    !isSuggestionLine(lines[cursor.index]) &&
    !isProblemLine(lines[cursor.index])
  ) {
    findingLines.push(lines[cursor.index]);
    cursor.index++;
  }

  const suggestionLines: string[] = [];
  if (cursor.index < lines.length && isSuggestionLine(lines[cursor.index])) {
    const suggestionRest = stripMarker(lines[cursor.index], SUGGESTION_MARKERS);
    if (suggestionRest) suggestionLines.push(suggestionRest);
    cursor.index++;

    while (
      cursor.index < lines.length &&
      !isProblemLine(lines[cursor.index]) &&
      !isSuggestionLine(lines[cursor.index])
    ) {
      suggestionLines.push(lines[cursor.index]);
      cursor.index++;
    }
  }

  return [findingLines.join('\n').trim(), suggestionLines.join('\n').trim()];
}

export function extractProblemSuggestionPairs(lines: string[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  const isProblemLine = (l: string) => PROBLEM_LINE_RE.test(l);

  const cursor: LineCursor = { index: 0 };
  while (cursor.index < lines.length) {
    if (isProblemLine(lines[cursor.index])) {
      pairs.push(extractPairAt(lines, cursor));
    } else {
      cursor.index++;
    }
  }

  return pairs;
}

// ── Finding extraction (Sample 2/3: numbered findings) ───────────────────────

/** Sample 2/3 の境界判定: `🟡 **N. title**` または `**N. title**` */
// ⚠️ は U+26A0 + U+FE0F の合成絵文字。文字クラス内に入れると U+FE0F(異体字セレクタ)
// 単独や U+26A0 単独にもマッチしてしまうため、合成文字は交替として外に出す (S5868)。
const NUMBERED_BOUNDARY_RE =
  /^(?:(?:⚠️|[\p{Emoji_Presentation}\u{1F534}\u{1F7E1}\u{1F7E2}\u{1F535}\u{26AB}\u{26AA}])\s*)?\*\*(\d+)\.\s+(\S.*)?\*\*\s*$/u;

/**
 * Sample 2/3 の suggestion インラインマーカー（bold なし、コロン必須）。
 * 例: `修正: ...` `対処案: ...` `提案: ...` `推奨: ...` `改善方法: ...`
 */
const INLINE_SUGGESTION_RE = /^(?:修正|対処案|提案|推奨|改善方法|改善案|推奨修正|Fix|Suggestion|Recommendation)[：:]\s*/i;

export type NumberedFinding = {
  title: string;
  finding: string;
  suggestion: string;
};

/**
 * chapter 本文から番号付き finding（Sample 2: emoji + `**N. title**` / Sample 3: `**N. title**`）を抽出する。
 *
 * - 境界線（`🟡 **N. title**` 等）で finding を区切る
 * - 各 finding 内で `修正:` / `対処案:` 等のインライン suggestion 行を suggestion として切り出す
 * - suggestion マーカー以降 (chapter 終端 or 次境界まで) を suggestion 本文
 */
export function extractNumberedFindings(lines: string[]): NumberedFinding[] {
  const results: NumberedFinding[] = [];
  let current: NumberedFinding | null = null;
  let inSuggestion = false;
  const findingLines: string[] = [];
  const suggestionLines: string[] = [];

  const flush = () => {
    if (current == null) return;
    current.finding = findingLines.join('\n').trim();
    current.suggestion = suggestionLines.join('\n').trim();
    results.push(current);
    current = null;
    inSuggestion = false;
    findingLines.length = 0;
    suggestionLines.length = 0;
  };

  for (const line of lines) {
    const boundaryMatch = NUMBERED_BOUNDARY_RE.exec(line.trim());
    if (boundaryMatch) {
      flush();
      current = { title: (boundaryMatch[2] ?? '').trim(), finding: '', suggestion: '' };
      continue;
    }
    if (current == null) continue; // skip lines before first boundary

    const inlineSuggestionMatch = INLINE_SUGGESTION_RE.exec(line);
    if (inlineSuggestionMatch && !inSuggestion) {
      inSuggestion = true;
      const rest = line.replace(INLINE_SUGGESTION_RE, '').trim();
      if (rest) suggestionLines.push(rest);
      continue;
    }

    if (inSuggestion) {
      suggestionLines.push(line);
    } else {
      findingLines.push(line);
    }
  }
  flush();

  return results;
}

// ── Severity inference from heading (Sample 3 chapter name → severity) ───────

/**
 * chapter 見出しの severity 表現から severity を推論する。
 * - Critical / 重大 / Error → 'error'
 * - Important / 重要 / Warning → 'warn'
 * - Suggestion / 推奨 / Info / 軽微 → 'info'
 * - その他 → 'info' (default)
 */
export function inferSeverityFromHeading(heading: string): ParsedFinding['severity'] {
  if (/Critical|重大|Error|エラー/i.test(heading)) return 'error';
  if (/Important|重要|Warning|警告/i.test(heading)) return 'warn';
  if (/Suggestion|推奨|Info|軽微|情報/i.test(heading)) return 'info';
  return 'info';
}

/**
 * レビュー指摘の書式（anytime-doc-authoring §2.5）が定める明示メタ行 `- 重大度: <level>` / `severity: <level>`
 * を解析する。行頭（bullet `- `/`* `/`+ ` と bold `**...**` を許容）に現れた最初のマーカーを
 * 採用する。明示マーカーが無ければ null を返し、呼び出し側はキーワード/見出し推論へ
 * フォールバックする。
 *
 * level の語彙:
 * - error: error / エラー / critical / 致命的 / 重大
 * - warn:  warn / warning / 警告 / 重要 / 注意
 * - info:  info / 情報 / 軽微 / minor / low
 *
 * `^` は multiline で行頭に限定し、加えて fenced code block(``` ... ```)を除去するため、
 * code 内の行頭 `重大度: ...` も誤検出しない。
 */
const SEVERITY_MARKER_RE = new RegExp(
  String.raw`^${BULLET_PREFIX}\*{0,2}(?:重大度|severity)\*{0,2}\s*[：:]\s*\*{0,2}\s*([^\n*]+)`,
  'im',
);

/** fenced code block(``` ... ```)を除去する。code 内の行頭 `重大度:` 誤検出を防ぐ。 */
const FENCED_BLOCK_RE = /```[\s\S]*?```/g;

export function parseSeverityMarker(body: string): ParsedFinding['severity'] | null {
  const m = SEVERITY_MARKER_RE.exec(body.replace(FENCED_BLOCK_RE, ''));
  if (!m) return null;
  const value = m[1].trim().toLowerCase();
  // `重大` は ラベル語 `重大度` の部分文字列。値側に `重大度` が連結した場合の誤分類を
  // 否定先読み `重大(?!度)` で除外する。
  if (/error|エラー|critical|致命的|重大(?!度)/i.test(value)) return 'error';
  if (/warn|warning|警告|重要|注意/i.test(value)) return 'warn';
  if (/info|情報|軽微|minor|low/i.test(value)) return 'info';
  return null;
}

const CATEGORIES: readonly ParsedFinding['category'][] = [
  'design', 'a11y', 'security', 'perf', 'naming', 'spec', 'logic', 'other',
];

const CATEGORY_MARKER_RE = new RegExp(
  String.raw`^${BULLET_PREFIX}\*{0,2}(?:カテゴリ|category)\*{0,2}\s*[：:]\s*\*{0,2}\s*([^\n*]+)`,
  'im',
);

/**
 * レビュー指摘の書式（anytime-doc-authoring §2.5）のメタデータ 2 行目 `- カテゴリ: logic` を解析する。
 * 語彙（8 値）に一致しない値・マーカー無しは null を返し、呼び出し側は見出し推論へ委ねる。
 */
export function parseCategoryMarker(body: string): ParsedFinding['category'] | null {
  const m = CATEGORY_MARKER_RE.exec(body.replace(FENCED_BLOCK_RE, ''));
  if (!m) return null;
  const value = m[1].trim().toLowerCase();
  return CATEGORIES.find((c) => c === value) ?? null;
}

/**
 * finding 1 件のカテゴリを決める。Route A / Route B の共通ロジック。
 *
 * チャプターのマーカーは、finding が 1 件のときだけ使う（{@link resolveFindingTarget} と同じ理由）。
 * 複数あるときに提案文を見ないのは、次の finding のメタデータ行が前の提案文の末尾に入るため。
 */
export function resolveFindingCategory(input: {
  readonly heading: string;
  readonly chapterBody: string;
  readonly findingText: string;
  readonly chapterFindingCount: number;
}): ParsedFinding['category'] {
  const source = input.chapterFindingCount === 1 ? input.chapterBody : input.findingText;
  return parseCategoryMarker(source) ?? inferCategory(input.heading);
}

/**
 * レビュー指摘の書式（anytime-doc-authoring §2.5）のメタデータ 4 行目 `- 観点: §14` / `checklist: none` を解析する。
 * 行頭（bullet / bold 許容）の最初のマーカーを採用する。値の正規化:
 * - `§<数字>(.<数字>)?` で始まる → 章番号のみ残して返す（後続のラベル文は捨てる）
 * - none / なし / 該当なし → 'none'（明示的にチェックリスト外＝観点の穴の候補）
 * - それ以外・マーカー無し → null（未記録。旧データ・未対応レビュアーと同じ扱い）
 */
const CHECKLIST_REF_MARKER_RE = new RegExp(
  String.raw`^${BULLET_PREFIX}\*{0,2}(?:観点|checklist)\*{0,2}\s*[：:]\s*\*{0,2}\s*([^\n*]+)`,
  'im',
);

export function parseChecklistRefMarker(body: string): string | null {
  const m = CHECKLIST_REF_MARKER_RE.exec(body.replace(FENCED_BLOCK_RE, ''));
  if (!m) return null;
  const value = m[1].trim();
  if (/^(?:none|なし|該当なし)$/i.test(value)) return 'none';
  const ref = /^§\s*(\d+(?:\.\d+)?)/.exec(value);
  if (ref) return `§${ref[1]}`;
  return null;
}

/**
 * レビュー指摘の書式（anytime-doc-authoring §2.5）のメタデータ 3 行目 `- **対象**: \`packages/x/y.ts:12\`` を解析する。
 *
 * このマーカーは書式が「必須・順序固定」と宣言しているのに、長らくどのパーサも
 * 読んでいなかった。対象は 問題/提案 本文からの推測（`extractTargetFromFinding`）だけで
 * 決まっており、メタデータ行は heading と `**問題:**` の間にあるため本文に含まれない。
 * 結果として、書式どおり対象を書いたレビューでも `target_file_path` が NULL になり、
 * 対処コミットの自動リンク（`linkAddresses`）の母集合から外れていた。
 *
 * 見つからない・パスとして成立しない値は null を返し、呼び出し側の本文推測へ委ねる。
 */
const TARGET_MARKER_RE = new RegExp(
  String.raw`^${BULLET_PREFIX}\*{0,2}(?:対象|target)\*{0,2}\s*[：:]\s*(.+)$`,
  'im',
);

export function parseTargetMarker(body: string): string | null {
  const m = TARGET_MARKER_RE.exec(body.replace(FENCED_BLOCK_RE, ''));
  if (!m) return null;
  const value = m[1].trim();
  // バッククォート内を優先する。書式は `path:line` を想定しており、
  // 素の値には「〜の周辺」のような散文が続くことがある。
  const backticked = extractBacktickPaths(value);
  if (backticked.length > 0) return backticked[0];
  return normalizeTargetPath(value)?.path ?? null;
}

// ── Target file path extraction from finding body ────────────────────────────

/**
 * finding 本文・タイトル・suggestion 等のテキスト塊から最も「これがターゲットファイル」
 * と判断できる相対パスを抽出する。
 *
 * 優先順位:
 * 1. `packages/<pkg>/...` (backtick 内/外問わず)
 * 2. `src/...` / `tests?/...` / `spec/...` (backtick 内/外問わず)
 * 3. backtick 内のその他相対パス（拡張子で判定）
 *
 * 行末や本文中の `:<line>` `:<line>-<line>` サフィックスは除去してパスのみ返す。
 * 一致なしは null。
 */
const FILE_EXT_RE = String.raw`(?:${KNOWN_FILE_EXT_SOURCE})`;
const PATH_TOKEN_RE = new RegExp(
  String.raw`(?:packages\/[\w@.\-]+\/)?(?:src|tests?|spec|scripts|\.github\/workflows|docs|public|migrations)\/[\w./\-]+\.${FILE_EXT_RE}(?::\d+(?:-\d+)?)?`,
  'g',
);

/**
 * 候補文字列を正規化して積む。`normalizeTargetPath` が拒否した値は積まない。
 */
function pushCandidate(candidates: string[], raw: string): void {
  const normalized = normalizeTargetPath(raw);
  if (normalized !== null) candidates.push(normalized.path);
}

/**
 * URL とグロブを空白で潰してから部分文字列マッチにかける。
 *
 * PATH_TOKEN_RE は部分文字列にマッチするため、潰さずに走らせると
 * `https://github.com/owner/repo/blob/feature/foo/docs/design.md` から `docs/design.md` が、
 * `packages/*​/src/i18n/navigation.ts` から `src/i18n/navigation.ts` が取れてしまう。
 * どちらも「実在しそうな別のパス」であり、拒否されるより質が悪い（誤リンクの原因になる）。
 * 正規化は部分文字列を受け取った時点で文脈を失うので、ここで先に落とす。
 *
 * ただしグロブ判定より**先に** Markdown の強調 `**...**` を剥がす。強調で囲んだパスは
 * `**packages/foo/src/bar.ts:48**` のように `*` を含む 1 トークンになり、グロブとして
 * 丸ごと潰されていた（「太字で対象を書いたレビューだけ対象欠落」という形で本番
 * データに出ていた）。`__` は剥がさない — この monorepo では `__tests__` が普遍的で、
 * 剥がすとパスの方を壊す。単独の `*` は残るので、真のグロブは従来どおり落ちる。
 */
function maskNonPathTokens(text: string): string {
  return text
    .replace(/\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/\S*/g, ' ')
    .replaceAll('**', ' ')
    // 先頭の \S* は [*?] と重なり super-linear になる（Sonar S8786）。
    // 最初の * / ? までを非グロブ文字に限ることで境界を一意にする（一致範囲は同じ）。
    .replace(/[^\s*?]*[*?]\S*/g, ' ');
}

export function extractTargetFromFinding(text: string): string | null {
  if (!text) return null;

  const candidates: string[] = [];

  // 1. backtick で囲まれた中の「パスにマッチした部分」だけを積む。
  //    かつては inner 全体を積んでいたため、パスを 1 個含むだけの複数行シェル実行ログが
  //    丸ごと target_file_path として保存されていた（本番 DB に実在）。
  const btRe = /`([^`]+)`/g;
  let m: RegExpExecArray | null;
  while ((m = btRe.exec(text)) !== null) {
    const inner = maskNonPathTokens(m[1].trim());
    PATH_TOKEN_RE.lastIndex = 0;
    let hit: RegExpExecArray | null;
    while ((hit = PATH_TOKEN_RE.exec(inner)) !== null) {
      pushCandidate(candidates, hit[0]);
    }
  }

  // 2. 本文中のパス（backtick 外）
  const masked = maskNonPathTokens(text);
  PATH_TOKEN_RE.lastIndex = 0;
  let n: RegExpExecArray | null;
  while ((n = PATH_TOKEN_RE.exec(masked)) !== null) {
    pushCandidate(candidates, n[0]);
  }

  if (candidates.length === 0) return null;

  // 優先順位: packages/ > src/ > tests/ / spec/ > その他
  const packagesCand = candidates.find((c) => c.startsWith('packages/'));
  if (packagesCand) return packagesCand;
  const srcCand = candidates.find((c) => c.startsWith('src/'));
  if (srcCand) return srcCand;
  return candidates[0];
}

// ── Bare basename candidates (path-less findings) ────────────────────────────

/**
 * 「文脈として常に言及されるが、指摘の対象ではない」正本ファイル。
 *
 * 指摘本文は規約やメモリの根拠としてこれらを引くことが多く、リポジトリ内で
 * 一意に解決してしまうため、そのまま対象にすると誤リンクの温床になる。
 * 逆にこれらが本当に対象なら、`- **対象**:` 行に明示されるので拾える。
 */
const CONTEXTUAL_BASENAMES: ReadonlySet<string> = new Set([
  'CLAUDE.md',
  'AGENTS.md',
  'README.md',
  'MEMORY.md',
]);

/** ディレクトリ区切りを持たない既知拡張子のファイル名。 */
const BARE_BASENAME_RE = new RegExp(String.raw`^[\w.\-]+\.(?:${KNOWN_FILE_EXT_SOURCE})$`, 'i');

/**
 * 指摘本文から「裸のファイル名」候補を出現順に抽出する。
 *
 * 実データでは、対象パスが空の指摘の大半が `` `cli.ts` `` `` `pipelineWatchdog.ts:33-38` ``
 * のようにファイル名だけを書いている。`extractTargetFromFinding` はディレクトリ接頭辞を
 * 必須にしているため、これらを 1 件も拾えなかった。
 *
 * ここで返すのは**候補**であって対象ではない。リポジトリ相対パスへ落とす責務は
 * `resolveByBasename` が持ち、そこで実在と一意性を検査する（同名ファイルが複数在れば
 * 採用しない）。この分担は `resolveTargetRepo` と同じ「実在で決める、推測しない」方針。
 *
 * バッククォート内に限るのは、散文中の語（`cli.ts が落ちる` の類ではなく、`次の 3 点.md`
 * のような偶然パスに見える日本語）を拾わないため。レビュー本文でファイル名は
 * 例外なくバッククォートで書かれている。
 */
export function extractBasenameCandidates(text: string): string[] {
  if (!text) return [];

  const candidates: string[] = [];
  const seen = new Set<string>();
  const re = /`([^`\n]+)`/g;
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    const normalized = normalizeTargetPath(m[1].trim());
    if (normalized === null) continue;
    if (normalized.absolute || normalized.path.includes('/')) continue;
    if (!BARE_BASENAME_RE.test(normalized.path)) continue;
    if (CONTEXTUAL_BASENAMES.has(normalized.path)) continue;
    if (seen.has(normalized.path)) continue;
    seen.add(normalized.path);
    candidates.push(normalized.path);
  }

  return candidates;
}

/**
 * finding 1 件の対象パスを決める。Route A / Route B の共通ロジック。
 *
 * 優先順位:
 * 1. その finding 自身の本文にある `- **対象**:`
 * 2. チャプター先頭のマーカー — ただし**そのチャプターが finding を 1 件しか生まないとき
 *    に限る**
 * 3. 本文からのパス推測（`extractTargetFromFinding`）
 *
 * 2 の条件を付けるのは、`### N.` 見出しを使わない形式（絵文字＋`**N. タイトル**` 等）だと
 * 複数の finding が 1 チャプターに同居するため。先頭のマーカーを全件へ流用すると、
 * 2 件目以降が別ファイルの指摘でも同じ対象を持ち、`linkAddresses` が無関係なコミットを
 * addressed として確定させる。severity はチャプター粒度で共有しているが、
 * その取り違えは表示の誤りで済むのに対し、target の取り違えは誤リンクという
 * 取り消しにくい記録を生む。影響が非対称なので、粒度を厳しくする（fail-closed）。
 */
export function resolveFindingTarget(input: {
  /** この finding 自身のテキスト（見出し＋問題本文＋提案本文）。 */
  readonly ownText: string;
  /** チャプター全体から取れた `- **対象**:` の値。無ければ null。 */
  readonly chapterTarget: string | null;
  /** 同じチャプターから生まれる finding の件数。 */
  readonly chapterFindingCount: number;
}): string | null {
  return (
    parseTargetMarker(input.ownText) ??
    (input.chapterFindingCount === 1 ? input.chapterTarget : null) ??
    extractTargetFromFinding(input.ownText)
  );
}
