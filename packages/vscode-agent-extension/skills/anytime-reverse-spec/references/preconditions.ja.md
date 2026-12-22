# 前提条件 / ガード

更新日: 2026-12-22

`anytime-reverse-spec` の手順書。`{skillDir}`・`{workDir}`、モデルと effort、待ち合わせ、成果の受け渡しは `SKILL.md`「委譲の決まり」に従う。

実行開始時に順番に確認し、いずれか欠落時は中断してユーザーに具体的な対処を指示する。

1. `repoRoot` **の解決**

オプション `repoRoot` が未指定の場合、VS Code 設定 `anytimeTrail.workspace.path` を以下の順で読み取って解決する。**このパスは Anytime Trail 拡張のコード解析対象（=Trail DB に格納されたコードグラフの出処）と一致する必要がある**ため、`$(pwd)` を確認なしに既定値へ使ってはいけない。

```bash
WS={cwd} node -e '
const fs = require("fs");
const path = require("path");
const ws = process.env.WS;
const stripJsonc = (s) => s.replace(/\/\*[\s\S]*?\*\//g,"").replace(/(^|[^:])\/\/[^\n]*/g,"$1");
const settings = {};
// 優先度の低い順。後から読んだ設定が上書きする（VS Code と同じくワークスペース設定が勝つ）。
const candidates = [
    path.join(process.env.HOME || "", ".config/Code/User/settings.json"),
    path.join(process.env.HOME || "", ".vscode-server/data/User/settings.json"),
    path.join(ws, ".vscode/settings.json"),
];
for (const f of candidates) {
    if (!fs.existsSync(f)) continue;
    try { Object.assign(settings, JSON.parse(stripJsonc(fs.readFileSync(f, "utf8")))); } catch (e) { console.error("設定を読めません: " + f + ": " + e.message); }
}
// 未設定なら空文字を返す。ws へ置き換えると、未設定であることが分からず、下の確認を飛ばしてしまう。
console.log(settings["anytimeTrail.workspace.path"] || "");
'
```

判定:

- 設定値が見つかり、かつ `test -d "{wsPath}"` が真 → `repoRoot={wsPath}` として続行
- 設定値が見つかり、ディレクトリが存在しない → 「Anytime Trail の Workspace: Path 設定が指すディレクトリ `{wsPath}` が存在しません。VS Code の設定を修正してください」と表示して中断
- 設定値が空 → 拡張は「開いているワークスペース」を解析対象にしている。現在の Git リポジトリのルート（`git rev-parse --show-toplevel`）を候補とし、`mcp__mcp-trail__list_communities` に `repoName=<候補のフォルダ名>` を渡して 1 件以上返れば `repoRoot={候補}` として続行する。0 件なら「Anytime Trail の Workspace: Path（`anytimeTrail.workspace.path`）を VS Code で設定するか、`repoRoot` オプションで明示してください」と表示して中断する

> [!IMPORTANT]
> Trail DB のコードグラフは Anytime Trail 拡張がコード解析時に対象としたパス（= `anytimeTrail.workspace.path`）から生成されている。devcontainer 用 workspace やビルド成果物のみ置かれたディレクトリで本スキルを起動した場合、解析対象のソースは別の場所にあるため `repoRoot` を必ず設定値で解決すること。`pwd` と設定値が異なる場合は **設定値を優先**する。

2. **mcp-trail サーバ稼働確認**

`mcp__mcp-trail__list_communities` を呼び、エラーが返れば `claude mcp get mcp-trail` で登録状態を確認し、状態に応じて中断する。

未登録（`No MCP server found`）の場合は、以下のインストールコマンドをユーザーに提示して中断する。

```bash
# インストール済み拡張機能から mcp-trail-server.js を検出してプロジェクトスコープで登録
# （$HOME 基準で検出。見つからないまま空パスを登録しないよう必ずガードする）
SERVER_PATH=$(ls -t "$HOME"/.vscode-server/extensions/anytime-trial.anytime-trail-*/dist/mcp-trail-server.js 2>/dev/null | head -1)
if [ -z "$SERVER_PATH" ]; then
  echo "mcp-trail-server.js が見つかりません（Anytime Trail 拡張 v0.16.0 以上が必要）" >&2
else
  claude mcp add --scope project mcp-trail -- node "$SERVER_PATH"
fi
```

登録後はセッションを `/clear` で再起動してから再実行する必要がある。

`mcp-trail-server.js` が見つからない場合（拡張機能 v0.16.0 未満）は「Anytime Trail 拡張 v0.16.0 以上をインストールしてください」と表示して中断する。

登録済みだが Status が `✗ Failed` の場合は「Anytime Trail 拡張を VS Code で起動してください」と表示して中断する。

3. **anytime-reverse-codegraph 部分実行確認**

`mcp__mcp-trail__list_communities` のレスポンスを走査し、`name` が付与されたコミュニティの件数を集計する。

- 0 件なら「先に anytime-reverse-codegraph を実行してください」と表示して中断
- 1 件以上あれば続行。`name` が空のコミュニティは Phase 0-1 でスキップ対象として警告ログに記録する
- カバレッジ（命名済み件数 / 全件数）が **30% 未満** であっても **中断はしない**。「カバレッジが極端に低い旨」「未命名分は章 2 の未命名表に label のみ列挙される旨」「より充実した設計書が必要なら `/anytime-reverse-codegraph` を実行する旨」を **警告として 1 度だけ表示** し、そのまま実行を続行する

> [!NOTE]
> 「全件命名済みでなければ中断」ではなく「1 件でも命名済みがあれば章 3 の対象として進める」緩和版。`anytime-reverse-codegraph` を増分実行している環境（一部コミュニティのみ命名済み）でも本スキルが動作する。命名済み件数 / 全体件数を実行ログ冒頭に出力する。低カバレッジでも警告のみで続行し、ユーザー判断を奪わない。

4. **C4 モデル存在確認**

`mcp__mcp-trail__get_c4_model` を呼び、以下のいずれかなら中断:

- 例外（`Cannot read properties of undefined (reading 'projectRoot')` 等）→ 「mcp-trail サーバの C4 派生計算で例外が発生しました。Anytime Trail 拡張のバージョン互換性、または `activity_current_code_graphs` テーブルの存在を確認してください」と表示
- `model.elements` が空配列 → 「コード解析を実行してください（VS Code: Anytime Trail のコード解析コマンド）」と表示

正常時は `model.elements` をインデックス化して Phase 0-3 で利用する。

5. **データ永続化定義の存在確認**

`schemaGlobs` に列挙された各 glob パターンを `{repoRoot}` 起点で展開し、合計マッチ件数を集計する。

- 1 件以上 → 続行（Phase 0-4 で内容を解析し DB 種別を判定）
- 0 件 → 章 4 を「データ永続化未検出」プレースホルダで縮退生成（警告付き）。中断はしない

6. **並行セッション確認**

`<git-common-dir>/anytime/claims/*.json` を確認し、自分以外の生存クレーム（`/proc/<pid>` 実在・`comm` が claude・非ゾンビ・`starttime` 一致）が `{outputDir}` を持つ worktree を保持していれば中断する（判定単位と台帳は project `CLAUDE.md`「並行セッション検知」）。台帳が無い環境では本ガードをスキップする。
