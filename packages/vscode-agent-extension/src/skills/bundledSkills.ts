/**
 * 配置済み版数の記録先（`<ws>/.claude/skills/<AGENT_SKILL_MARKER>`）。
 *
 * markdown 拡張の `.anytime-skills.json` とは別ファイルにする。同じ marker を共有すると、
 * 一方の拡張が manifest 全体で上書きしたときに他方の記録が消える。
 */
export const AGENT_SKILL_MARKER = '.anytime-agent-skills.json';

/** activate 時にワークスペースの .claude/skills/ へ dir 丸ごと展開する静的スキル。 */
export interface BundledSkill {
  readonly name: string;
  /** リネームで残った旧 dir を掃除するための旧スキル名。 */
  readonly oldNames?: readonly string[];
  /** 同梱をやめたファイル（スキル dir からの相対パス）。版数が上がったときに配置済みコピーから消す。 */
  readonly obsoleteFiles?: readonly string[];
}

/**
 * 同梱スキル一覧（`packages/vscode-agent-extension/skills/<name>/` が実体）。
 *
 * 同梱スクリプト(.cjs)はユーザーのワークスペースで node 単体実行されるため、拡張本体へ
 * バンドルせず素のまま展開する。テンプレート展開が必要な anytime-note はこの一覧に含めず
 * installTemplatedSkill で個別に扱う。
 */
export const BUNDLED_STATIC_SKILLS: readonly BundledSkill[] = [
  { name: 'anytime-cross-review' },
  // 開発工程で作る文書（設計書・プラン・試験設計など）の記載内容。2026-12-22 に markdown 拡張から移した。
  // 配置済みコピーは agent marker に記録が無いため、初回の activate で上書きする。
  { name: 'anytime-doc-authoring' },
  // 受け入れ試験の「自動テストの内容確認」用に、実装済みテストの内容をレビューするテスト仕様書を
  // 新規作成・更新する。実装前の試験設計（anytime-doc-authoring §5）とは向きが逆。
  { name: 'anytime-test-spec' },
  // コード・稼働中の画面から設計書を起こす。2026-12-22 に markdown 拡張から移した。
  // 配置済みコピーは agent marker に記録が無いため、初回の activate で上書きする。
  // 旧名は oldNames に載せない（外形リバースモードの旧名は dev-cycle 側が掃除する）。
  { name: 'anytime-reverse-spec' },
  // 環境・設定の read-only 診断。trail の DB・MCP に依存しないため、2026-07-16 に
  // trail 拡張同梱から移動した（配置済みコピーは agent marker 未記録 → 初回 activate で上書き）。
  {
    name: 'anytime-dev-audit',
    // 2026-12-22 に廃止した Trail の取込配線診断。
    obsoleteFiles: [
      'ingest-wiring-check.cjs',
      'ingest-wiring-check.test.cjs',
      'ingest-wiring-collect.cjs',
      'ingest-wiring-collect.test.cjs',
      'ingest-wiring-exec.cjs',
      'ingest-wiring-exec.test.cjs',
      'ingest-wiring-judge.cjs',
      'ingest-wiring-judge.test.cjs',
      'ingest-wiring-settings.cjs',
      'ingest-wiring-settings.test.cjs',
      'ingest-wiring-sql.test.cjs',
    ],
  },
  // rotation / delegation は anytime-dev-cycle の references へ統合した。
  // anytime-impl-test-design は 2026-08-22 に anytime-doc-authoring §6 へ統合した。
  // anytime-ux-archeologist（旧名 ux-archeologist）も 2026-08-22 に
  // anytime-reverse-spec の外形リバースモードへ統合した。いずれも統合先は別名スキルのため
  // （stock-cooccurrence と違い）同名 dir が移設先に残ることはなく、配布元である本拡張が
  // dev-cycle の oldNames に載せて配置済み旧 dir を掃除する。
  {
    name: 'anytime-dev-cycle',
    oldNames: [
      'anytime-agent-rotation',
      'subagent-rotation',
      'anytime-delegation',
      'codex-delegation',
      'anytime-ollama-delegation',
      'anytime-impl-test-design',
      'anytime-ux-archeologist',
      'ux-archeologist',
      // 2026-12-22 に §6（完了通知）へ統合した。anytime-debrief はその旧名。
      'anytime-session-exit',
      'anytime-debrief',
    ],
    // 2026-12-19 に廃止した ollama 委譲のスクリプトと判定基準。
    obsoleteFiles: [
      'benchmarks.json',
      'criteria.cjs',
      'ollama-benchmarks.cjs',
      'ollama-benchmarks.test.cjs',
      'ollama-delegate.cjs',
      'ollama-delegate.test.cjs',
      'ollama-probe.cjs',
      'ollama-probe.test.cjs',
      'ollama-report.cjs',
      'ollama-report.test.cjs',
      'ollama-verify.cjs',
      'references/task-criteria.md',
    ],
  },
  // 2026-07-30 に anytime-proposal からリネーム（提案書の生成から「分析と分析結果の出力
  // （提案書 / 共起グラフ .cooc.json）」へ再定義し、共起グラフ出力モード §9 を統合）。
  { name: 'anytime-analysis', oldNames: ['anytime-proposal'] },
  // 2026-08-04 に配布を取りやめた anytime-stock-cooccurrence（旧名 anytime-cooccurrence）は、
  // どの skill の oldNames にも入れない。株価特化の共起グラフ規約は別プロジェクト固有のスキルへ
  // 移したため、cleanup を登録すると移設先ワークスペースで activate するたびに
  // installStaticSkillDir が .claude/skills/<name>/ を rmSync で消す（git 追跡でも消える）。
  // 代償として、本スキルの配布を受けていたワークスペースには配置済みコピーが残る。
  // チケット駆動自動実行（tick 自身が cron を自己確保する）。.tickets/ の Markdown を正本とする。
  // 2026-07-17 に anytime-ticket-loop からリネーム（start / stop の対で名前を揃えた）。
  { name: 'anytime-loop-start', oldNames: ['anytime-ticket-loop'] },
  // 上記が確保した cron の停止。停止と「実行中チケット作業の中断」は別物のため別スキルに分けてある。
  { name: 'anytime-loop-stop', oldNames: ['anytime-ticket-loop-stop'] },
];

/**
 * 統合先を持たずに配布を取りやめたスキル。activate 時に配置先から削除する。
 *
 * oldNames と違い、本拡張の marker に配置記録がある dir だけを消す（removeObsoleteSkills）。
 * 記録の無い同名 dir はユーザー自作や他経路の配置物とみなして触らない。
 */
export const OBSOLETE_AGENT_SKILL_NAMES: readonly string[] = [
  // 2026-10-25: 利用が途絶えたため廃止（直近 90 日の起動 0 件）。
  'anytime-build-webapp',
];
