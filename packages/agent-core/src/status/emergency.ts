// Phase 5 S1 (Emergency Protocol): Kill Switch 状態台帳。
//
// 台帳は `<git-common-dir>/anytime/emergency.json`（airspace claims と同居。全 worktree 共有）。
// 読取側（フックゲート）は台帳不在・破損・型不一致のすべてで fail-open にする。
// 誤遮断はワークスペースの全 Claude セッションを止める事故になるため、
// 「読めないときは遮断しない」を安全側と定義する（要件書 §5 非機能要求）。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { GateVerdict } from './airspace';

const LEDGER_FILENAME = 'emergency.json';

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
  /** あれば、このセッションだけを止める。無ければ全セッションを止める（手動の発動・旧版の台帳）。 */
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

/** 台帳を読む。不在・破損・必須フィールド欠落は null（fail-open）。 */
export function readEmergencyState(airspaceDir: string): EmergencyState | null {
  const ledger = emergencyLedgerPath(airspaceDir);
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
    const sessionId = candidate['sessionId'];
    return {
      active: candidate['active'],
      reason: candidate['reason'],
      triggeredBy: candidate['triggeredBy'],
      triggeredAt: candidate['triggeredAt'],
      ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
    };
  } catch (error: unknown) {
    warnFailure(`readEmergencyState:parse:${ledger}`, error); // 破損 JSON も fail-open（警告付き）
    return null;
  }
}

/** 副作用: 台帳ファイルを書き込む（発動・解除は VS Code コマンド経由のみの想定）。 */
export function writeEmergencyState(airspaceDir: string, state: EmergencyState): void {
  mkdirSync(airspaceDir, { recursive: true });
  writeFileSync(emergencyLedgerPath(airspaceDir), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

/** 副作用: 台帳ファイルを削除する（Kill Switch 解除）。不在なら何もしない。 */
export function clearEmergencyState(airspaceDir: string): void {
  const ledger = emergencyLedgerPath(airspaceDir);
  if (!existsSync(ledger)) return;
  rmSync(ledger);
}

/**
 * ループ検知が台帳へ書く内容を決める。書き換えないときは null。
 *
 * Why not: ループ検知で全セッションを止めない。同じ引数の呼び出しが続くのは完了待ちの確認でも
 * 起こり、1 つのセッションの誤検知で、同じリポジトリで作業中のほかのセッションまで止まる。
 * 台帳は 1 つなので、別のセッションが既に停止中なら範囲を全セッションへ広げる（先に止めた
 * セッションを、後から来た検知で解放しない）。全セッションの停止は書き換えない（範囲を狭めない）。
 */
export function loopKillState(
  existing: EmergencyState | null,
  trigger: LoopKillTrigger,
): EmergencyState | null {
  const state: EmergencyState = {
    active: true,
    reason: trigger.reason,
    triggeredBy: 'loop-detector',
    triggeredAt: trigger.triggeredAt,
  };
  if (existing === null || !existing.active) {
    return trigger.sessionId === '' ? state : { ...state, sessionId: trigger.sessionId };
  }
  if (existing.sessionId === undefined) return null;
  return existing.sessionId === trigger.sessionId ? { ...state, sessionId: trigger.sessionId } : state;
}

/**
 * Kill Switch ゲート判定。active な台帳があるときだけ deny。
 * 台帳が sessionId を持つときは、そのセッションだけを deny する。呼び出し元のセッションが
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
  const ledger = emergencyLedgerPath(airspaceDir);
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
