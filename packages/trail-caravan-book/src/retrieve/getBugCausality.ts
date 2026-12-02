import type { CaravanDbConnection } from '../db/connection/types';
import { sourceRef, type SourceRef } from './sourceRef';
import { totalOf } from './page';
import { isTrustExcluded, type Trust } from './trust';
import { edgeTrustSql, findingTrustSql, toTrust, trustExclusionSql } from './trustSql';

/**
 * 因果カード取得（spec memory-core §7.6・proposal 20260809 U1b）。
 *
 * ふりかえり時に「不具合がどういう原因で発生したか」を、汎用検索の点結果では
 * なく `caravan_bug_fixes` + 型付きエッジの連鎖として 1 カードで返す。
 * カード 1 件は 500 トークン以下を目標に、自由文フィールドを切り詰める。
 */

export interface GetBugCausalityInput {
  query?: string;
  commit_sha?: string;
  file_path?: string;
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
}

export interface BugCausalityCard {
  bug: { id: string; display_name: string; package: string; category: string; committed_at: string };
  /** 修正が触ったファイル（先頭 3 件。file_path 起点の照合と再発調査の足がかり） */
  affected_files: string[];
  fix_commit: { sha: string; subject: string; why: string | null };
  introduced_commit: { sha: string; inferred: true } | null;
  /** 会話の抜粋なので agent。agent を除外したときは null（原因の会話が無い場合と同じ形） */
  root_cause_episode: { id: string; excerpt: string; source: SourceRef; trust: Trust } | null;
  /**
   * id は caravan_entities の ReviewFinding（caravan_review_findings の id ではない）ため、出典の種別は entity。
   * 区分は指摘そのもの（親レビューと抽出経路）で決める
   */
  precursor_findings: Array<{ id: string; excerpt: string; source: SourceRef; trust: Trust }>;
  recurrence: { same_file_bug_count: number; same_category_count: number };
  /**
   * 区分は Bug と結び付けた edge の区分（「関連する」という主張の出自）。entity 全体の区分ではないので、
   * 同じ Decision でも search（繋がる全 edge の最強）や get_plan_context と値が違い得る
   */
  related_decisions: Array<{ id: string; display_name: string; source: SourceRef; trust: Trust }>;
  /** 出典（FR-20）: 修正コミット */
  source: SourceRef;
  /** 信頼区分（FR-22）: 修正コミットは一次記録 */
  trust: Trust;
}

export interface GetBugCausalityResult {
  cards: BugCausalityCard[];
  matched: boolean;
}

const WHY_MAX_CHARS = 500;
const EXCERPT_MAX_CHARS = 200;
const DEFAULT_LIMIT = 3;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** LIKE パターンへ埋め込むユーザー入力の % / _ / \ を無効化する（ESCAPE '\\' とペアで使う） */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** 入力条件から WHERE 句の条件式とバインド値を組み立てる。 */
function buildSearchConditions(input: GetBugCausalityInput): { conditions: string[]; params: (string | number)[] } {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (input.commit_sha) {
    conditions.push(`bf.commit_sha LIKE ?`);
    params.push(`${input.commit_sha}%`);
  }
  if (input.file_path) {
    // JSON 配列への LIKE 部分一致は auth.ts が auth.tsx にも当たる。json_each で
    // 「完全一致 or ディレクトリ prefix」に限定する（getBugHistory / listRecurringBugs と同流儀）
    conditions.push(
      `EXISTS (SELECT 1 FROM json_each(bf.affected_file_paths_json) je
                WHERE je.value = ? OR je.value LIKE ? ESCAPE '\\')`,
    );
    params.push(input.file_path, `${escapeLike(input.file_path)}/%`);
  }
  if (input.query) {
    // 空白区切りトークンの AND（subject_summary か Bug 表示名のどちらかに現れること）
    for (const token of input.query.split(/\s+/).filter((t) => t.length > 0)) {
      conditions.push(`(bf.subject_summary LIKE ? ESCAPE '\\' OR bug.display_name LIKE ? ESCAPE '\\')`);
      params.push(`%${escapeLike(token)}%`, `%${escapeLike(token)}%`);
    }
  }
  return { conditions, params };
}

