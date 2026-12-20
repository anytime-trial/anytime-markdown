// JSONL spool の汎用機構（rename 先行の引き取り・送信確定後の削除・孤児回収・滞留上限）。
//
// emergencySpool（Phase 5 S2）で確立したパターンを、Stop フック記録（flight-review /
// safe-point）へも使うために抽出した。書き手はフック（短命プロセス。TS の append または
// bash の `printf >>`）、読み手は拡張の定期 drain で、read → rm の間に追記された行を
// 失わないこと、および取込先が受理するまでファイルを消さないことが要件。イベント型ごとの検証・宛先は各ラッパー（emergencySpool /
// stopHookSpool）が持ち、本モジュールは行の入出力だけを扱う。
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

import { currentProcessIdentity, isProcessAlive } from '@anytime-markdown/trail-activity/processIdentity';

export type SpoolErrorReporter = (message: string) => void;

/**
 * 副作用: spool へ 1 行追記する。滞留が max 以上なら追記を拒否して `onError` へ通知する
 * （silent 破棄禁止。古い行を残すのは、発端イベントの方が原因調査に有用なため）。
 * 失敗はすべて fail-open。
 */
export function appendJsonlSpool<T>(
  path: string,
  value: T,
  max: number,
  onError: SpoolErrorReporter,
): void {
  try {
    mkdirSync(dirname(path), { recursive: true }); // 拡張未配置の環境でも spool だけは書ける
    if (existsSync(path)) {
      const lines = readFileSync(path, 'utf8').split('\n').filter((l) => l.trim() !== '');
      if (lines.length >= max) {
        onError(`spool が上限 ${max} 件に達したため追記を破棄した: ${JSON.stringify(value).slice(0, 200)}`);
        return;
      }
    }
    appendFileSync(path, `${JSON.stringify(value)}\n`, 'utf8');
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    onError(`spool への追記に失敗した (${reason}): ${path}`);
  }
}

/**
 * 退避ファイル本文を 1 行ずつ検証して積む。
 * 壊れた行・型不一致の行は捨てるが `onError` へ渡して黙って消さない。
 */
function parseSpoolLines<T>(
  raw: string,
  isValid: (value: unknown) => value is T,
  onError: SpoolErrorReporter,
): T[] {
  const rows: T[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isValid(parsed)) {
        rows.push(parsed);
      } else {
        onError(`spool の行を破棄した (型不一致): ${trimmed.slice(0, 200)}`);
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      onError(`spool の行を破棄した (${reason}): ${trimmed.slice(0, 200)}`);
    }
  }
  return rows;
}

const CLAIM_INFIX = '.draining-';
/** 退避ファイル名の所有者部分（`p<pid>-<starttime>-<uuid>`）。無いものは所有者なし = 回収してよい。 */
const CLAIM_OWNER = /^p(\d+)-(\d+|x)-/;

/** 自プロセスが送信中の退避ファイル。pid は自分でも、送信中かどうかは名前だけでは分からない。 */
const activeClaimFiles = new Set<string>();

/**
 * 引き取った spool。`settle` を呼ぶまでファイルは残るため、途中でプロセスが終了しても
 * 次回の引き取りで全件を再回収できる（at-least-once。重複は取込側の冪等 INSERT が吸収する）。
 */
export interface JsonlSpoolClaim<T> {
  readonly events: readonly T[];
  /** 副作用: 未送信の `remaining` だけを次回分として残し、引き取ったファイルを消す。 */
  settle(remaining: readonly T[]): void;
}

interface ClaimContext<T> {
  readonly path: string;
  readonly max: number;
  readonly isValid: (value: unknown) => value is T;
  readonly onError: SpoolErrorReporter;
}

