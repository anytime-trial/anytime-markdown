import { CHILD_KEYS_BY_LABEL, interpretEntry, toUtcIso } from './interpretEntry';
import {
  JUDGMENT_LOG_LABELS,
  type JudgmentLogBlock,
  type JudgmentLogChild,
  type JudgmentLogEntry,
  type JudgmentLogLabel,
  type JudgmentLogWarning,
  type JudgmentLogWarningKind,
  type ParsedJudgmentLog,
} from './types';

/**
 * 判断ログ（log.md）を読む純粋関数（spec 31.trail/24 §2）。
 *
 * 書式から外れた行は取り込まず、行番号付きの警告にする。throw はしない（§4.3 fail-open:
 * 1 ブロックが読めなくても他のブロックは取り込む）。セッション ID の無いブロックは、
 * セッションと指示を結べないのでブロックごと落とす。
 *
 * @param sourcePath log.md のパス。親ディレクトリ名（`TASK-YYYYMMDD-<slug>`）をタスク ID にする
 */
export function parseJudgmentLog(markdown: string, sourcePath: string): ParsedJudgmentLog {
  const parser = new JudgmentLogParser();
  const taskId = taskIdFromPath(sourcePath);
  if (taskId === null) {
    parser.warn(0, 'invalid_task_dir', `パス ${sourcePath} の親ディレクトリが TASK-YYYYMMDD-<slug> ではありません`);
  }
  const lines = markdown.split(/\r?\n/);
  const start = frontmatterEnd(lines);
  for (let i = start; i < lines.length; i++) {
    parser.feed(lines[i].trimEnd(), i + 1);
  }
  parser.finish();
  return { taskId, blocks: parser.blocks, warnings: parser.sortedWarnings() };
}

