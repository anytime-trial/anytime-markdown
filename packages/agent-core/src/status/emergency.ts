// Phase 5 S1 (Emergency Protocol): Kill Switch 状態台帳。
//
// 台帳は 2 種類ある。どちらも airspace claims と同居し、全 worktree で共有する。
// - 全セッションの停止: `<git-common-dir>/anytime/emergency.json`（手動の発動）
// - 1 セッションの停止: `<git-common-dir>/anytime/emergency-sessions/<sessionId>.json`（ループ検知）
//
// Why not: セッションに限った停止を emergency.json に同居させない。台帳が 1 つだと、発動のたびに
// 読んでから書くことになり、同時に書いた 2 つのうち片方が消える（先に止めたセッションが解放される、
// 手動の全停止がセッション限定へ狭まる）。セッションごとのファイルなら、書き込みは互いに独立する。
//
// 読取側（フックゲート）は台帳不在・破損・型不一致のすべてで fail-open にする。
// 誤遮断はワークスペースの全 Claude セッションを止める事故になるため、
// 「読めないときは遮断しない」を安全側と定義する（要件書 §5 非機能要求）。
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { GateVerdict } from './airspace';

const LEDGER_FILENAME = 'emergency.json';
const SESSION_LEDGER_DIR = 'emergency-sessions';
/** 台帳のファイル名に使えるセッション ID。区切り文字を含む ID でディレクトリの外へ書かない。 */
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

// airspace.ts の warnFailure と同方針（private のため複製）。fail-open は維持しつつ、
// 異常（権限エラー・破損 JSON・型不一致）を無言にしない（silent catch 禁止規約）。
function warnFailure(context: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.warn(`[anytime-emergency] ${context}: ${message}`);
}

export interface EmergencyState {
  active: boolean;
  reason: string;
  triggeredBy: string;
  /** UTC ISO 8601 */
  triggeredAt: string;
  /** セッションの台帳から読んだときだけ持つ。無ければ全セッションの停止。 */
  sessionId?: string;
}

/** ループを検知したセッションと、その内容。 */
export interface LoopKillTrigger {
  /** 空文字は「セッションが分からない」。 */
  readonly sessionId: string;
  readonly reason: string;
  /** UTC ISO 8601 */
  readonly triggeredAt: string;
}

export function emergencyLedgerPath(airspaceDir: string): string {
  return join(airspaceDir, LEDGER_FILENAME);
}

/** 1 セッションの停止の台帳。sessionId は SESSION_ID_PATTERN に合うものだけを渡す。 */
export function sessionEmergencyLedgerPath(airspaceDir: string, sessionId: string): string {
  return join(airspaceDir, SESSION_LEDGER_DIR, `${sessionId}.json`);
}

/** 台帳を読む。不在・破損・必須フィールド欠落は null（fail-open）。 */
function readLedger(ledger: string): Omit<EmergencyState, 'sessionId'> | null {
  let raw: string;
  try {
    raw = readFileSync(ledger, 'utf8');
  } catch (error: unknown) {
    // 不在（ENOENT）= Kill Switch 未発動の通常運転。毎ツール実行で呼ばれるためログしない。
    // それ以外（権限エラー等）は fail-open のまま警告を残す（無言で効かなくなる事故の可視化）。
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') warnFailure(`readEmergencyState:read:${ledger}`, error);
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      warnFailure(`readEmergencyState:shape:${ledger}`, new Error('ledger is not an object'));
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (
      typeof candidate['active'] !== 'boolean' ||
      typeof candidate['reason'] !== 'string' ||
      typeof candidate['triggeredBy'] !== 'string' ||
      typeof candidate['triggeredAt'] !== 'string'
    ) {
      warnFailure(`readEmergencyState:shape:${ledger}`, new Error('required fields missing or mistyped'));
      return null;
    }
    return {
      active: candidate['active'],
      reason: candidate['reason'],
      triggeredBy: candidate['triggeredBy'],
      triggeredAt: candidate['triggeredAt'],
    };
  } catch (error: unknown) {
    warnFailure(`readEmergencyState:parse:${ledger}`, error); // 破損 JSON も fail-open（警告付き）
    return null;
  }
}

/** 全セッションの停止の台帳を読む。不在・破損・必須フィールド欠落は null（fail-open）。 */
export function readEmergencyState(airspaceDir: string): EmergencyState | null {
  return readLedger(emergencyLedgerPath(airspaceDir));
}

/**
 * このセッションに効いている停止を読む。全セッションの停止を先に見て、無ければこのセッションの台帳を見る。
 * セッションが分からない（未指定・台帳のファイル名に使えない ID）ときは、全セッションの停止だけを見る。
 */
