import { execFileSync } from 'node:child_process';
import { resolveGitExecutable } from '@anytime-markdown/process-core';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

// Airspace は善意のエージェント向けの誤操作防止網であり、セキュリティ境界ではない。
// コマンド分類は文字列の単純なパターン照合なので、npm 経由、alias、変数展開などは対象外。

export interface AirspaceClaim {
  sessionId: string;
  pid: number;
  starttime: string;
  worktree: string;
  branch: string;
  /** Edit/Write ツールで編集中のファイル。Bash 経由の編集では空になるため files も併せて見る。 */
  file: string;
  /**
   * Bash コマンドから推定した書き込み対象（絶対パス）。
   *
   * `bypassPermissions` 運用ではファイル変更が `sed -i`・ヒアドキュメント等の Bash 経由になり、
   * `edit-start` が一度も発火しないため `file` が常に空文字のままになる。それだけを見ていると
   * 同一ファイル衝突ゲートは原理的に発火しない（2026-08-18 実測: 生存 3 セッション全員が空文字）。
   * 旧バンドルのクレームには存在しないため optional。
   */
  files?: readonly string[];
  updatedAt: string;
}

export type GitCommandKind = 'discard' | 'branch-change' | 'none';
export type GateVerdict =
  | { kind: 'pass' }
  | { kind: 'warn'; reason: string }
  | { kind: 'deny'; reason: string }
  | { kind: 'advise'; reason: string };

interface ProcessStat {
  readonly ppid: number;
  readonly starttime: string;
  /** `/proc/<pid>/stat` の 3 番目のフィールド。`Z` はゾンビ（回収待ちの終了済みプロセス）。 */
  readonly state: string;
}