interface ClaimedFile {
  readonly file: string;
  /** 読み取り済みのバイト数。これより後ろは、rename 前に開いていた書き手が足した行。 */
  readonly bytesRead: number;
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function newClaimPath(path: string): string {
  const { pid, startTime } = currentProcessIdentity();
  return `${path}${CLAIM_INFIX}p${pid}-${startTime ?? 'x'}-${randomUUID()}`;
}

/** 他プロセス、または自プロセスの別の引き取りが送信中のファイルか。 */
function isClaimInUse(file: string, suffix: string): boolean {
  if (activeClaimFiles.has(file)) return true;
  const owner = CLAIM_OWNER.exec(suffix);
  if (owner === null) return false;
  const pid = Number(owner[1]);
  if (pid === process.pid) return false;
  return isProcessAlive({ pid, startTime: owner[2] === 'x' ? null : owner[2] });
}

/** 所有者のいない退避ファイル（中断・読取失敗・前回の未送信分）を列挙する。 */
function listOrphanedClaims(path: string): string[] {
  const prefix = `${basename(path)}${CLAIM_INFIX}`;
  let entries: string[];
  try {
    entries = readdirSync(dirname(path));
  } catch {
    return []; // ディレクトリ不在 = spool 未作成の通常運転
  }
  return entries
    .filter((entry) => entry.startsWith(prefix) && !entry.endsWith('.tmp'))
    .filter((entry) => !isClaimInUse(join(dirname(path), entry), entry.slice(prefix.length)))
    .map((entry) => join(dirname(path), entry));
}

/** 自プロセス名義へ rename して占有する。他の drain に先を越されたら null。 */
function takeFile<T>(source: string, ctx: ClaimContext<T>): string | null {
  const target = newClaimPath(ctx.path);
  try {
    renameSync(source, target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      ctx.onError(`spool の rename に失敗した (${describeError(err)}): ${source}`);
    }
    return null;
  }
  activeClaimFiles.add(target);
  return target;
}

/**
 * 読取自体の失敗（EIO・権限等）ではファイルを**残置**して null を返す（次回に再試行。
 * 読めていないイベントを削除すると記録が消失する）。
 */
function readClaimedFile<T>(file: string, ctx: ClaimContext<T>): { claimed: ClaimedFile; rows: T[] } | null {
  let raw: Buffer;
  try {
    raw = readFileSync(file);
  } catch (err) {
    ctx.onError(`退避 spool の読取に失敗した (${describeError(err)})。残置して次回再試行する: ${file}`);
    activeClaimFiles.delete(file);
    return null;
  }
  const rows = parseSpoolLines(raw.toString('utf8'), ctx.isValid, ctx.onError);
  return { claimed: { file, bytesRead: raw.length }, rows };
}

/**
 * 引き取り後に足された行。rename 前にファイルを開いていた書き手は、rename 後も同じ実体へ書く。
 * 書き手とのロックは取らない。書き手はどれも開いた直後に 1 行書いて閉じるため、送信の往復を
 * またいで開いたままになるのは、書き手がその間に停止させられた場合に限られる。
 */
function readLateRows<T>(files: readonly ClaimedFile[], ctx: ClaimContext<T>): T[] {
  return files.flatMap(({ file, bytesRead }) =>
    parseSpoolLines(readFileSync(file).subarray(bytesRead).toString('utf8'), ctx.isValid, ctx.onError),
  );
}

/**
 * 上限を超えた分を、引き取り時の順序で新しい側から選ぶ（発端の記録を残す）。
 * `remaining` は送信側が並べ替えるため、その末尾が新しいとは限らない。
 */
function selectOverflow<T>(remaining: readonly T[], events: readonly T[], max: number): ReadonlySet<T> {
  if (remaining.length <= max) return new Set();
  const order = new Map(events.map((event, index) => [event, index]));
  const rank = (row: T): number => order.get(row) ?? events.length;
  return new Set([...remaining].sort((a, b) => rank(a) - rank(b)).slice(max));
}

/** 未送信分を所有者なしの退避ファイルとして原子的に書く。 */
function writeRetained<T>(remaining: readonly T[], events: readonly T[], ctx: ClaimContext<T>): void {
  if (remaining.length === 0) return;
  const overflow = selectOverflow(remaining, events, ctx.max);
  for (const dropped of overflow) {
    ctx.onError(`spool が上限 ${ctx.max} 件に達したため未送信の記録を破棄した: ${JSON.stringify(dropped).slice(0, 200)}`);
  }
  const body = remaining.filter((row) => !overflow.has(row)).map((row) => `${JSON.stringify(row)}\n`).join('');
  const target = `${ctx.path}${CLAIM_INFIX}retained-${randomUUID()}`;
  writeFileSync(`${target}.tmp`, body, 'utf8');
  renameSync(`${target}.tmp`, target);
}

function settleClaim<T>(
  { files, events }: { readonly files: readonly ClaimedFile[]; readonly events: readonly T[] },
  remaining: readonly T[],
  ctx: ClaimContext<T>,
): void {
  try {
    writeRetained([...remaining, ...readLateRows(files, ctx)], events, ctx);
  } catch (err) {
    // 未送信分を残せないうちに消すと失われる。元ファイルを残し、次回に全件を再送する。
    ctx.onError(`未送信の記録を残せなかった (${describeError(err)})。退避 spool を残して次回再送する: ${ctx.path}`);
    for (const { file } of files) activeClaimFiles.delete(file);
    return;
  }
  for (const { file } of files) {
    try {
      rmSync(file, { force: true });
    } catch (err) {
      // 次回に同じ内容が再回収され得る（at-least-once。取込側の冪等 INSERT が吸収する）。
      ctx.onError(`退避 spool の削除に失敗した (${describeError(err)}): ${file}`);
    }
    activeClaimFiles.delete(file);
  }
}

/**
 * 副作用: spool を自プロセスの退避ファイルへ rename して引き取る。**読む前に rename する**
 * （read → rm の間の追記を失わない。rename は同一ディレクトリ内で原子的）。
 * 所有者のいない `.draining-*` も先に回収する。呼び出し側は送信後に必ず `settle` を呼ぶ。
 * 壊れた行・型不一致の行は捨てるが `onError` へ渡して黙って消さない。
 */
export function claimJsonlSpool<T>(ctx: ClaimContext<T>): JsonlSpoolClaim<T> {
  const files: ClaimedFile[] = [];
  const events: T[] = [];
  const sources = [...listOrphanedClaims(ctx.path), ...(existsSync(ctx.path) ? [ctx.path] : [])];
  for (const source of sources) {
    const file = takeFile(source, ctx);
    const read = file === null ? null : readClaimedFile(file, ctx);
    if (read === null) continue;
    files.push(read.claimed);
    events.push(...read.rows);
  }
  return { events, settle: (remaining) => settleClaim({ files, events }, remaining, ctx) };
}