/**
 * 同一ファイルを触った他のバグ修正数と、カードに載せる変更ファイル（先頭 3 件）を返す。
 * json_each の完全一致で数える（LIKE 部分一致は別ファイルの再発を混入させる）。
 */
function countSameFileBugs(
  db: CaravanDbConnection,
  bugFixId: string,
  affectedJson: string,
): { sameFileBugCount: number; affectedFiles: string[] } {
  let sameFileBugCount = 0;
  let affectedFiles: string[] = [];
  try {
    const parsed: unknown = JSON.parse(affectedJson);
    const files = Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
    affectedFiles = files.slice(0, 3);
    if (files.length > 0) {
      const ph2 = files.map(() => '?').join(', ');
      const fileRows = db.exec(
        `SELECT COUNT(DISTINCT bf2.id)
           FROM caravan_bug_fixes bf2, json_each(bf2.affected_file_paths_json) je
          WHERE bf2.id != ? AND je.value IN (${ph2})`,
        [bugFixId, ...files],
      );
      sameFileBugCount = Number(fileRows[0]?.values?.[0]?.[0] ?? 0);
    }
  } catch (err) {
    // affected_file_paths_json は CHECK (json_valid) 済み。壊れていても 0 で続行するが、無言にはしない
    // eslint-disable-next-line no-console
    console.warn(
      `[${new Date().toISOString()}] [WARN] getBugCausality: broken affected_file_paths_json id=${bugFixId}: ${String(err)}`,
    );
  }
  return { sameFileBugCount, affectedFiles };
}

function loadPrecursorFindings(
  db: CaravanDbConnection,
  bugEntityId: string,
  excludeTrust: readonly Trust[] | undefined,
): BugCausalityCard['precursor_findings'] {
  // 予兆: ReviewFinding --precedes--> Bug。指摘の行が引けない entity は findingTrustSql が external に倒す
  const trustExpr = findingTrustSql('r', 'rf');
  const exclusion = trustExclusionSql(trustExpr, excludeTrust);
  const findingRows = db.exec(
    `SELECT f.id, f.display_name, ${trustExpr}
       FROM caravan_edges e
       JOIN caravan_entities f ON f.id = e.subject_entity_id
       LEFT JOIN caravan_review_findings rf ON rf.finding_entity_id = f.id
       LEFT JOIN caravan_reviews r ON r.id = rf.review_id
      WHERE e.predicate = 'precedes' AND e.object_entity_id = ? AND e.valid_to IS NULL${exclusion.sql}
      ORDER BY e.valid_from DESC LIMIT 3`,
    [bugEntityId, ...exclusion.params],
  );
  return (findingRows[0]?.values ?? []).map((f) => ({
    id: f[0] as string,
    excerpt: truncate((f[1] as string) ?? '', EXCERPT_MAX_CHARS),
    source: sourceRef('entity', f[0] as string),
    trust: toTrust(f[2]),
  }));
}

function loadRelatedDecisions(
  db: CaravanDbConnection,
  bugEntityId: string,
  excludeTrust: readonly Trust[] | undefined,
): BugCausalityCard['related_decisions'] {
  // 関連する決定: Bug と任意の述語で結ばれた Decision（向き不問）
  const trustExpr = edgeTrustSql('e');
  const exclusion = trustExclusionSql(trustExpr, excludeTrust);
  const decisionRows = db.exec(
    `SELECT d.id, d.display_name, ${trustExpr}
       FROM caravan_edges e
       JOIN caravan_entities d
         ON d.id = CASE WHEN e.subject_entity_id = ? THEN e.object_entity_id ELSE e.subject_entity_id END
      WHERE (e.subject_entity_id = ? OR e.object_entity_id = ?)
        AND e.valid_to IS NULL AND d.type = 'Decision'${exclusion.sql}
      ORDER BY e.valid_from DESC LIMIT 3`,
    [bugEntityId, bugEntityId, bugEntityId, ...exclusion.params],
  );
  return (decisionRows[0]?.values ?? []).map((d) => ({
    id: d[0] as string,
    display_name: truncate((d[1] as string) ?? '', EXCERPT_MAX_CHARS),
    source: sourceRef('entity', d[0] as string),
    trust: toTrust(d[2]),
  }));
}