export function resolveAirspaceDir(cwd: string): string | null {
  try {
    const commonDir = execFileSync(resolveGitExecutable(), ['rev-parse', '--git-common-dir'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (commonDir === '') return null;
    const absoluteCommon = isAbsolute(commonDir) ? commonDir : resolve(cwd, commonDir);
    return join(absoluteCommon, 'anytime');
  } catch (error: unknown) {
    // Git フックから呼ぶため、非 Git ディレクトリや git 失敗時は fail-open で無効化する。
    warnFailure(`resolveAirspaceDir:${cwd}`, error);
    return null;
  }
}

/**
 * `/proc/<pid>/comm` が Claude Code 本体のものか判定する。
 *
 * 完全一致にしない。WSL の Windows 相互運用経由では `claude.exe` になり得るためで、
 * 取りこぼすと**衝突防止機構が無言で無効化される**（fail-open で誰にも気づかれない）。
 * findClaudePid はフックの**祖先**しか辿らないため、無関係なプロセスへ誤マッチする経路は無い。
 */
function isClaudeComm(comm: string | null): boolean {
  return comm !== null && comm.startsWith('claude');
}

export function findClaudePid(startPid: number): number | null {
  let current: number | null = startPid;
  for (let depth = 0; depth < 8; depth += 1) {
    if (current === null || current <= 0) return null;
    if (isClaudeComm(readComm(current))) return current;
    current = readProcessStat(current)?.ppid ?? null;
  }
  return null;
}

export function readProcessStartTime(pid: number): string | null {
  return readProcessStat(pid)?.starttime ?? null;
}

/**
 * ゾンビ（`<defunct>`）判定。
 *
 * 終了済みでも親が `wait()` するまで `/proc/<pid>`・`comm`・`starttime` はすべて残るため、
 * これらだけで生存を判定すると**死んだセッションを永久に生存扱いする**。クレームは
 * `isClaimLive` 経由でしか GC されないので、滞留したクレームが単独作業でも衝突警告を出し続ける
 * （実機で 1 worktree に対しゾンビ 4 件が滞留）。同じ罠は `kill -0` にもあり、
 * `anytime-loop-start` スキルの子プロセス生存判定でも state≠Z を併用している。
 */
function isZombieState(state: string): boolean {
  return state === 'Z';
}

export function isClaimLive(claim: AirspaceClaim): boolean {
  // existsSync を先に見るのは、死んだ pid で readComm の警告ログを出さないため。
  if (!existsSync(`/proc/${claim.pid}`)) return false;
  if (!isClaudeComm(readComm(claim.pid))) return false;
  const stat = readProcessStat(claim.pid);
  if (stat === null) return false;
  if (isZombieState(stat.state)) return false;
  return stat.starttime === claim.starttime;
}

/**
 * クレームを原子的に書く。
 *
 * 同一 pid・別 sessionId のクレームは削除する。1 つの Claude Code プロセスが `/clear` で
 * 新しいセッションを始めると sessionId だけが変わるため、古いクレームを残すと「生存している
 * 自分自身」を別セッションとして誤検知し、単独作業でも deny が出続ける。
 */
export function writeClaim(dir: string, claim: AirspaceClaim): void {
  const claimsDir = join(dir, 'claims');
  mkdirSync(claimsDir, { recursive: true });

  for (const name of readdirSync(claimsDir)) {
    if (!name.endsWith('.json')) continue;
    const filePath = join(claimsDir, name);
    const existing = readClaimFile(filePath);
    if (existing !== null && existing.pid === claim.pid && existing.sessionId !== claim.sessionId) {
      removeClaimFile(filePath, `superseded:${existing.sessionId}`);
    }
  }

  const target = join(claimsDir, `${claim.sessionId}.json`);
  const temp = join(claimsDir, `${claim.sessionId}.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(temp, `${JSON.stringify(claim, null, 2)}\n`, 'utf8');
  renameSync(temp, target);
}

/**
 * 生存しているクレームを返す。死んだクレーム・壊れたクレームはファイルごと削除する。
 *
 * `excludePid` は自分自身の Claude Code プロセスを除外するために使う。sessionId だけの除外では、
 * `/clear` 後に残った同一プロセスの旧セッションのクレームを他人と誤認する。
 */
export function listLiveClaims(
  dir: string,
  excludeSessionId: string,
  excludePid = 0,
): AirspaceClaim[] {
  const claimsDir = join(dir, 'claims');
  if (!existsSync(claimsDir)) return [];

  const claims: AirspaceClaim[] = [];
  for (const name of readdirSync(claimsDir)) {
    if (!name.endsWith('.json')) continue;
    const filePath = join(claimsDir, name);
    const claim = readClaimFile(filePath);
    if (claim === null) {
      removeClaimFile(filePath, 'broken-json');
      continue;
    }
    if (!isClaimLive(claim)) {
      removeClaimFile(filePath, claim.sessionId);
      continue;
    }
    if (claim.sessionId === excludeSessionId) continue;
    if (excludePid !== 0 && claim.pid === excludePid) continue;
    claims.push(claim);
  }
  return claims;
}

/** classifyGitCommand の依存注入。checkout の引数がブランチかパスかを解決するために使う。 */
export interface GitCommandContext {
  /** 作業ツリー基準で相対パスが実在するか。省略時、checkout の引数はブランチ指定とみなす。 */
  readonly fileExists?: (path: string) => boolean;
}

/** 脱出口。コマンド行に `ANYTIME_AIRSPACE=off` を付けるとゲートを外す。 */
const AIRSPACE_ENV = 'ANYTIME_AIRSPACE';

interface CommandPrefix {
  /** 先頭の環境変数代入（`FOO=1 git ...` の FOO=1）。 */
  readonly env: ReadonlyMap<string, string>;
  /** 代入と `env` コマンドを剥がした残りのトークン。 */
  readonly tokens: readonly string[];
}

/** `NAME=VALUE` 形式の代入なら分解する。フラグやパスは代入ではない。 */
function parseAssignment(token: string): { name: string; value: string } | null {
  const eq = token.indexOf('=');
  if (eq <= 0 || token.startsWith('-') || token.slice(0, eq).includes('/')) return null;
  return { name: token.slice(0, eq), value: token.slice(eq + 1) };
}

/** `env` のオプション（`-i` / `-u NAME` / `-C dir` 等）を読み飛ばした位置を返す。 */
function skipEnvOptions(tokens: readonly string[], start: number): number {
  const TAKES_VALUE = new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string']);
  let index = start;

  while (index < tokens.length && tokens[index].startsWith('-')) {
    const flag = tokens[index];
    index += 1;
    // `-u NAME` のように値を伴うフラグは、値も併せて読み飛ばす（`--unset=NAME` は 1 トークン）。
    if (TAKES_VALUE.has(flag) && index < tokens.length) index += 1;
  }
  return index;
}

/**
 * `git` のグローバルオプションを読み飛ばし、サブコマンドの位置を返す。
 *
 * `git -C <path> reset --hard` は**別の作業ツリーを直接壊せる**最も危険な形。読み飛ばさないと
 * `tokens[1]` が `-C` になってサブコマンドに到達できず、分類が none に落ちる（レビューで発覚）。
 * `-C` の値は「どの作業ツリーが被害を受けるか」を決めるので呼び出し側へ返す。
 */
function skipGitGlobalOptions(args: readonly string[]): { index: number; dirOverride: string | null } {
  const TAKES_VALUE = new Set(['-C', '-c', '--namespace', '--exec-path', '--git-dir', '--work-tree']);
  let index = 0;
  let dirOverride: string | null = null;

  while (index < args.length && args[index].startsWith('-')) {
    const flag = args[index];
    index += 1;
    if (TAKES_VALUE.has(flag) && index < args.length) {
      // 複数の -C は直前の -C からの相対パスとして積み重なる（git の仕様）。
      if (flag === '-C') dirOverride = resolveFrom(dirOverride, args[index]);
      index += 1;
    }
  }
  return { index, dirOverride };
}

/** `base` からの相対パスとしてつなぐ。絶対パスならそのまま返す。 */
function resolveFrom(base: string | null, path: string): string {
  return base === null || isAbsolute(path) ? path : join(base, path);
}

/** 解析済みの git コマンド。分類・削除対象の解決・衝突判定が共通で使う。 */
interface ParsedGitCommand {
  readonly env: ReadonlyMap<string, string>;
  readonly isGit: boolean;
  /** `-C <path>` の値。指定が無ければ null。 */
  readonly dirOverride: string | null;
  readonly subcommand: string | null;
  readonly args: readonly string[];
}

function parseGitCommand(command: string): ParsedGitCommand {
  return parseGitTokens(tokenize(command));
}

function parseGitTokens(commandTokens: readonly string[]): ParsedGitCommand {
  const { env, tokens } = stripCommandPrefix(commandTokens);
  if (tokens[0] !== 'git') {
    return { env, isGit: false, dirOverride: null, subcommand: null, args: [] };
  }

  const rest = tokens.slice(1);
  const { index, dirOverride } = skipGitGlobalOptions(rest);
  return {
    env,
    isGit: true,
    dirOverride,
    subcommand: rest[index] ?? null,
    args: rest.slice(index + 1),
  };
}

/**
 * コマンド先頭の環境変数代入と `env` コマンド（オプション込み）を剥がす。
 *
 * これをしないと `FOO=1 git reset --hard` の先頭トークンが `git` でなくなり、**無害な代入
 * ひとつでゲートが丸ごと無効化される**（実機で発覚。単体テストでも E2E でも見えなかった）。
 *
 * 脱出口の `ANYTIME_AIRSPACE=off` もここで読む。フックは Claude Code が spawn する別プロセスで、
 * コマンド行の代入を環境変数として受け取らないため、`process.env` だけを見ていると
 * deny の理由文が案内する手順（`ANYTIME_AIRSPACE=off <cmd>` で再実行）が効かない。
 */
function stripCommandPrefix(tokens: readonly string[]): CommandPrefix {
  const env = new Map<string, string>();
  let index = 0;

  while (index < tokens.length) {
    const token = tokens[index];

    // `env` / `env -i` / `env -u NAME` / `FOO=1 env BAR=2 git ...` のいずれも剥がす。
    if (token === 'env') {
      index += 1;
      index = skipEnvOptions(tokens, index);
      continue;
    }

    const assignment = parseAssignment(token);
    if (assignment === null) break;
    env.set(assignment.name, assignment.value);
    index += 1;
  }

  return { env, tokens: tokens.slice(index) };
}

/** コマンド行で airspace ゲートが無効化されているか。 */
export function isAirspaceDisabledByCommand(command: string): boolean {
  return stripCommandPrefix(tokenize(command)).env.get(AIRSPACE_ENV) === 'off';
}

export function classifyGitCommand(
  command: string,
  context: GitCommandContext = {},
): GitCommandKind {
  return classifyParsedGit(parseGitCommand(command), context);
}

function classifyParsedGit(
  { isGit, subcommand, args }: ParsedGitCommand,
  context: GitCommandContext,
): GitCommandKind {
  if (!isGit || subcommand === null) return 'none';

  if (subcommand === 'reset') return args.includes('--hard') ? 'discard' : 'none';
  if (subcommand === 'clean') return classifyClean(args);
  if (subcommand === 'restore') return classifyRestore(args);
  if (subcommand === 'stash') return classifyStash(args);
  if (subcommand === 'checkout') return classifyCheckout(args, context);
  if (subcommand === 'branch') return classifyBranch(args);
  if (subcommand === 'worktree') return classifyWorktree(args);
  if (subcommand === 'switch') return args.length > 0 ? 'branch-change' : 'none';
  return 'none';
}

/**
 * `git worktree remove --force <path>` の削除対象パスを返す。該当しなければ null。
 *
 * `--force` が無い場合は返さない。git 自身が未コミット変更のある worktree の削除を拒否するため、
 * ゲートを張る必要が無い（過剰な deny を避ける）。
 */
export function parseWorktreeRemoveTarget(command: string): string | null {
  return worktreeRemoveTarget(parseGitCommand(command));
}

function worktreeRemoveTarget({ isGit, subcommand, args }: ParsedGitCommand): string | null {
  if (!isGit || subcommand !== 'worktree') return null;
  if (args[0] !== 'remove') return null;

  const rest = args.slice(1);
  if (!rest.some((arg) => arg === '--force' || arg === '-f')) return null;
  return rest.find((arg) => !arg.startsWith('-')) ?? null;
}

// シンボリックリンク経由のパスでも突合できるよう実体パスへ寄せる。
function canonicalize(path: string): string {
  // 未作成・削除済みのパスは実体解決できない（正常系）。元の値で突合する。
  if (!existsSync(path)) return path;
  try {
    return realpathSync(path);
  } catch (error: unknown) {
    warnFailure(`canonicalize:${path}`, error);
    return path;
  }
}

/**
 * `dir` を含む作業ツリーのルートを返す。クレームはルートで記録されるため、サブフォルダの
 * まま突合すると一致しない。`.git` は通常のリポジトリではフォルダ、worktree ではファイル。
 * git 管理外（未作成のパスを含む）なら `dir` をそのまま返す。
 */
function findWorktreeRoot(dir: string): string {
  let current = canonicalize(dir);
  for (;;) {
    if (existsSync(join(current, '.git'))) return current;
    const parent = dirname(current);
    if (parent === current) return dir;
    current = parent;
  }
}

/** 指定した作業ツリーで生存しているセッションを探し、居れば判定を返す。居なければ pass。 */
function victimVerdict(
  liveClaims: readonly AirspaceClaim[],
  targetWorktree: string,
  kind: 'deny' | 'warn',
): GateVerdict {
  const target = canonicalize(targetWorktree);
  const victim = liveClaims.find((claim) => canonicalize(claim.worktree) === target);
  if (victim === undefined) return { kind: 'pass' };
  return { kind, reason: buildReason(kind, victim) };
}

/**
 * Bash コマンドの衝突判定。複合コマンドは全セグメントを判定し、最も厳しい結果を返す。
 *
 * 突合先（どの作業ツリーが被害を受けるか）はコマンドによって変わる:
 * - `git worktree remove --force <path>` は**引数で指定した別の作業ツリー**を消す
 * - それ以外は、`cd` と `-C` を反映した**実行ディレクトリを含む作業ツリー**を壊す
 *
 * 自分の worktree としか突合しないと、別の作業ツリーを壊す形が素通りする（どちらも実測で確認）。
 *
 * `cwd` は相対パス引数の解決基点。省略時は myWorktree を使う。
 */
export function evaluateBashGate(
  command: string,
  liveClaims: readonly AirspaceClaim[],
  myWorktree: string,
  cwd: string = myWorktree,
): GateVerdict {
  // 脱出口はコマンド行から読む（フックの process.env には届かないため）。
  if (isAirspaceDisabledByCommand(command)) return { kind: 'pass' };

  let strictest: GateVerdict = { kind: 'pass' };
  for (const { tokens, base, alternates } of walkCommands(command, cwd)) {
    // リダイレクト先を引数に残すと、`git checkout main > out.log` をファイルの復元と取り違える。
    const git = parseGitTokens(splitRedirects(tokens).rest);
    if (!git.isGit || git.env.get(AIRSPACE_ENV) === 'off') continue;

    const candidates = [
      // 行き先の分からない `cd "$DIR"` は自分の作業ツリーとみなすが、推測で止めずに警告へ留める。
      { dir: base ?? cwd, isCertain: base !== null },
      ...alternates.map((dir) => ({ dir, isCertain: false })),
    ];
    for (const { dir, isCertain } of candidates) {
      const verdict = evaluateGitAt(git, dir, isCertain, liveClaims, { worktree: myWorktree, cwd });
      if (verdict.kind === 'deny') return verdict;
      if (verdict.kind === 'warn') strictest = verdict;
    }
  }
  return strictest;
}

/** `dir` で git を実行したときの衝突判定。`dir` が推測なら、破棄系でも警告に留める。 */
function evaluateGitAt(
  git: ParsedGitCommand,
  dir: string,
  isCertain: boolean,
  liveClaims: readonly AirspaceClaim[],
  mine: { readonly worktree: string; readonly cwd: string },
): GateVerdict {
  // `-C <dir>` は git の実行ディレクトリを変える。以降の相対パスはすべてここが基点になる。
  // `-C "$WT"` は展開できないため、どこで実行されるかは推測になる。
  const override = git.dirOverride;
  const isOverrideKnown = override === null || isResolvablePath(override);
  const runDir = resolve(dir, isOverrideKnown ? (override ?? '.') : '.');
  const isRunDirCertain =
    isOverrideKnown && (isCertain || (override !== null && isAbsolute(override)));

  const removeTarget = worktreeRemoveTarget(git);
  if (removeTarget !== null) {
    const isTargetCertain = isRunDirCertain || isAbsolute(removeTarget);
    return victimVerdict(
      liveClaims,
      resolve(runDir, removeTarget),
      isTargetCertain ? 'deny' : 'warn',
    );
  }

  const kind = classifyParsedGit(git, {
    fileExists: (target) => existsSync(resolve(runDir, target)),
  });
  if (kind === 'none') return { kind: 'pass' };
  const target = runDir === resolve(mine.cwd) ? mine.worktree : findWorktreeRoot(runDir);
  return victimVerdict(liveClaims, target, kind === 'discard' && isRunDirCertain ? 'deny' : 'warn');
}

export function evaluateEditGate(
  filePath: string,
  liveClaims: readonly AirspaceClaim[],
): GateVerdict {
  return evaluateWriteConflict([filePath], liveClaims);
}

/** そのクレームが今この絶対パスへ書いているか。Edit/Write（file）と Bash（files）の両方を見る。 */
function claimTouchesFile(claim: AirspaceClaim, filePath: string): boolean {
  if (claim.file !== '' && claim.file === filePath) return true;
  return claim.files?.includes(filePath) === true;
}

/**
 * 書き込み対象の衝突判定。Edit/Write の 1 ファイルにも Bash の推定複数ファイルにも使う。
 *
 * 空配列（推定できなかった Bash コマンド）は pass。推定が外れる分には warn が 1 つ増えるだけだが、
 * 推定を諦めた分は現状どおり検知 0 件のままになる。
 */
export function evaluateWriteConflict(
  filePaths: readonly string[],
  liveClaims: readonly AirspaceClaim[],
): GateVerdict {
  for (const filePath of filePaths) {
    const conflict = liveClaims.find((claim) => claimTouchesFile(claim, filePath));
    if (conflict !== undefined) return { kind: 'warn', reason: buildReason('warn', conflict) };
  }
  return { kind: 'pass' };
}

/** 書き込み先を最後の非フラグ引数に取るコマンド（`cp a b` / `mv a b` の b）。 */
const LAST_ARG_WRITERS = new Set(['cp', 'mv', 'install']);

/** 展開・解決できないパス。推定を諦める（誤検知より偽陰性を選ぶ）。 */
function isResolvablePath(token: string): boolean {
  if (token === '' || token.startsWith('-')) return false;
  if (/[$*?`~\\]/.test(token)) return false;
  return !token.startsWith('&');
}

/** 1 つのコマンド。前後の区切りは `cd` の効果が及ぶ範囲を決める。 */
interface CommandSegment {
  readonly text: string;
  /** 直前の区切り。先頭セグメントは空文字。 */
  readonly before: string;
  /** 直後の区切り。末尾セグメントは空文字。 */
  readonly after: string;
}

/** `cd` を追跡しながら取り出した 1 つのコマンド。 */
interface WalkedCommand {
  readonly tokens: readonly string[];
  /** 実行ディレクトリ。解決できない `cd`（変数展開・グロブ）の後は null。 */
  readonly base: string | null;
  /** 条件付きの `cd` が実行されなかった場合の実行ディレクトリ。 */
  readonly alternates: readonly string[];
}

type SeparatorKind = 'sequence' | 'and' | 'or' | 'pipe' | 'background';

/** `;` と改行は他の区切りに続けて書ける（`&&\n` / `;\n`）ため、残った演算子で決める。 */
function separatorKind(separator: string): SeparatorKind {
  const operator = separator.replace(/[;\n]/g, '');
  if (operator === '') return 'sequence';
  if (operator === '&') return 'background';
  if (operator === '&&') return 'and';
  return operator === '||' ? 'or' : 'pipe';
}

/** ヒアドキュメントの開始。終端語は引用符・`\` 付きでも書ける（`<<'END DOC'` / `<<\EOF`）。 */
const HEREDOC_START = /<<(-?)[ \t]*(?:"([^"\n]+)"|'([^'\n]+)'|((?:\\?[^\s;&|<>()"'\\])+))/y;