export function readActiveEmergency(airspaceDir: string, sessionId?: string): EmergencyState | null {
  const global = readEmergencyState(airspaceDir);
  if (global?.active) return global;
  if (sessionId === undefined || !SESSION_ID_PATTERN.test(sessionId)) return null;
  const own = readLedger(sessionEmergencyLedgerPath(airspaceDir, sessionId));
  return own?.active ? { ...own, sessionId } : null;
}

/** セッションに限った停止のうち、発動中のものを列挙する（解除コマンドの表示用）。 */
export function listSessionEmergencies(airspaceDir: string): EmergencyState[] {
  const dir = join(airspaceDir, SESSION_LEDGER_DIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') warnFailure(`listSessionEmergencies:${dir}`, error);
    return [];
  }
  return names.flatMap((name) => {
    const sessionId = name.endsWith('.json') ? name.slice(0, -'.json'.length) : '';
    if (!SESSION_ID_PATTERN.test(sessionId)) return [];
    const state = readLedger(join(dir, name));
    return state?.active ? [{ ...state, sessionId }] : [];
  });
}

function writeLedger(ledger: string, state: Omit<EmergencyState, 'sessionId'>): void {
  writeFileSync(ledger, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

/** 副作用: 全セッションの停止の台帳ファイルを書き込む（VS Code コマンドの手動の発動）。 */
export function writeEmergencyState(airspaceDir: string, state: EmergencyState): void {
  mkdirSync(airspaceDir, { recursive: true });
  const { sessionId: _sessionId, ...ledger } = state;
  writeLedger(emergencyLedgerPath(airspaceDir), ledger);
}

/**
 * 副作用: ループ検知による停止の台帳ファイルを書き込み、書いた内容を返す。
 * 止めるのは検知したセッションだけ（返り値が sessionId を持つ）。セッションが分からないときは
 * 全セッションを止める。
 *
 * Why not: ループ検知で全セッションを止めない。同じ引数の呼び出しが続くのは完了待ちの確認でも
 * 起こり、1 つのセッションの誤検知で、同じリポジトリで作業中のほかのセッションまで止まる。
 */
export function writeLoopKill(airspaceDir: string, trigger: LoopKillTrigger): EmergencyState {
  const state = {
    active: true,
    reason: trigger.reason,
    triggeredBy: 'loop-detector',
    triggeredAt: trigger.triggeredAt,
  };
  if (!SESSION_ID_PATTERN.test(trigger.sessionId)) {
    writeEmergencyState(airspaceDir, state);
    return state;
  }
  mkdirSync(join(airspaceDir, SESSION_LEDGER_DIR), { recursive: true });
  writeLedger(sessionEmergencyLedgerPath(airspaceDir, trigger.sessionId), state);
  return { ...state, sessionId: trigger.sessionId };
}

/** 副作用: 台帳ファイルをすべて削除する（Kill Switch 解除。セッションに限った停止も含む）。不在なら何もしない。 */
export function clearEmergencyState(airspaceDir: string): void {
  rmSync(emergencyLedgerPath(airspaceDir), { force: true });
  rmSync(join(airspaceDir, SESSION_LEDGER_DIR), { recursive: true, force: true });
}

/**
 * Kill Switch ゲート判定。active な台帳があるときだけ deny。
 * state が sessionId を持つときは、そのセッションだけを deny する。呼び出し元のセッションが
 * 分からなければ pass（読めないときは遮断しない、と同じ側に倒す）。
 * deny reason には解除手段（VS Code コマンドと台帳パスの手動削除）を必ず含める
 * （要件書 pre-mortem「誤発動で解除もできない」対策）。
 */
export function evaluateEmergencyGate(
  state: EmergencyState | null,
  airspaceDir: string,
  sessionId?: string,
): GateVerdict {
  if (state === null || !state.active) return { kind: 'pass' };
  if (state.sessionId !== undefined && state.sessionId !== sessionId) return { kind: 'pass' };
  const ledger =
    state.sessionId === undefined
      ? emergencyLedgerPath(airspaceDir)
      : sessionEmergencyLedgerPath(airspaceDir, state.sessionId);
  const scope = state.sessionId === undefined ? '' : 'このセッションの';
  return {
    kind: 'deny',
    reason:
      `Kill Switch 発動中のため${scope}ツール実行を停止しています。理由: ${state.reason || '未記入'}` +
      `（発動: ${state.triggeredBy} / ${state.triggeredAt}）。` +
      `解除するには VS Code コマンド「Anytime Agent: Kill Switch 解除」を実行するか、` +
      `台帳 ${ledger} を削除してください。`,
  };
}
