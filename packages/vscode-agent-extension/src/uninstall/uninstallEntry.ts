// vscode:uninstall から、VS Code の外の node で実行される（package.json の scripts）。
// 拡張が ~/.claude へ置いたフックの登録とスクリプトを外す。残すと、拡張が無いのに全セッションで
// フックが動き続け、Kill Switch の発動中なら解除コマンドの無いまま遮断が続く。
//
// vscode モジュールは使えない。ログの出力先（OutputChannel）も無いため、失敗は stderr へ出す。
// ワークスペースごとの設定（.claude/settings.local.json の文書点検フック、.claude/skills）には触れない。
// どのワークスペースで使われたかをここからは知れず、スクリプトがワークスペースに残る限り壊れもしない。
import { removeClaudeHooks } from '../hooks/claudeHookSetup';
import { removeMemoryHooks } from '../hooks/memoryHookSetup';

function run(name: string, remove: () => boolean): void {
  try {
    if (!remove()) {
      console.error(`[${new Date().toISOString()}] [WARN] [anytime-agent] ${name}: ~/.claude が無いか settings.json を読めないため、何も変更していません`);
    }
  } catch (err) {
    console.error(`[${new Date().toISOString()}] [ERROR] [anytime-agent] ${name} に失敗しました`, err);
  }
}

run('フックの削除', removeClaudeHooks);
run('記憶層のフックの削除', removeMemoryHooks);