/** `from` の行から終端行を探し、その行末（改行の位置）を返す。見つからなければ null。 */
function findHeredocEnd(command: string, from: number, word: string, stripTabs: boolean): number | null {
  let start = from;
  while (start < command.length) {
    const newline = command.indexOf('\n', start);
    const end = newline === -1 ? command.length : newline;
    const line = command.slice(start, end);
    if ((stripTabs ? line.replace(/^\t+/, '') : line) === word) return end;
    start = end + 1;
  }
  return null;
}

/**
 * ヒアドキュメントの本文を取り除く。本文はコマンドではないが、`git reset --hard` や `>` を
 * 含む文書を書き出すことは普通にある。
 *
 * 引用符とコメントの中の `<<` は開始とみなさない（後続の実コマンドを本文として捨ててしまう）。
 * ただし `"$(cat <<'EOF' ...)"` は二重引用符の中でもコマンドなので、入れ子を追う。
 * 終端が見つからなければ演算子ではないとみなして残す。
 */
function stripHeredocBodies(command: string): string {
  const nesting: ('quote' | 'paren')[] = [];
  let pending: { word: string; stripTabs: boolean }[] = [];
  let kept = '';
  let index = 0;

  const keep = (length: number): void => {
    kept += command.slice(index, index + length);
    index += length;
  };

  while (index < command.length) {
    const char = command[index];
    const inQuote = nesting.at(-1) === 'quote';

    if (char === '\\') {
      keep(2);
    } else if (char === '"') {
      if (inQuote) nesting.pop();
      else nesting.push('quote');
      keep(1);
    } else if (command.startsWith('$(', index)) {
      nesting.push('paren');
      keep(2);
    } else if (inQuote) {
      keep(1);
    } else if (char === "'") {
      const close = command.indexOf("'", index + 1);
      keep(close === -1 ? command.length : close - index + 1);
    } else if (char === '(') {
      nesting.push('paren');
      keep(1);
    } else if (char === ')') {
      if (nesting.at(-1) === 'paren') nesting.pop();
      keep(1);
    } else if (char === '#' && /(^|[\s;&|()])$/.test(kept.slice(-1))) {
      const newline = command.indexOf('\n', index);
      keep((newline === -1 ? command.length : newline) - index);
    } else if (command.startsWith('<<<', index)) {
      keep(3);
    } else if (command.startsWith('<<', index)) {
      HEREDOC_START.lastIndex = index;
      const match = HEREDOC_START.exec(command);
      if (match !== null) {
        const word = match[2] ?? match[3] ?? match[4].replaceAll('\\', '');
        pending.push({ word, stripTabs: match[1] === '-' });
      }
      keep(match === null ? 2 : match[0].length);
    } else if (char === '\n') {
      keep(1);
      for (const { word, stripTabs } of pending) {
        const end = findHeredocEnd(command, index, word, stripTabs);
        if (end !== null) index = Math.min(end + 1, command.length);
      }
      pending = [];
    } else {
      keep(1);
    }
  }
  return kept;
}

