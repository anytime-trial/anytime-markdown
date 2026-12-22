import type { CaravanDbConnection } from '../db/connection/types';
import { interpretEntry } from '../ingest/judgment-log/interpretEntry';
import type { EmergencyEventKind, JudgmentLogChild } from '../ingest/judgment-log/types';
import { type CaravanLogger, noopLogger } from '../logger';

/**
 * 判断ログの `緊急操作` から、緊急イベントの理由を引く読み手（spec 31.trail/24 §1 の 4 群・FR-JL-11）。
 *
 * 理由の行き先の activity_emergency_log は activity.db にあり、取り込みの接続（caravan-book.db）からは
 * 読み取り専用の ATTACH でしか見えない。activity.db の書き手は trail-server の TrailDatabase で、
 * 別接続から UPDATE すると TrailDatabase の保存（save）で上書きされ得る。そのため取り込みは
 * caravan_judgment_log_entries に入れるだけにし、緊急イベントの一覧 APIはこの関数で理由を突き合わせる。
 */
export interface JudgmentLogEmergencyReason {
  readonly event: EmergencyEventKind;
  /** log.md に書かれた発生時刻（UTC・ISO 8601） */
  readonly occurredAt: string;
  readonly reason: string;
  readonly sessionId: string;
  readonly sourcePath: string;
  readonly lineNo: number;
}

/** 取り込み済みの `緊急操作` を全件返す。テーブルが無ければ空。子項目の JSON が読めない行はログに残して子項目なしで読む。 */
export function listJudgmentLogEmergencyReasons(
  db: CaravanDbConnection,
  logger: CaravanLogger = noopLogger,
): JudgmentLogEmergencyReason[] {
  const exists = db.exec(
    `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'caravan_judgment_log_entries'`,
  )[0]?.values.length;
  if (!exists) return [];
  const rows = db.exec(
    `SELECT body, children_json, line_no, session_id, source_path FROM caravan_judgment_log_entries
      WHERE label = '緊急操作' ORDER BY entry_at, source_path, line_no`,
  );
  const out: JudgmentLogEmergencyReason[] = [];
  for (const r of rows[0]?.values ?? []) {
    const lineNo = Number(r[2]);
    const { detail } = interpretEntry({
      label: '緊急操作',
      body: String(r[0]),
      children: parseChildren(String(r[1]), `${String(r[4])}:${lineNo}`, logger),
      lineNo,
    });
    if (detail.kind !== 'emergency') continue;
    out.push({
      event: detail.event,
      occurredAt: detail.occurredAt,
      reason: detail.reason,
      sessionId: String(r[3]),
      sourcePath: String(r[4]),
      lineNo,
    });
  }
  return out;
}

function parseChildren(json: string, where: string, logger: CaravanLogger): JudgmentLogChild[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as JudgmentLogChild[]) : [];
  } catch (err) {
    // CHECK (json_valid) があるので通常は来ない。緊急操作は子項目を取らないので空で読む
    logger.error(`[judgment-log] unreadable children_json of 緊急操作 at ${where}; read without children`, err);
    return [];
  }
}

/** log.md の時刻は分単位で書かれることが多いので、1 分以内のずれを同じイベントとみなす。 */
const MATCH_TOLERANCE_MS = 60_000;

/**
 * 緊急イベント 1 件（activity_emergency_log の行）に対応する理由を選ぶ純粋関数。
 * 同じ種類で発生時刻の差が 1 分未満のもののうち、最も近いものを返す。同じ差なら後に書いた方
 * （訂正の追記）を採る。無ければ null（「理由未記入」）。
 */
export function matchEmergencyReason(
  reasons: readonly JudgmentLogEmergencyReason[],
  event: string,
  occurredAt: string,
): JudgmentLogEmergencyReason | null {
  const at = Date.parse(occurredAt);
  if (!Number.isFinite(at)) return null;
  let best: { r: JudgmentLogEmergencyReason; diff: number } | null = null;
  for (const r of reasons) {
    if (r.event !== event) continue;
    const diff = Math.abs(Date.parse(r.occurredAt) - at);
    if (diff >= MATCH_TOLERANCE_MS) continue;
    if (best === null || diff <= best.diff) best = { r, diff };
  }
  return best?.r ?? null;
}
