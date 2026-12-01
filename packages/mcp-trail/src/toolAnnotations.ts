import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';

/**
 * 全ツールの注釈（SEC-03）。分類は `spec/35.mcp/04.tool-irreversibility` の 3 段階に従う。
 *
 * - never（読み取り・判定のみ）→ readOnlyHint: true
 * - maybe のうち追記だけのもの → readOnlyHint: false, destructiveHint: false
 * - maybe のうち既存の値を上書き・置換するもの → destructiveHint: true
 * - always → destructiveHint: true
 *
 * MCP の destructiveHint は readOnlyHint が false のとき既定で true になる。追記だけのツールも
 * 明示的に false を書く。分類は名前でなく実際の振る舞いで決める（判定 #137）。
 */
const READ_ONLY: ToolAnnotations = { readOnlyHint: true };
const APPEND_ONLY: ToolAnnotations = { readOnlyHint: false, destructiveHint: false };
const OVERWRITES: ToolAnnotations = { readOnlyHint: false, destructiveHint: true };

export const TOOL_ANNOTATIONS: Readonly<Record<string, ToolAnnotations>> = {
  // never
  check_alignment: READ_ONLY,
  detect_drift: READ_ONLY,
  evaluate_approval_policy: READ_ONLY,
  evaluate_reverse_spec: READ_ONLY,
  explain_drift: READ_ONLY,
  find_code_path: READ_ONLY,
  get_c4_model: READ_ONLY,
  get_acceptance_review: READ_ONLY,
  get_analyze_status: READ_ONLY,
  get_bug_causality: READ_ONLY,
  get_bug_history: READ_ONLY,
  get_cochange_partners: READ_ONLY,
  get_code_dependencies: READ_ONLY,
  get_doctrine_agreement: READ_ONLY,
  get_important_files: READ_ONLY,
  get_odd_policy: READ_ONLY,
  get_plan_context: READ_ONLY,
  get_review_history: READ_ONLY,
  get_threat_framework: READ_ONLY,
  get_verification_status: READ_ONLY,
  list_boundary_drift: READ_ONLY,
  list_communities: READ_ONLY,
  list_community_nodes: READ_ONLY,
  list_elements: READ_ONLY,
  list_groups: READ_ONLY,
  list_instruction_judgments: READ_ONLY,
  list_open_instructions: READ_ONLY,
  list_recurring_bugs: READ_ONLY,
  list_review_target_hints: READ_ONLY,
  list_unaddressed_review_findings: READ_ONLY,
  query_code_graph: READ_ONLY,
  verify_plan_snapshot: READ_ONLY,

  // maybe: 追記だけ
  record_delegated_approval: APPEND_ONLY, // 人の判断が無い判断にだけ、1 回だけ付く
  record_plan_snapshot: APPEND_ONLY,
  search_caravan_book: APPEND_ONLY, // 検索文とヒットを caravan_search_events に残す（Codex レビュー指摘）
  resolve_drift: APPEND_ONLY, // 未解消のイベントだけを解消にする
  resolve_underspecified_points: APPEND_ONLY, // 最初の回答が勝ち、再解消は no-op

  // maybe: 上書き・置換
  analyze_current_code: OVERWRITES, // 現在のコードグラフを置き換える
  link_review_to_commit: OVERWRITES, // override_auto で既存の紐づけを置き換える
  // SHORTCUT: 名前は読み取りだが、一覧の前にレイアウトを書き込む. ceiling: 注釈は実態どおり書き込み扱い. upgrade: K9 で書き込みを分けたら READ_ONLY へ戻す.
  list_caravan_communities: OVERWRITES,
  record_doctrine_judgment: OVERWRITES, // 同じ session_id + subject の再記録は人の判断・代行を消して上書きする
  record_human_decision: OVERWRITES, // 再記録で理由・前提を置き換える
  record_instruction: OVERWRITES, // 再宣言でセッションの所属を移す
  upsert_caravan_community_summaries: OVERWRITES,
  upsert_community_mappings: OVERWRITES,
  upsert_community_summaries: OVERWRITES,

  // always（tags 省略時に全リリースのグラフを消して作り直す。tags 指定時は maybe だが、注釈は静的なので重い側に合わせる）
  analyze_release_code: OVERWRITES,
};

/** 注釈の表に無いツールは登録させない。分類の無いツールを黙って公開しないため。 */
export function annotationsFor(toolName: string): ToolAnnotations {
  const annotations = TOOL_ANNOTATIONS[toolName];
  if (annotations === undefined) {
    throw new Error(`mcp-trail: tool "${toolName}" has no entry in TOOL_ANNOTATIONS (SEC-03). Classify it before registering.`);
  }
  return annotations;
}

/**
 * server.registerTool を包み、注釈を表から付ける。各登録箇所に注釈を書かせないのは、表と登録の
 * 二重管理になり、片方だけ直す事故を防ぐため。登録側に annotations があっても表が優先する。
 */
export function applyToolAnnotations(server: McpServer): void {
  const register = server.registerTool.bind(server);
  const registerWithAnnotations: typeof server.registerTool = (name, config, cb) =>
    register(name, { ...config, annotations: annotationsFor(name) }, cb);
  server.registerTool = registerWithAnnotations;
}