const TASK_DIR = /^TASK-\d{8}-\S+$/;
/** 見出しの種類は 3 つ（spec §2.1）。取り込み先は項目のラベルで決めるので、種類は区別しない。 */
const HEADING = /^## (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) (?:判断ログ|承認記録|レビュー記録)$/;
const SESSION_PREFIX = 'セッション ID:';
const SESSION_LINE =
  /^セッション ID: ([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?:（[^）]*）)?$/;
const ENTRY_LINE = /^- ([^:]+):(?: (.*))?$/;
const CHILD_LINE = /^ {2}- ([^:]+):(?: (.*))?$/;

function taskIdFromPath(sourcePath: string): string | null {
  const parts = sourcePath.split(/[\\/]/).filter((p) => p !== '');
  const dir = parts.at(-2);
  return dir !== undefined && TASK_DIR.test(dir) ? dir : null;
}

/** 先頭の YAML frontmatter（`---` で囲む）を読み飛ばした開始位置。閉じが無ければ 0。 */
function frontmatterEnd(lines: readonly string[]): number {
  if (lines[0]?.trimEnd() !== '---') return 0;
  const close = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
  return close < 0 ? 0 : close + 1;
}

function isLabel(text: string): text is JudgmentLogLabel {
  return JUDGMENT_LOG_LABELS.some((l) => l === text);
}

type ParserState =
  /** 最初の見出しより前 */
  | { readonly kind: 'preamble' }
  /** 見出しを読み、セッション ID 行を待っている */
  | { readonly kind: 'awaiting_session'; readonly headingAt: string; readonly lineNo: number }
  | { readonly kind: 'in_block'; readonly headingAt: string; readonly sessionId: string; readonly lineNo: number }
  /** 書式外の見出し・セッション ID 欠落のブロック。次の見出しまで読まない */
  | { readonly kind: 'skipping' };

interface PendingEntry {
  readonly label: JudgmentLogLabel;
  readonly body: string;
  readonly lineNo: number;
  readonly children: JudgmentLogChild[];
}

class JudgmentLogParser {
  readonly blocks: JudgmentLogBlock[] = [];
  private readonly warnings: JudgmentLogWarning[] = [];
  private state: ParserState = { kind: 'preamble' };
  private entries: JudgmentLogEntry[] = [];
  /** 子項目を付ける先。未知ラベル・書式外の行の後は null（子は orphan_child） */
  private current: PendingEntry | null = null;

  warn(lineNo: number, kind: JudgmentLogWarningKind, message: string): void {
    this.warnings.push({ lineNo, kind, message });
  }

  /** 行番号順（同じ行は発生順）。解釈の警告は項目を閉じた時点で出るため並べ直す。 */
  sortedWarnings(): JudgmentLogWarning[] {
    return this.warnings.map((w, i) => ({ w, i })).sort((a, b) => a.w.lineNo - b.w.lineNo || a.i - b.i).map(({ w }) => w);
  }

  feed(line: string, lineNo: number): void {
    if (line.startsWith('## ')) {
      this.startHeading(line, lineNo);
      return;
    }
    if (line.trim() === '') return;
    switch (this.state.kind) {
      case 'preamble':
        if (!line.startsWith('# ')) this.warn(lineNo, 'outside_block', '判断ログの見出しより前の行です');
        return;
      case 'awaiting_session':
        this.readSession(line, lineNo, this.state);
        return;
      case 'in_block':
        this.readBlockLine(line, lineNo);
        return;
      case 'skipping':
        return;
      default: {
        const exhaustive: never = this.state;
        return exhaustive;
      }
    }
  }

  finish(): void {
    this.closeBlock();
  }

  private startHeading(line: string, lineNo: number): void {
    this.closeBlock();
    const m = HEADING.exec(line);
    const headingAt = m ? toUtcIso(m[1]) : null;
    if (headingAt === null) {
      this.warn(lineNo, 'invalid_heading', '見出しは「## YYYY-MM-DD HH:MM <判断ログ | 承認記録 | レビュー記録>」（UTC）です。次の見出しまで取り込みません');
      this.state = { kind: 'skipping' };
      return;
    }
    this.state = { kind: 'awaiting_session', headingAt, lineNo };
  }

  private readSession(
    line: string,
    lineNo: number,
    state: Extract<ParserState, { kind: 'awaiting_session' }>,
  ): void {
    const m = SESSION_LINE.exec(line);
    if (m) {
      this.state = { kind: 'in_block', headingAt: state.headingAt, sessionId: m[1].toLowerCase(), lineNo: state.lineNo };
      return;
    }
    const at = line.startsWith(SESSION_PREFIX) ? lineNo : state.lineNo;
    this.warn(at, 'missing_session_id', '見出しの直後に「セッション ID: <UUID>」がありません。このブロックは取り込みません');
    this.state = { kind: 'skipping' };
  }

  private readBlockLine(line: string, lineNo: number): void {
    const entry = ENTRY_LINE.exec(line);
    if (entry) {
      this.closeEntry();
      const label = entry[1];
      if (!isLabel(label)) {
        this.warn(lineNo, 'unknown_label', `ラベル「${label}」は判断ログの書式にありません`);
        return;
      }
      this.current = { label, body: (entry[2] ?? '').trim(), lineNo, children: [] };
      return;
    }
    const child = CHILD_LINE.exec(line);
    if (child) {
      this.addChild({ key: child[1].trim(), value: (child[2] ?? '').trim(), lineNo });
      return;
    }
    this.closeEntry();
    this.warn(lineNo, 'invalid_line', '項目「- <ラベル>: <本文>」・子項目「  - <キー>: <値>」の形ではありません');
  }

  private addChild(child: JudgmentLogChild): void {
    if (this.current === null) {
      this.warn(child.lineNo, 'orphan_child', '子項目の親になる項目がありません');
      return;
    }
    this.current.children.push(child);
    // 承認・振り返り訂正の子項目は interpretEntry がキーを検査する
    const allowed = CHILD_KEYS_BY_LABEL[this.current.label];
    if (allowed.length === 0) {
      this.warn(child.lineNo, 'unknown_child_key', `「${this.current.label}」は子項目を取りません`);
    }
  }

  private closeEntry(): void {
    const pending = this.current;
    this.current = null;
    if (pending === null) return;
    const raw = { label: pending.label, body: pending.body, children: pending.children, lineNo: pending.lineNo };
    const { detail, warnings } = interpretEntry(raw);
    this.warnings.push(...warnings);
    this.entries.push({ ...raw, detail });
  }

  private closeBlock(): void {
    this.closeEntry();
    const state = this.state;
    if (state.kind === 'in_block') {
      this.blocks.push({ headingAt: state.headingAt, sessionId: state.sessionId, lineNo: state.lineNo, entries: this.entries });
    } else if (state.kind === 'awaiting_session') {
      this.warn(state.lineNo, 'missing_session_id', '見出しの直後に「セッション ID: <UUID>」がありません。このブロックは取り込みません');
    }
    this.entries = [];
    this.state = { kind: 'skipping' };
  }
}
