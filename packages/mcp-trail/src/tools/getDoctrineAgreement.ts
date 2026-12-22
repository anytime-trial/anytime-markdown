import { JUDGMENT_LOG_FAILED_SCOPE } from '@anytime-markdown/trail-caravan-book';
import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { resolveDbPath, resolveCaravanDbPath, resolveWorkspacePath } from '../dbPath';
import { openCaravanDb, openTrailDb } from '../sqlite/openDb';
import {
  aggregateDoctrineAgreement,
  countJudgmentLogIngestWarnings,
  countJudgmentLogMissingMaterials,
  fetchDoctrineAgreementRows,
  mergeDoctrineAgreementRows,
  type DoctrineAgreementMetrics,
  type DoctrineAgreementRow,
} from '../sqlite/doctrineJudgments';

export const GetDoctrineAgreementInputSchema = z.object({
  since: z.string().optional().describe('ISO 8601 lower bound on judged_at (inclusive)'),
  until: z.string().optional().describe('ISO 8601 upper bound on judged_at (inclusive)'),
  workspacePath: workspacePathParam,
});

export type GetDoctrineAgreementInput = z.infer<typeof GetDoctrineAgreementInputSchema>;

export type GetDoctrineAgreementResult = DoctrineAgreementMetrics & {
  /**
   * 読み取りに失敗した DB とその理由。空配列なら両 DB を読めている。
   * fail-open の縮退（片側 DB の読み失敗 → 残る側だけで集計）は維持するが、縮退した事実を
   * 返り値で運ぶ。stderr ログだけだと、DB 破損時に「全指標 0」が正常値として読まれる
   * 無言故障になる（2026-08-15 実測: caravan-book.db malformed で 74 件が 0 件に見えた）。
   */
  readonly sourceErrors: readonly string[];
  /**
   * 判断ログ（log.md）の取り込み警告の件数（caravan_failed_items の scope = judgment_log。書式外の行・
   * 欠けた代行・見つからない参照）。unreadableDeclarations に足し込み済み（spec 31.trail/24 FR-JL-5）。
   * 警告は判断の時刻を持たないため、since / until で絞らない。missingMaterials は含まない。
   */
  readonly judgmentLogWarnings: number;
  /**
   * 判断の材料（根拠・却下案・想定失敗）か成果物版の欠けた人の承認の件数（spec 31.trail/24 §2.2）。
   * unreadableDeclarations には足さない（承認は読めており、規則より前の承認がすべて該当するため）。
   * since / until で絞らない。
   */
  readonly missingMaterials: number;
};

/**
 * D2 監視指標の読み出し。**読み取り専用**で開き、ensure・遅延移行を起動しない
 * （監視のつもりの呼び出しが本番 DB のテーブルを DROP しない — getAcceptanceReview と同方針）。
 * 判断の行は判断ログ（log.md）の取り込みが書く（spec 31.trail/24）。
 *
 * 保存先は caravan-book.db（2026-08-07 移設）。移行過渡期に activity.db 側へ旧レコードが
 * 残っている間は両方を読み、(session_id, subject) の memory 優先で重複排除して集計する
 * （片側だけを読むと部分データで agreementRate が誤発火し、D2 → D1 の差し戻し判断を狂わせる）。
 */
export async function handleGetDoctrineAgreement(
  input: GetDoctrineAgreementInput,
): Promise<GetDoctrineAgreementResult> {
  // 既存 MCP ルート (buildRouteOpts) と同じ入口: 引数 > TRAIL_WORKSPACE_PATH > cwd
  const workspacePath = resolveWorkspacePath(input.workspacePath).path;
  const range = {
    ...(input.since === undefined ? {} : { since: input.since }),
    ...(input.until === undefined ? {} : { until: input.until }),
  };

  const sourceErrors: string[] = [];

  let caravanRows: DoctrineAgreementRow[] = [];
  let judgmentLogWarnings = 0;
  let missingMaterials = 0;
  try {
    const caravanDbPath = resolveCaravanDbPath({ workspacePath });
    const openedCaravan = await openCaravanDb(caravanDbPath, 'readonly');
    try {
      caravanRows = fetchDoctrineAgreementRows(openedCaravan.db, range);
      judgmentLogWarnings = countJudgmentLogIngestWarnings(openedCaravan.db, JUDGMENT_LOG_FAILED_SCOPE);
      missingMaterials = countJudgmentLogMissingMaterials(openedCaravan.db, JUDGMENT_LOG_FAILED_SCOPE);
    } finally {
      openedCaravan.close();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sourceErrors.push(`caravan-book.db read failed (falling back to activity.db only): ${message}`);
    console.error(
      `[${new Date().toISOString()}] [ERROR] [mcp-trail] get_doctrine_agreement: caravan-book.db read failed (falling back to activity.db only)`,
      err instanceof Error ? err.stack : err,
    );
  }

  let trailRows: DoctrineAgreementRow[] = [];
  try {
    const trailDbPath = resolveDbPath({ workspacePath });
    const openedTrail = await openTrailDb(trailDbPath, 'readonly');
    try {
      // fetchDoctrineAgreementRows はテーブル不在で空配列（移行完了後はここが常に空）
      trailRows = fetchDoctrineAgreementRows(openedTrail.db, range);
    } finally {
      openedTrail.close();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sourceErrors.push(`activity.db read failed (using caravan-book.db rows only): ${message}`);
    console.error(
      `[${new Date().toISOString()}] [ERROR] [mcp-trail] get_doctrine_agreement: activity.db read failed (using caravan-book.db rows only)`,
      err instanceof Error ? err.stack : err,
    );
  }

  const metrics = aggregateDoctrineAgreement(mergeDoctrineAgreementRows(caravanRows, trailRows));
  return {
    ...metrics,
    // 読めなかった log.md の行は申告の破損と同じく、一致率・指示不足率の解釈を保留させる
    unreadableDeclarations: metrics.unreadableDeclarations + judgmentLogWarnings,
    sourceErrors,
    judgmentLogWarnings,
    missingMaterials,
  };
}
