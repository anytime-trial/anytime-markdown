import * as fs from 'node:fs';
import * as path from 'node:path';
import { readSkillVersionMarker, recordSkillVersion, type InstallSkillLogger } from '@anytime-markdown/vscode-common';

const SKILL_FILE = 'SKILL.md';
const TEMPLATE_FILE = 'SKILL.md.template';
const NOOP_LOGGER: InstallSkillLogger = { info: () => undefined, warn: () => undefined, error: () => undefined };

export interface InstallTemplatedSkillOptions {
  /** `~/.claude` 相当ディレクトリ。テストでは tmp dir を渡す。 */
  readonly claudeDir: string;
  /** 拡張機能のインストール先（context.extensionPath）。同梱 `skills/<skillName>/SKILL.md.template` の探索ベース。 */
  readonly extensionPath: string;
  /** スキル名。`skills/<skillName>/SKILL.md.template` を読み、`<claudeDir>/skills/<skillName>/SKILL.md` に展開する。 */
  readonly skillName: string;
  /** placeholder 置換マップ（例: `{ __NOTE_DIR__: '/path/notes' }`）。 */
  readonly placeholders: Readonly<Record<string, string>>;
  /** true 指定時は既存ファイルが rendered と異なっていても上書きする。 */
  readonly force?: boolean;
  /**
   * 同梱テンプレートの版数（`skills/manifest.json`）。marker の記録版数より大きい、または未記録なら、
   * 差分があっても上書きする（`installStaticSkillDir` と同じ規則）。省略時は版数ゲートなし。
   */
  readonly version?: number;
  /** 版数の記録先ファイル名（`<claudeDir>/skills/<markerFile>`）。`version` 指定時のみ使う。 */
  readonly markerFile?: string;
  /**
   * 配置済みコピーから取り出したプレースホルダの値が「拡張が以前に書いた値」の形かを判定する。
   * true を返すと、差がプレースホルダの値だけのコピーを新しい値で書き直す。省略時は書き直さない。
   */
  readonly isStaleValues?: (values: Readonly<Record<string, string>>) => boolean;
  readonly logger?: InstallSkillLogger;
}

export interface InstallTemplatedSkillResult {
  /** SKILL.md を新規 / force で書き出したか */
  readonly installed: boolean;
  /** 既存と一致 or claudeDir / template 不在で何もしなかったか */
  readonly skipped: boolean;
  /** 既存ファイルがあり差分のため上書きを保留したか */
  readonly preserved: boolean;
  /** 版数ゲートが上書きを発動したか（version 指定時のみ true になり得る）。 */
  readonly upgraded: boolean;
}

function renderTemplate(template: string, placeholders: Readonly<Record<string, string>>): string {
  let rendered = template;
  for (const [key, value] of Object.entries(placeholders)) {
    rendered = rendered.replaceAll(key, value);
  }
  return rendered;
}

/** テンプレートを、固定部分とプレースホルダの並びへ分ける。literals は keys より 1 つ多い。 */
function splitTemplate(
  template: string,
  placeholderKeys: readonly string[],
): { readonly literals: string[]; readonly keys: string[] } {
  const literals: string[] = [];
  const keys: string[] = [];
  let pos = 0;
  for (;;) {
    let nextIndex = -1;
    let nextKey = '';
    for (const key of placeholderKeys) {
      const index = key === '' ? -1 : template.indexOf(key, pos);
      if (index !== -1 && (nextIndex === -1 || index < nextIndex)) {
        nextIndex = index;
        nextKey = key;
      }
    }
    if (nextIndex === -1) break;
    literals.push(template.slice(pos, nextIndex));
    keys.push(nextKey);
    pos = nextIndex + nextKey.length;
  }
  literals.push(template.slice(pos));
  return { literals, keys };
}

/**
 * current が「テンプレートのプレースホルダへ 1 行の値を入れただけのもの」なら、入っている値を返す。
 * 固定部分が違う・値が複数行・同じプレースホルダの値が場所によって違うときは null（利用者の編集）。
 *
 * 正規表現は組み立てず、固定部分が順に現れるかを見る（入力長に対して線形）。
 */
export function extractPlaceholderValues(
  template: string,
  placeholderKeys: readonly string[],
  current: string,
): Record<string, string> | null {
  const { literals, keys } = splitTemplate(template, placeholderKeys);
  if (keys.length === 0 || !current.startsWith(literals[0])) return null;

  const values: Record<string, string> = {};
  let pos = literals[0].length;
  for (const [i, key] of keys.entries()) {
    const literal = literals[i + 1];
    const isLast = i === keys.length - 1;
    // 値の終わりを決められない（プレースホルダが隣り合う）テンプレートは、判定しない。
    if (!isLast && literal === '') return null;
    const end = isLast ? current.length - literal.length : current.indexOf(literal, pos);
    if (end < pos || (isLast && !current.endsWith(literal))) return null;
    const value = current.slice(pos, end);
    if (value.includes('\n')) return null;
    if (Object.hasOwn(values, key) && values[key] !== value) return null;
    values[key] = value;
    pos = end + literal.length;
  }
  return values;
}