/**
 * 引用符・エスケープ・コメントを尊重して `;` `|` `&` `改行` で区切る。
 * `2>&1` と `&>file` の `&` は区切りではない。
 */
function splitSegments(command: string): CommandSegment[] {
  const segments: { text: string; before: string; after: string }[] = [];
  let current = '';
  let before = '';
  let separator = ''; // 連続する区切り文字（`&&` / `;\n` を 1 つとして扱う）
  let quote: string | null = null;

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote === null && separator !== '' && (char === ' ' || char === '\t')) continue;

    const isSeparator =
      quote === null &&
      /[;|&\n]/.test(char) &&
      !(char === '&' && (current.endsWith('>') || command[index + 1] === '>'));
    if (isSeparator) {
      if (current.trim() !== '') {
        segments.push({ text: current, before, after: '' });
        current = '';
      }
      separator += char;
      continue;
    }
    // コメントは行末まで読み飛ばす（改行は区切りとして次の周回で処理する）。
    if (quote === null && char === '#' && /(^|[\s()])$/.test(current)) {
      while (index + 1 < command.length && command[index + 1] !== '\n') index += 1;
      continue;
    }
    if (separator !== '') {
      const previous = segments.at(-1);
      if (previous !== undefined) previous.after = separator;
      before = separator;
      separator = '';
      current = '';
    }
    if (char === '\\' && quote !== "'") {
      const next = command[index + 1] ?? '';
      index += 1;
      // 行継続は空白と同じ。それ以外は次の 1 文字を区切りや引用符として扱わない。
      current += next === '\n' ? ' ' : char + next;
      continue;
    }
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    }
    current += char;
  }
  if (current.trim() !== '') segments.push({ text: current, before, after: '' });
  else if (separator !== '') {
    const last = segments.at(-1);
    if (last !== undefined) last.after = separator;
  }
  return segments;
}