/** 検索結果 1 行（bug_fixes JOIN entities JOIN episodes）から因果カード 1 件を組み立てる。 */
function buildCard(
  db: CaravanDbConnection,
  row: readonly unknown[],
  excludeTrust: readonly Trust[] | undefined,
): BugCausalityCard {
  const bugFixId = row[0] as string;
  const commitSha = row[1] as string;
  const bugEntityId = row[2] as string;
  const bugDisplayName = row[3] as string;
  const pkg = row[4] as string;
  const category = row[5] as string;
  const subject = row[6] as string;
  const bodyExcerpt = (row[7] as string | null) ?? '';
  const introducedSha = row[8] as string | null;
  const episodeId = row[9] as string | null;
  const episodeExcerpt = (row[10] as string | null) ?? '';
  const committedAt = row[11] as string;
  const affectedJson = (row[12] as string | null) ?? '[]';

  const precursorFindings = loadPrecursorFindings(db, bugEntityId, excludeTrust);

  // 再発性: 同カテゴリ（package × category）と同一ファイルを触った他のバグ修正
  const catRows = db.exec(
    `SELECT COUNT(*) FROM caravan_bug_fixes WHERE package = ? AND category = ? AND id != ?`,
    [pkg, category, bugFixId],
  );
  const sameCategoryCount = Number(catRows[0]?.values?.[0]?.[0] ?? 0);
  const { sameFileBugCount, affectedFiles } = countSameFileBugs(db, bugFixId, affectedJson);

  return {
    bug: { id: bugEntityId, display_name: bugDisplayName, package: pkg, category, committed_at: committedAt },
    affected_files: affectedFiles,
    fix_commit: {
      sha: commitSha,
      subject,
      why: bodyExcerpt === '' ? null : truncate(bodyExcerpt, WHY_MAX_CHARS),
    },
    introduced_commit: introducedSha === null || introducedSha === '' ? null : { sha: introducedSha, inferred: true },
    root_cause_episode:
      episodeId === null || isTrustExcluded('agent', excludeTrust)
        ? null
        : {
            id: episodeId,
            excerpt: truncate(episodeExcerpt, EXCERPT_MAX_CHARS),
            source: sourceRef('episode', episodeId),
            trust: 'agent',
          },
    precursor_findings: precursorFindings,
    recurrence: { same_file_bug_count: sameFileBugCount, same_category_count: sameCategoryCount },
    related_decisions: loadRelatedDecisions(db, bugEntityId, excludeTrust),
    source: sourceRef('commit', commitSha),
    trust: 'primary',
  };
}

export function getBugCausality(db: CaravanDbConnection, input: GetBugCausalityInput): GetBugCausalityResult {
  const { total: _total, ...result } = getBugCausalityPage(db, input);
  return result;
}

/** getBugCausality に、上限で切る前の該当件数（total）を添える（FR-21） */
export function getBugCausalityPage(
  db: CaravanDbConnection,
  input: GetBugCausalityInput,
): GetBugCausalityResult & { readonly total: number } {
  const { conditions, params } = buildSearchConditions(input);
  // カードの本体（修正コミット）は primary。primary を除外したら返すカードは無い
  if (conditions.length === 0 || isTrustExcluded('primary', input.exclude_trust)) {
    return { cards: [], matched: false, total: 0 };
  }

  const limit = input.limit ?? DEFAULT_LIMIT;
  const rows = db.exec(
    `SELECT bf.id, bf.commit_sha, bf.bug_entity_id, bug.display_name, bf.package, bf.category,
            bf.subject_summary, bf.body_excerpt, bf.introduced_commit_sha,
            bf.root_cause_episode_id, ep.raw_excerpt, bf.committed_at,
            bf.affected_file_paths_json,
            COUNT(*) OVER () AS total
       FROM caravan_bug_fixes bf
       JOIN caravan_entities bug ON bug.id = bf.bug_entity_id
       LEFT JOIN caravan_episodes ep ON ep.id = bf.root_cause_episode_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY bf.committed_at DESC
      LIMIT ${Number(limit)}`,
    params,
  );

  const cards: BugCausalityCard[] = [];
  for (const row of rows[0]?.values ?? []) {
    cards.push(buildCard(db, row, input.exclude_trust));
  }

  return { cards, matched: cards.length > 0, total: totalOf(rows) };
}