/**
 * ファイルの内容を返す。無ければ null。existsSync → readFileSync の TOCTOU を避けるため readFileSync を
 * 直接呼び ENOENT で不在を判定する（CodeQL `js/file-system-race`）。
 */
function readIfExists(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * current が、拡張が以前に別の値で展開したままのもの（利用者の編集なし）か。
 *
 * プレースホルダの値はワークスペースの絶対パスで、フォルダを移動・改名・コピーすると古くなる。
 * 展開結果との単純な比較では、それが「ローカル編集あり」に見えて古いパスのまま保持されてしまう。
 * 値の形の判定は呼び出し側（isStaleValues）に任せ、指定が無ければ常に編集ありとして保持する。
 * 利用者が値を別の場所へ書き換えた場合と区別できないためである。前回の展開値を marker に残して
 * 比べる方法は採らない（marker はフォルダと一緒にコピーされ、版数だけを持つ共有の形式でもあるため）。
 */
function isStaleRendering(template: string, opts: InstallTemplatedSkillOptions, current: string): boolean {
  if (opts.isStaleValues === undefined) return false;
  const values = extractPlaceholderValues(template, Object.keys(opts.placeholders), current);
  return values !== null && opts.isStaleValues(values);
}

export function installTemplatedSkill(opts: InstallTemplatedSkillOptions): InstallTemplatedSkillResult {
  const logger = opts.logger ?? NOOP_LOGGER;
  const force = opts.force === true;

  if (!fs.existsSync(opts.claudeDir)) {
    return { installed: false, skipped: true, preserved: false, upgraded: false };
  }

  const templatePath = path.join(opts.extensionPath, 'skills', opts.skillName, TEMPLATE_FILE);
  if (!fs.existsSync(templatePath)) {
    logger.warn(`[install-skills] bundled template not found: ${templatePath}`);
    return { installed: false, skipped: true, preserved: false, upgraded: false };
  }

  const template = fs.readFileSync(templatePath, 'utf-8');
  const rendered = renderTemplate(template, opts.placeholders);

  const targetDir = path.join(opts.claudeDir, 'skills', opts.skillName);
  const targetPath = path.join(targetDir, SKILL_FILE);

  // 版数ゲート: 同梱版数が marker の記録版数を上回る（または未記録）なら preserve を破って上書きする。
  // これが無いと、配布済みコピーに差分がある限りテンプレートの更新が永久に届かない（恒久 stale）。
  const markerPath =
    opts.version !== undefined && opts.markerFile !== undefined
      ? path.join(opts.claudeDir, 'skills', opts.markerFile)
      : null;
  let upgraded = false;
  if (markerPath !== null && opts.version !== undefined) {
    const recorded = readSkillVersionMarker(markerPath, logger)[opts.skillName];
    upgraded = recorded === undefined || recorded < opts.version;
  }

  if (!force && !upgraded) {
    const current = readIfExists(targetPath);
    if (current !== null) {
      if (current === rendered) {
        logger.info(`[install-skills] ${opts.skillName} SKILL.md up-to-date`);
        return { installed: false, skipped: true, preserved: false, upgraded: false };
      }
      if (!isStaleRendering(template, opts, current)) {
        logger.info(
          `[install-skills] ${opts.skillName} SKILL.md exists with local edits, preserving (pass force: true to overwrite)`,
        );
        return { installed: false, skipped: false, preserved: true, upgraded: false };
      }
      logger.info(`[install-skills] ${opts.skillName} SKILL.md has stale placeholder values, re-rendering`);
    }
  }

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(targetPath, rendered, { encoding: 'utf-8' });
    logger.info(
      `[install-skills] installed ${opts.skillName} SKILL.md → ${targetPath}${upgraded ? ` (upgraded to v${String(opts.version)})` : ''}`,
    );
  } catch (err) {
    logger.error(
      `[install-skills] failed to install ${opts.skillName}: ${String(err)}\n${err instanceof Error ? err.stack ?? '' : ''}`,
    );
    // 書き込みに失敗したら版数を記録しない。記録すると次回は recorded >= version となり、
    // 失敗したまま「ローカル編集あり」として preserve され続ける（installStaticSkillDir と同じ理由）。
    return { installed: false, skipped: true, preserved: false, upgraded };
  }

  if (markerPath !== null && opts.version !== undefined && upgraded) {
    recordSkillVersion(markerPath, opts.skillName, opts.version, logger);
  }
  return { installed: true, skipped: false, preserved: false, upgraded };
}