/** コマンドの前に置かれるシェルの予約語と、後続をそのまま実行するコマンド。 */
const COMMAND_LEADERS = new Set(['{', '!', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', 'time', 'command']);
const BLOCK_OPENERS = new Set(['if', 'while', 'until', 'for', 'case', 'select']);
const BLOCK_CLOSERS = new Set(['fi', 'done', 'esac']);

/** 実行ディレクトリの推定。 */
interface DirState {
  readonly base: string | null;
  readonly alternates: readonly string[];
}

/** `cd` 系コマンドを適用する。`popd` の戻り先は `stack` から取り、分からなければ null。 */
function changeDir(command: readonly string[], state: DirState, stack: DirState[]): DirState {
  if (command[0] === 'popd') return stack.pop() ?? { base: null, alternates: [] };
  if (command[0] === 'pushd') stack.push(state);
  // `cd -P dir` / `cd -- dir`。`cd -`（直前の場所）は解決できない行き先として残す。
  const target = command.slice(1).find((arg) => !/^(--|-[LPen@]+)$/.test(arg));
  const move = (from: string | null): string | null => resolveCdBase(target, from);
  return {
    base: move(state.base),
    alternates: state.alternates.map(move).filter((dir) => dir !== null),
  };
}

/** 末尾の空白と `)` を落とす。`/[\s)]+$/` の置換は、途中に長い空白があると計算量が 2 乗になる。 */
function trimTrailingClosers(text: string): string {
  let end = text.length;
  while (end > 0 && /[\s)]/.test(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

/**
 * 複合コマンドを 1 つずつ取り出し、それぞれの実行ディレクトリを添えて返す。
 *
 * `cd` を追わないと `cd packages/foo && sed -i ... src/a.ts` の対象を元の cwd 基準で解決し、
 * 本物の衝突を取りこぼす。パイプ・バックグラウンド・`( )` の中はサブシェルで走るため、
 * そこでの `cd` は後段へ効かない。
 *
 * `test -d x && cd x; git ...` の `cd` は実行されないことがある。`&&` で続く間は実行された
 * と分かるが、それ以降は元のディレクトリも候補（alternates）に残す。行き先が無い `cd` も同じ。
 */
function walkCommands(command: string, cwd: string): WalkedCommand[] {
  const commands: WalkedCommand[] = [];
  const outer: DirState[] = []; // `(` に入る前の状態
  const braces: { state: DirState; isPiped: boolean }[] = []; // `{` に入る前の状態
  const stack: DirState[] = []; // pushd
  let state: DirState = { base: cwd, alternates: [] };
  let listState = state; // 直近の `;` / 改行 / `&` の時点の状態
  let skipped: string[] = []; // 条件付きの cd が実行されなかった場合の行き先
  let blockDepth = 0;

  for (const { text, before, after } of splitSegments(stripHeredocBodies(command))) {
    const beforeKind = before === '' ? null : separatorKind(before);
    const afterKind = after === '' ? null : separatorKind(after);

    const opened = /^[\s(]*/.exec(text)?.[0].replace(/\s/g, '').length ?? 0;
    const inner = text.replace(/^[\s(]+/, '');
    const unquoted = inner.replace(/\\.|"(?:\\.|[^"\\])*"|'[^']*'/g, '');
    const closed = Math.min(
      outer.length + opened,
      Math.max(0, unquoted.split(')').length - unquoted.split('(').length),
    );
    const tokens = tokenize(closed === 0 ? inner : trimTrailingClosers(inner));
    const opensBlock = BLOCK_OPENERS.has(tokens[0]);
    if (opensBlock) blockDepth += 1;
    if (BLOCK_CLOSERS.has(tokens[0])) blockDepth = Math.max(0, blockDepth - 1);
    const startsBrace = tokens[0] === '{';
    while (tokens.length > 0 && COMMAND_LEADERS.has(tokens[0])) tokens.shift();
    const { tokens: bare } = stripCommandPrefix(tokens);

    if (beforeKind === 'background') {
      state = listState;
      skipped = [];
    } else if (beforeKind !== null && beforeKind !== 'and') {
      // `cd x || exit` の後は、cd が成功した場合にしか続かない。
      const isBailOut = beforeKind === 'or' && (bare[0] === 'exit' || bare[0] === 'return');
      if (!isBailOut) {
        state = { ...state, alternates: [...new Set([...state.alternates, ...skipped])] };
      }
      skipped = [];
    }
    if (beforeKind === 'sequence') listState = state;

    for (let count = 0; count < opened; count += 1) outer.push(state);
    if (startsBrace) braces.push({ state, isPiped: beforeKind === 'pipe' });

    if (bare[0] === 'cd' || bare[0] === 'pushd' || bare[0] === 'popd') {
      // パイプの一員として直接走る cd は後段へ効かない。`| (cd x && ...)` の中では効く。
      const isPipeMember =
        (beforeKind === 'pipe' && opened === 0) || (afterKind === 'pipe' && closed === 0);
      if (!isPipeMember) {
        const moved = changeDir(bare, state, stack);
        // 行き先が今は無い cd は失敗し得る（失敗しても `;` の後は元の場所で続く）。
        const mayBeSkipped =
          beforeKind === 'and' ||
          beforeKind === 'or' ||
          afterKind === 'or' ||
          blockDepth > 0 ||
          (moved.base !== null && !isExistingDirectory('/', moved.base));
        if (mayBeSkipped && state.base !== null) skipped.push(state.base);
        state = moved;
      }
    } else {
      commands.push({ tokens, ...state });
    }

    if (tokens[0] === '}') {
      // パイプの一員になった `{ }` はサブシェルで走るため、中の cd は外へ効かない。
      const brace = braces.pop();
      if (brace !== undefined && (brace.isPiped || afterKind === 'pipe')) {
        state = brace.state;
        skipped = [];
      }
    }
    for (let count = 0; count < closed; count += 1) {
      state = outer.pop() ?? state;
      skipped = [];
    }
  }
  return commands;
}

/** 書き込み対象トークンを `base` 基準の絶対パスへ解決する。解決できない形と `/dev/` 配下は null。 */
function resolveWriteTarget(base: string, token: string | undefined): string | null {
  if (token === undefined || !isResolvablePath(token)) return null;
  const absolute = resolve(base, token);
  return absolute.startsWith('/dev/') ? null : absolute;
}

/** `cd <target>` 後の基準ディレクトリ。解決できない `cd`（変数展開・グロブ）以降は推定を止める（null）。 */
function resolveCdBase(target: string | undefined, base: string | null): string | null {
  if (target === undefined || !isResolvablePath(target)) return null;
  if (isAbsolute(target)) return resolve(target);
  return base === null ? null : resolve(base, target);
}

/**
 * リダイレクトを引数列から切り離す。残したままだと `cp a b > /dev/null` の
 * 末尾引数が `/dev/null` になり、本来の書き込み先 `b` を取り違える。
 * 返す `redirectTargets` は fd 番号なしのリダイレクト先だけ（`2>err.log` はログ用の書き込みで
 * 衝突検知の対象にしない）。
 */
function splitRedirects(tokens: readonly string[]): { rest: string[]; redirectTargets: (string | undefined)[] } {
  const rest: string[] = [];
  const redirectTargets: (string | undefined)[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    // `> path` / `>> path` / `>path` / `2>path` / `2>&1` / `&>path`。
    const redirect = /^(\d*|&)(>>?)(.*)$/.exec(token);
    if (redirect === null) {
      rest.push(token);
      continue;
    }
    const inlineTarget = redirect[3];
    const target = inlineTarget === '' ? tokens[index + 1] : inlineTarget;
    if (inlineTarget === '') index += 1;
    if (redirect[1] === '' || redirect[1] === '&') redirectTargets.push(target);
  }
  return { rest, redirectTargets };
}

/** リダイレクトを除いたコマンド列（コマンド名 + 引数）から、書き込み対象になり得るパスを列挙する。 */
function commandWriteTargets(rest: readonly string[], base: string): string[] {
  const [command0, ...args] = rest;
  if (command0 === undefined) return [];
  if (command0 === 'tee') return args.filter((arg) => !arg.startsWith('-'));
  // sed は `-i` / `-i.bak` / `--in-place` があるときだけ書き込む。対象は残りの入力ファイル全部
  // （`sed -i s/a/b/ a.ts b.ts` は両方を書き換える）。
  if (command0 === 'sed' && args.some((arg) => /^(-i|--in-place)/.test(arg))) return sedInputFiles(args);
  if (LAST_ARG_WRITERS.has(command0)) return copyTargets(args, base);
  return [];
}

/**
 * Bash コマンドから書き込み対象になり得る絶対パスを推定する。
 *
 * `bypassPermissions` 運用のハーネスは「ファイル変更は sed・ヒアドキュメント・短いスクリプトで」と
 * 指示するため、Edit/Write を前提にした衝突検知は全て同じ形で無効化される。ここは検知を
 * 0 件から動かすための推定であり、**セキュリティ境界ではない**（`classifyGitCommand` と同じ
 * 単純なパターン照合で、alias・変数展開・npm 経由は対象外）。
 *
 * 推定が外れても実害は誤検知の warn 1 件にとどまる一方、推定しない限り検知は永久に 0 件になる。
 * それでも解決できない形（変数展開・グロブ）は返さない — 実在しないパスと衝突しても意味がない。
 *
 * ヒアドキュメントは本文を読まない（本文中の `>` を書き込み対象と誤読しないため）。
 */
export function parseBashWriteTargets(command: string, cwd: string): string[] {
  const targets: string[] = [];

  for (const { tokens, base } of walkCommands(command, cwd)) {
    // 誤ったパスを台帳へ書くより取りこぼす。
    if (base === null) continue;

    const { rest, redirectTargets } = splitRedirects(tokens);
    for (const token of [...redirectTargets, ...commandWriteTargets(rest, base)]) {
      const absolute = resolveWriteTarget(base, token);
      if (absolute !== null && !targets.includes(absolute)) targets.push(absolute);
    }
  }

  return targets;
}

/**
 * `cp` / `mv` / `install` の書き込み先を列挙する。
 *
 * 宛先がディレクトリなら実際に変わるのは `<dest>/<basename>` であって `<dest>` ではない。
 * 末尾 1 つだけを見ていると、他セッションが編集中の出力ファイルと突合できない。
 */
function copyTargets(args: readonly string[], base: string): string[] {
  // 値を取るオプション。消費しないとその値（`install -m 644` の 644）が入力元に混ざり、
  // 宛先をディレクトリと誤判定して実在しない出力パスを claim する。
  const VALUE_FLAGS = new Set([
    '-t',
    '--target-directory',
    '-S',
    '--suffix',
    '-m',
    '--mode',
    '-o',
    '--owner',
    '-g',
    '--group',
    '--strip-program',
  ]);
  const nonFlagArgs: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith('-')) {
      nonFlagArgs.push(arg);
      continue;
    }
    if (VALUE_FLAGS.has(arg)) index += 1;
  }
  // `-t <dir>` / `--target-directory=<dir>` は宛先が先に来る（末尾は入力元）。
  const flagIndex = args.findIndex((arg) => arg === '-t' || arg === '--target-directory');
  const inlineTarget = args.find((arg) => arg.startsWith('--target-directory='));
  const explicitDir =
    inlineTarget !== undefined
      ? inlineTarget.slice('--target-directory='.length)
      : flagIndex === -1
        ? null
        : (args[flagIndex + 1] ?? null);

  if (explicitDir !== null) {
    return nonFlagArgs.map((source) => `${explicitDir}/${basename(source)}`);
  }

  if (nonFlagArgs.length < 2) return [];
  const destination = nonFlagArgs[nonFlagArgs.length - 1];
  const sources = nonFlagArgs.slice(0, -1);
  // `-T` / `--no-target-directory` は宛先を通常ファイルとして扱う指定。実在ディレクトリでも展開しない。
  if (args.some((arg) => arg === '-T' || arg === '--no-target-directory')) return [destination];
  // 宛先がディレクトリと判る形（末尾 `/`・入力元が複数・実在するディレクトリ）だけ展開する。
  const isDirectory =
    destination.endsWith('/') || sources.length > 1 || isExistingDirectory(base, destination);
  if (!isDirectory) return [destination];
  return sources.map((source) => `${destination}/${basename(source)}`);
}

/** `base` 基準で実在するディレクトリか。Node プロセスの cwd ではなく解析対象の基準で見る。 */
function isExistingDirectory(base: string, path: string): boolean {
  try {
    return statSync(resolve(base, path)).isDirectory();
  } catch {
    // 未作成のパスは解決できない（正常系）。ディレクトリでないものとして扱う。
    return false;
  }
}

/** `sed` の引数から入力ファイルだけを取り出す（スクリプト本体と `-e` / `-f` の値を除く）。 */
function sedInputFiles(args: readonly string[]): string[] {
  const SCRIPT_FLAGS = new Set(['-e', '--expression', '-f', '--file']);
  const positional: string[] = [];
  let hasScriptFlag = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    // BSD の `sed -i '' 's/a/b/' file`。空のバックアップ拡張子は引数として残るが対象ではない。
    if (arg === '') continue;
    if (arg.startsWith('-')) {
      if (SCRIPT_FLAGS.has(arg)) {
        hasScriptFlag = true;
        index += 1; // 次トークンはスクリプト本体で、入力ファイルではない
      } else if (/^(-e|--expression=|-f|--file=)/.test(arg)) {
        hasScriptFlag = true;
      }
      continue;
    }
    positional.push(arg);
  }

  // `-e` / `-f` が無ければ最初の位置引数がスクリプト本体。
  return hasScriptFlag ? positional : positional.slice(1);
}

export function evaluateSessionStartGate(
  liveClaims: readonly AirspaceClaim[],
  myWorktree: string,
): GateVerdict {
  const conflict = liveClaims.find((claim) => claim.worktree === myWorktree);
  if (conflict === undefined) return { kind: 'pass' };
  return { kind: 'advise', reason: buildReason('advise', conflict) };
}

// -f の判定はフラグ引数のみを見る。パス引数（`git clean foo/`）の 'f' を拾わないため。
function classifyClean(args: readonly string[]): GitCommandKind {
  if (args.some((arg) => arg === '-n' || arg === '--dry-run')) return 'none';
  const flags = args.filter((arg) => arg.startsWith('-'));
  return flags.some((flag) => flag === '--force' || (!flag.startsWith('--') && flag.includes('f')))
    ? 'discard'
    : 'none';
}

function classifyRestore(args: readonly string[]): GitCommandKind {
  const staged = args.includes('--staged');
  const touchesWorktree = args.includes('--worktree') || args.includes('-W');
  return staged && !touchesWorktree ? 'none' : 'discard';
}

// push / save は作業ツリーから編集を引き剥がす。clear / drop は退避済みの作業を消す。
// apply / pop / list / show は破棄しない。
function classifyStash(args: readonly string[]): GitCommandKind {
  const action = args.find((arg) => !arg.startsWith('-'));
  if (action === undefined) return 'discard';
  return action === 'push' || action === 'save' || action === 'clear' || action === 'drop'
    ? 'discard'
    : 'none';
}

// `git checkout <arg>` の <arg> がブランチかパスかは文字列だけでは決まらない（`feature/x` はブランチ、
// `src/a.ts` はパス。どちらも '/' を含む）。パスなら未コミット変更の破棄になるため、作業ツリー上に
// 実在するかで判定する。判定手段が無い（fileExists 未注入）ときはブランチ指定とみなす。
function classifyCheckout(args: readonly string[], context: GitCommandContext): GitCommandKind {
  if (args.length === 0) return 'none';
  if (args[0] === '--' || args[0] === '.') return 'discard';
  if (args.includes('--')) return 'discard';

  const fileExists = context.fileExists;
  if (fileExists !== undefined) {
    const targets = args.filter((arg) => !arg.startsWith('-'));
    if (targets.some((target) => fileExists(target))) return 'discard';
  }
  return 'branch-change';
}

function classifyBranch(args: readonly string[]): GitCommandKind {
  const deletes = args.some((arg) => arg === '-D' || arg === '-d' || arg === '--delete');
  const forces = args.some((arg) => arg === '-D' || arg === '--force');
  if (deletes && forces) return 'discard';
  return 'none';
}

function classifyWorktree(args: readonly string[]): GitCommandKind {
  if (args[0] !== 'remove') return 'none';
  return args.some((arg) => arg === '--force' || arg === '-f') ? 'discard' : 'none';
}

/**
 * コマンド文字列を空白区切りのトークンへ分解する。
 *
 * クォートは剥がすが、**空白を挟まずに隣接した断片は 1 トークンへ結合する**。
 * これをしないと `TZ="UTC"` が `["TZ=", "UTC"]` に割れ、代入として認識できずゲートが素通りする
 * （レビューで発覚。値のクォートはシェルで最も一般的な書き方であり、難読化ではない）。
 */
function tokenize(command: string): string[] {
  const tokens: string[] = [];
  let previousEnd = -1;

  for (const match of command.matchAll(/[^\s"']+|"([^"]*)"|'([^']*)'/g)) {
    const raw = match[0];
    const start = match.index;
    const unquoted = raw.replace(/^['"]|['"]$/g, '');
    const previous = tokens.at(-1);

    if (start === previousEnd && previous !== undefined) {
      tokens[tokens.length - 1] = previous + unquoted;
    } else {
      tokens.push(unquoted);
    }
    previousEnd = start + raw.length;
  }

  return tokens;
}

function readClaimFile(filePath: string): AirspaceClaim | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
    return isAirspaceClaim(parsed) ? parsed : null;
  } catch (error: unknown) {
    // 壊れたクレーム単体でフック全体を止めないため、そのファイルだけ無効化する。
    warnFailure(`readClaimFile:${filePath}`, error);
    return null;
  }
}

function removeClaimFile(filePath: string, id: string): void {
  try {
    rmSync(filePath, { force: true });
  } catch (error: unknown) {
    // 古いクレームの削除失敗でフックを落とすより、fail-open で処理を継続する。
    warnFailure(`removeClaimFile:${id}:${filePath}`, error);
  }
}

function readComm(pid: number): string | null {
  try {
    return readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
  } catch (error: unknown) {
    // /proc は競合的に消えるため、プロセス不在として扱う。
    warnFailure(`readComm:${pid}`, error);
    return null;
  }
}

function readProcessStat(pid: number): ProcessStat | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const closeParen = stat.lastIndexOf(') ');
    if (closeParen < 0) return null;
    const fields = stat.slice(closeParen + 2).trim().split(/\s+/);
    const state = fields[0];
    const ppid = Number(fields[1]);
    const starttime = fields[19];
    if (!Number.isInteger(ppid) || starttime === undefined || state === undefined) return null;
    return { ppid, starttime, state };
  } catch (error: unknown) {
    // /proc は競合的に消えるため、プロセス不在として扱う。
    warnFailure(`readProcessStat:${pid}`, error);
    return null;
  }
}

function isAirspaceClaim(value: unknown): value is AirspaceClaim {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.sessionId === 'string' &&
    typeof candidate.pid === 'number' &&
    Number.isInteger(candidate.pid) &&
    typeof candidate.starttime === 'string' &&
    typeof candidate.worktree === 'string' &&
    typeof candidate.branch === 'string' &&
    typeof candidate.file === 'string' &&
    // files は旧バンドルのクレームに存在しない。無い場合は許容し、在る場合だけ型を検査する。
    (candidate.files === undefined ||
      (Array.isArray(candidate.files) &&
        candidate.files.every((entry) => typeof entry === 'string'))) &&
    typeof candidate.updatedAt === 'string'
  );
}

function buildReason(kind: Exclude<GateVerdict['kind'], 'pass'>, claim: AirspaceClaim): string {
  const label = kind === 'deny' ? '危険な Git 操作を停止しました' : '並行セッションを検出しました';
  return `${label}。相手セッション ${claim.sessionId.slice(0, 8)}（branch: ${claim.branch}）が同じ作業領域で生存しています。相手の終了を待つか、git worktree add .worktrees/<name> -b <branch> で作業領域を分離してください。ユーザー確認済みの場合のみ ANYTIME_AIRSPACE=off を付けて再実行できます。`;
}

function warnFailure(context: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.warn(`[anytime-airspace] ${context}: ${message}`);
}
