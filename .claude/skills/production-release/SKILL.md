---
name: production-release
description: 本番リリース手順ガイド。「リリース」「本番リリース」「拡張機能をリリース」「vsixを作成」「Marketplaceに公開」「バージョンを上げてリリース」などの指示で使用する。
---

# VS Code 拡張機能リリース

更新日: 2026-12-26

anytime-markdown / anytime-graph / anytime-sheet / anytime-history / anytime-extension-pack VS Code 拡張機能および web-app のリリース手順。

## 実行モデル

**本番リリースはメイン既定モデルで実施する。** 既定モデルはグローバル `~/.claude/CLAUDE.md`「トークン・コスト効率」が単一の正（本スキルにモデル名を直書きしない）。

- 着手前に `/model` の表示が既定と一致するか確認する。高コストモデルへ切り替わっている場合は既定へ戻してから Step 1 に入る（リリース作業はコマンド実行と検証結果の突合が中心で、モデルを上げても検出力は変わらずコストだけが増える）。
- ユーザーが明示的に別モデルを指定した場合はそれに従う。
- Step 5 の失敗調査など、判断を要する局面で一時的に effort を上げるのは可。モデル自体の切替は行わない。

## 手順

### Step 1: 事前確認

```bash
git branch --show-current   # develop ブランチであること
git status                  # 未コミット変更がないこと
git pull origin develop     # 最新化
```

未コミット変更がある場合はユーザーに確認する。develop 以外のブランチの場合は警告する。

**失敗時**: develop 以外のブランチにいる場合は `git checkout develop` で切り替え。未コミット変更がある場合はユーザーに stash / commit / discard のいずれかを確認してから続行。

### Step 2: バージョン更新

リリースの単位は **CI の publish ジョブ（タグで公開判定）** が定義する。**同一系統内の「同期セット」パッケージは常に同一バージョンを維持すること。** 各系統のバージョンは独立している。

> [!IMPORTANT]
> publish はそのジョブが参照する **拡張機能 package.json の version** で判定し、`<tag-prefix><version>` のタグが未作成なら公開する。同期セット外のパッケージ（vendored tiptap・各 core/server/viewer の独立バージョン）は bump 対象外で、webpack バンドルにそのまま同梱されるためバージョンを上げる必要はない。

| 系統 | publish ジョブ / タグ | 同期セット（手動 bump 対象） | 備考 |
| --- | --- | --- | --- |
| **markdown 系** | `publish-markdown` / `v<x>` | `package.json` (root), `packages/mcp-markdown`, `packages/markdown-editor`, `packages/markdown-rich-editor`, `packages/vscode-markdown-extension` | `markdown-core` は vendored tiptap で **0.0.0 固定**・bump 対象外。`version.ts` の `APP_VERSION` は root を動的参照 |
| **graph 系** | `publish-graph` / `graph-v<x>` | `libs/graph-core`, `packages/mcp-graph`, `packages/vscode-graph-extension` | — |
| **sheet 系** | `publish-sheet` / `sheet-v<x>` | `libs/spreadsheet-core`, `libs/spreadsheet-viewer`, `packages/vscode-sheet-extension` | — |
| **diagram 系** | `publish-diagram` / `diagram-v<x>` | `libs/diagram-core`, `packages/diagram-viewer`, `packages/mcp-diagram`, `packages/vscode-diagram-extension` | 2026-09-21 追加。VSIX は `ci` ジョブが `vsix-diagram-ci` として artifact 化する |
| **history 系** | `publish-history` / `history-v<x>` | `packages/vscode-history-extension` | — |
| **extension pack 系** | `publish-extension-pack` / `pack-v<x>` | `packages/vscode-extension-pack` | メタパッケージ |
| **web-app 系** | （Marketplace 公開なし。master push で Netlify 自動デプロイ） | `packages/web-app` | タグなし。`markdown-*` / `graph-core` の変更を取り込む |
| **cms 系** | （Marketplace 公開なし。CI test のみ） | `packages/cms-core`, `packages/mcp-cms` | — |
| **cms-remote 系** | `deploy-mcp-cms-remote.yml`（Cloudflare Workers） | `packages/mcp-cms-remote` | `.claude/skills-archive/deploy-cms-remote/SKILL.md`（退避済み・パス指定で Read） スキル参照 |

> [!NOTE]
> trail 系と database 系（Anytime Trail・Anytime Database 拡張）は anytime-trail リポジトリへ移した。本リポジトリからはリリースしない。

**バージョン管理ルール:**
- 系統間のバージョンは独立している（markdown 0.10.1 と graph 0.1.0 が共存可能）

- `npm run version:sync` **は使用禁止。** 全ワークスペースに影響し、意図しないパッケージのバージョンを書き換えるため

- バージョン更新は各 `package.json` の `version` フィールドを直接編集する

- バージョン更新後は全パッケージのバージョンを一覧表示して整合性を確認する:

  ```bash
  for dir in . packages/*/ libs/*/; do name=$(node -p "require('./$dir/package.json').name" 2>/dev/null) && ver=$(node -p "require('./$dir/package.json').version" 2>/dev/null) && printf "%-45s %s\n" "$name" "$ver"; done
  
  
  
  
  
  ```

**リリース対象の自動検出:**

前回リリース（master の HEAD）以降に変更があるパッケージを特定し、対応する系統を列挙する。

```bash
# master との差分でパッケージごとの変更ファイル数を表示
# --stat は長いパスを ... で省略し grep を取りこぼすため --name-only を使う
git diff --name-only origin/master...HEAD -- packages/ libs/ | cut -d/ -f2 | sort | uniq -c | sort -rn
```

変更が検出された系統のみをリリース対象とする。変更がない系統はスキップする。

**系統ごとのバージョンアップ確認:**

リリース対象の各系統について、変更内容を要約し、ユーザーに patch / minor / major を1系統ずつ確認する。

- **patch**: バグ修正、軽微な改善、依存更新
- **minor**: 新機能追加、後方互換性のある変更
- **major**: 破壊的変更、後方互換性のない変更

```plaintext
例:
[graph 系] 0.1.0 → 変更: useCanvasBase の型エラー修正、選択矩形カラー定数削除
  → patch (0.1.1) / minor / major ?

[web-app 系] 0.10.1 → 変更: /docs/view でのドキュメント表示
  → patch / minor (0.11.0) / major ?
```

ユーザーの回答に基づいて各系統のバージョンを更新する。

**markdown 系の更新:**
```bash
# 以下 5 つの package.json の version フィールドを同一バージョンに更新（markdown-core は 0.0.0 固定で対象外）
# - package.json (root)
# - packages/mcp-markdown/package.json
# - packages/markdown-editor/package.json
# - packages/markdown-rich-editor/package.json
# - packages/vscode-markdown-extension/package.json
```

更新後、上記 5 ファイルのバージョンが統一されていることを確認。\
`packages/markdown-editor/src/version.ts` の `APP_VERSION` はルート package.json を動的参照するため手動更新不要。

**graph 系の更新:**
```bash
# 各 package.json の version を手動で更新
# graph-core, mcp-graph, vscode-graph-extension の3つを同一バージョンに統一
```

更新後、以下のファイルでバージョンが統一されていることを確認:
- `libs/graph-core/package.json`
- `packages/mcp-graph/package.json`
- `packages/vscode-graph-extension/package.json`

**cms 系の更新:**
```bash
# 各 package.json の version を手動で更新
# cms-core, mcp-cms の2つを同一バージョンに統一
```

更新後、以下のファイルでバージョンが統一されていることを確認:
- `packages/cms-core/package.json`
- `packages/mcp-cms/package.json`

**sheet 系の更新:**
```bash
# spreadsheet-core, spreadsheet-viewer, vscode-sheet-extension の3つを同一バージョンに統一
```

**単独系統の更新（各 package.json の version を手動で更新）:**
- **diagram 系**: `libs/diagram-core` / `packages/diagram-viewer` / `packages/mcp-diagram` / `packages/vscode-diagram-extension` の 4 つを同一バージョンに統一
- **history 系**: `packages/vscode-history-extension/package.json`
- **cms-remote 系**: `packages/mcp-cms-remote/package.json`
- **web-app 系**: `packages/web-app/package.json`
- **extension pack 系**: `packages/vscode-extension-pack/package.json`

**注意**: 各系統のバージョンは独立している。`npm run version:sync` は使用禁止。すべて手動更新する。

### Step 3: CHANGELOG 更新

リリース対象に応じて CHANGELOG を更新する。**各パッケージには** `CHANGELOG.md`**（英語）と** `CHANGELOG.ja.md`**（日本語）の2ファイルが存在する。両方を同時に更新すること。** 形式は [Keep a Changelog](https://keepachangelog.com/)。

- `CHANGELOG.md`: 英語版（セクションヘッダー: Added / Changed / Fixed / Removed / Security）
- `CHANGELOG.ja.md`: 日本語版（セクションヘッダー: 追加 / 変更 / 修正 / 削除 / セキュリティ）

```markdown
## [x.y.z] - YYYY-MM-DD

### Added
- 新機能

### Changed
- 変更

### Fixed
- バグ修正
```

develop ブランチの最新コミットログを参照してエントリ内容を作成する。ユーザーに内容を確認してもらう。

**各モジュールの CHANGELOG 記載ルール:**

各パッケージの CHANGELOG にはそのパッケージ固有の変更のみを記載する。共通機能は担当パッケージに記載し、重複記載しない。

| CHANGELOG | 記載する内容 | 記載しない内容 |
| --- | --- | --- |
| `packages/markdown-editor/CHANGELOG.md` | エディタコア機能（Tiptap、コンポーネント、拡張機能、スタイル、セキュリティ）。`markdown-rich-editor` 固有変更も含む | VS Code 固有、web-app 固有、CI/CD。`markdown-core`（vendored tiptap）は CHANGELOG なし |
| `packages/vscode-markdown-extension/CHANGELOG.md` | VS Code 拡張固有（Custom Editor、treeview、webview、activationEvents、ステータスバー移行等）+ `### Editor Core (markdown-editor / markdown-rich-editor)` セクションにエディタコア更新の要約 | web-app 固有、CI/CD、git treeview、graph editor |
| `packages/web-app/CHANGELOG.md` | web-app 固有（ランディングページ、CMS、/docs、Next.js、SEO、Auth.js、PWA、Dockerfile）+ CI/CD（GitHub Actions、SonarCloud、e2e テスト） | VS Code 固有、エディタコア |
| `libs/graph-core/CHANGELOG.md` | グラフエンジンコア（ノード、エッジ、キャンバス、レイアウト、エクスポート、アクセシビリティ） | VS Code 固有 |
| `packages/vscode-graph-extension/CHANGELOG.md` | VS Code Graph 拡張固有（Custom Editor、テーマ、設定パネル）+ `### Graph Core (graph-core)` セクションに graph-core 更新の要約 | graph-core 詳細 |
| `packages/cms-core/CHANGELOG.md` | CMS コア機能（S3 操作、ドキュメント管理、レポート管理） | web-app 固有、VS Code 固有 |
| `packages/mcp-cms/CHANGELOG.md` | MCP CMS サーバー固有（MCP ツール定義、サーバー設定） | CMS コア詳細 |
| `packages/mcp-cms-remote/CHANGELOG.md` | CMS Remote サーバー固有（Cloudflare Workers、リモート MCP） | CMS コア詳細 |
| `packages/vscode-extension-pack/CHANGELOG.md` | パック構成の変更（含まれる拡張機能の追加/削除） | 個別拡張機能の詳細 |

**VS Code 拡張での core パッケージ要約の書き方:**

VS Code 拡張の CHANGELOG には、各バージョンにコアパッケージの更新要約セクションを設ける。日本語で簡潔に要約する（1エントリ1行、主要機能のみ）。詳細は各 core パッケージの CHANGELOG を参照。

- `vscode-markdown-extension` → `### Editor Core (markdown-core)` セクション
- `vscode-graph-extension` → `### Graph Core (graph-core)` セクション

```markdown
## [x.y.z] - YYYY-MM-DD

### Added
- VS Code 拡張固有の変更

### Editor Core (markdown-core)
- エディタコアの主要な変更の要約
```

```markdown
## [x.y.z] - YYYY-MM-DD

### Added
- VS Code Graph 拡張固有の変更

### Graph Core (graph-core)
- グラフコアの主要な変更の要約
```

### Step 4: セキュリティ監査

```bash
npm audit
```

critical / high の脆弱性がある場合は、該当パッケージを更新してから次のステップに進むこと（PR 作成前の必須ゲート）。更新時は型チェック・テストで互換性を確認する。

**失敗時**: 脆弱性パッケージの更新後は Step 5 のテスト・ビルド検証を再実行して互換性を確認。更新で破壊的変更が入る場合はユーザーに判断を仰ぐ。

### Step 5: テスト・ビルド検証

**ワークスペースごとに個別実行する。**`npm test --workspaces` **は使用しない。** 1コマンドで全ワークスペースを流すと、失敗箇所の特定が困難になり、途中停止で後続テストが未実行になるため。

```bash
# 5-1: 型チェック・lint・スキルゲート
npx tsc --noEmit
npm run lint  # 注: root の lint 対象は root package.json の `lint` に列挙したパスのみ。他パッケージは各自の lint を回す
npm run check-skills  # 同梱スキルの byte 一致 + 参照実在性 lint + SHORTCUT ゲート + scripts テスト。develop push の CI が回すのでローカルでも必須
bash scripts/check-test-safety.sh --all  # 保護領域書込のゲート。develop push の CI が回すのでローカルでも必須（2026-07-17 リリースで CI 初検出の実績）

# 5-2: ユニットテスト
# 対象を固定列挙しない。jest 設定を持つワークスペースを実測列挙してから、各パッケージ自身の
# test スクリプト（--passWithNoTests や NODE_OPTIONS の要否がパッケージごとに違う）で個別実行する。
# 固定リストは変更パッケージを取りこぼす（vscode-common / 各 vscode-*-extension が漏れていた実績あり）。
for d in packages/*/ libs/*/; do
  [ -f "$d/jest.config.js" ] || [ -f "$d/jest.config.ts" ] || [ -f "$d/jest.config.cjs" ] || continue
  node -p "require('./$d/package.json').scripts?.test || ''" | grep -q . || continue
  ( cd "$d" && npm test --silent ) || echo "FAIL $d"   # ← 失敗パッケージを必ず記録する
done
```

`vscode-markdown-extension` の test だけは `vscode-test` を起動し、コンテナ環境ではネットワークエラーになる（スクリプト側で握り潰す作りになっている）。ここは exit 0 でも通過根拠にしない。

```bash
# 5-3: E2E・カバレッジ・ビルド
cd packages/web-app && E2E_COVERAGE=1 npx playwright test --project=chromium
cd packages/web-app && npx next build
# 拡張機能のビルドは 5 本すべて（リリース対象外の系統も依存の影響を検出するため回す）
root=packages
for p in vscode-markdown-extension vscode-graph-extension vscode-history-extension vscode-sheet-extension vscode-diagram-extension; do
  ( cd "$root/$p" && npx webpack --mode production ) || echo "FAIL $p"
done
```

**各コマンドの結果を個別に確認し、全て通過してから次のステップに進む。** graph 系のみのリリースでも全テスト・全ビルドを実行する（依存関係の影響を検出するため）。

**共有パッケージの波及先を確認する。** `vscode-common` のような共有パッケージを変更した場合、それを import する拡張は自身の `src` に差分が無くてもバンドル内容が変わる。バージョンを上げない系統はタグ既存で publish がスキップされ、修正がユーザーに届かない。`grep -rn "from '@anytime-markdown/vscode-common'" packages/*/src libs/*/src` で import シンボルまで見て、変更した API を実際に使う系統を bump 対象に含めること。

- **lint エラー**がある場合は修正してから次のステップに進むこと（CI の `npm run lint` と同じチェック）。root の lint 対象は root `package.json` の `lint` に列挙したパスのみで、他パッケージは各自の lint を回す。
- **e2e テスト**が失敗した場合は修正してから次のステップに進むこと（PR 作成前の必須ゲート）。
- **VR（ビジュアル回帰）が失敗したら、まず `--update-snapshots` を打たない。** 祖先要素の小数高さ（例: ボタン行 39.39px）による sub-pixel ずれだと、見た目は変わっていないのに複数スナップショットが落ちる。`origin/master` を worktree に出して同じ VR を走らせ（node_modules は main へ symlink）、master で pass するならローカル環境差ではなくコード起因。差分画像を読み、要素の `getBoundingClientRect()` の `top` が整数かを確認してから、ベースライン更新か実装修正かを決める。
- **E2E カバレッジ**: `e2e:coverage` は Chromium のみで実行し、`coverage/coverage-final.json`（Istanbul 形式）を出力する。出力されたカバレッジファイルのファイル数をコンソールで確認する（`E2E coverage: N files →` のログ）。
- `next build` が失敗した場合は修正してから次のステップに進むこと（Netlify デプロイと同じビルドコマンド）。
- e2e テストは Playwright + Chromium で実行される（dev サーバーが自動起動する）。
- vscode-markdown-extension の `vscode-test` はコンテナ環境でネットワークエラーになる場合があるため無視してよい。

**失敗時**:
- `tsc --noEmit` 失敗 → 型エラーを修正してから再実行。
- `npm run lint` 失敗 → lint エラーを修正してから再実行。CI と同じ ESLint ルールが適用される。**lint 修正後は必ず** `npx tsc --noEmit` **と全ユニットテストを再実行すること。** lint の autofix や手動修正で型エラーやテスト失敗が発生する場合がある。
- ユニットテスト失敗 → 失敗テストのエラーメッセージを確認し、原因を特定して修正。「既存の問題」としてスキップしない。**どのワークスペースが失敗したかを明確に記録する。**
- `e2e:coverage` 失敗 → スクリーンショットやトレースを確認し、UI変更による期待値のずれか実際のバグかを切り分ける。カバレッジが出力されない場合は `.v8-coverage/` の生成状況と dev サーバーのソースマップ提供を確認する。
- `next build` 失敗 → Netlify デプロイで同じエラーが発生する。依存パッケージのバージョン不整合が主な原因。`npm ls <package>` で重複バージョンを確認し、`overrides` で統一する。
- `webpack` 失敗 → ビルドログの最初のエラーから対処。依存関係の問題なら `npm ci` を再実行。

### Step 5.5: テスト仕様書の内容確認

対象は、Step 3 でリリース対象の CHANGELOG の「追加」（Added）に書いた項目とする。1 項目を 1 つの新機能として数える。自動テストで確かめる振る舞いを持たない項目（スキルの文書だけの追加など）は除き、除いた項目を報告する。対象が 0 件なら「新機能なし」と報告して Step 6 へ進む。

1. 新機能ごとに、テスト仕様書を `anytime-doc-authoring` §7 の手順で作る。同じ対象の仕様書があれば更新する。§7 が「ユーザーの指示がある時だけ」となっている版でも、本 Step を指示とみなして作る。
2. 仕様書のパスと要確認点を人へ示し、自動テストの内容が仕様の意図に合っているかを AskUserQuestion で聞く。結果が全件 PASS でも省かない。実機の動作確認は依頼しない（Step 7 のとおり、開発フェーズで済んでいるため）。
3. 合格なら、`git -C <docsRoot>` で仕様書だけをファイル名を指定してコミットし、その SHA を控える。
4. リリースのタスク（`<docsRoot>/records/tasks/TASK-<YYYYMMDD>-production-release/log.md`）に、次の判断ログを追記してコミットする。見出しとセッション ID の書式は、セッション開始時の案内に従う。

   ```markdown
   - 決定: <機能> のテスト内容は合格（人）。理由: <人が確かめた内容>。テスト仕様書: <パス>@<手順 3 の SHA>、テストの基準: <sourceCommit>
   ```

5. 不合格なら Step 6 へ進まない。`git worktree add` で分けた作業ブランチでテストか実装を直し、`develop` へマージして Step 5 からやり直す。worktree で分けるのは、未コミットのバージョンと CHANGELOG の変更を混ぜないためである。確認の対象にしたテストが変わったら、内容の確認もやり直す。

### Step 6: VSIX パッケージ作成

リリース対象に応じて VSIX を生成する:

> [!IMPORTANT]
> **CLI は `@vscode/vsce` を exact 固定で呼ぶ。別名の `vsce` を使わない。** `vsce` は 2.15.0 で凍結された非推奨パッケージで、2026-09-13 のリリースで publish 6 件が全て `Request timeout: /_apis/gallery` で落ちた（同時刻に Marketplace の extensionquery API は 0.3 秒で 200 を返しており、Marketplace 障害ではない）。版の単一の正は `ci.yml` / `daily-build.yml` の `env.VSCE_SPEC` で、`run:` 側は `npx "${{ env.VSCE_SPEC }}"` を参照する（`$VSCE_SPEC` は Windows runner の PowerShell で未設定変数になり落ちる）。同じ spec を `scripts/vscode-extension/build-*.sh`（全本）が `${VSCE_SPEC:-...}` の既定値として持つ。**版を上げるときは、この 3 系統と本スキルのコマンド例を同時に動かす。** 不一致は `scripts/publish-workflow.test.mjs` が検出する。

**markdown 系:**
```bash
cd packages/vscode-markdown-extension
npx @vscode/vsce@4.1.1 package --no-dependencies
```
`anytime-markdown-<version>.vsix` が生成されることを確認する。

**graph 系:**
```bash
cd packages/vscode-graph-extension
npx @vscode/vsce@4.1.1 package --no-dependencies
```
`anytime-graph-<version>.vsix` が生成されることを確認する。

**sheet 系:**
```bash
cd packages/vscode-sheet-extension
npx @vscode/vsce@4.1.1 package --no-dependencies
```
`anytime-sheet-<version>.vsix` が生成されることを確認する。

**diagram 系:**
```bash
cd packages/vscode-diagram-extension
npx @vscode/vsce@4.1.1 package --no-dependencies
```
`anytime-diagram-<version>.vsix` が生成されることを確認する。

**history 系:**
```bash
cd packages/vscode-history-extension
npx @vscode/vsce@4.1.1 package --no-dependencies
```
`anytime-history-<version>.vsix` が生成されることを確認する。

**extension pack 系:**
```bash
cd packages/vscode-extension-pack
npx @vscode/vsce@4.1.1 package
```
`anytime-extension-pack-<version>.vsix` が生成されることを確認する。

### Step 7: ローカルインストール

リリース対象の VSIX を自動インストールする。**ユーザーへの動作確認依頼は不要**（依頼せずそのまま Step 8 へ進む）。機能の実機受入は開発フェーズ（develop マージ前）で完了済みであり、リリース時の品質は Step 5 の自動検証と master PR の CI が担保する（2026-07-17 ユーザー指示）。

```bash
# リリース対象の拡張機能を自動インストール（対象系統のみ実行）

# markdown 系
code --install-extension packages/vscode-markdown-extension/anytime-markdown-<version>.vsix

# graph 系
code --install-extension packages/vscode-graph-extension/anytime-graph-<version>.vsix

# extension pack 系
code --install-extension packages/vscode-extension-pack/anytime-extension-pack-<version>.vsix
```

### Step 8: コミット・push

本番リリース依頼を受けている状態のため、通常の push 操作時にユーザー確認は挟まない。リリース依頼自体が push の承認にあたる。

```bash
cd "$(git rev-parse --show-toplevel)"         # diff --name-only はルート相対なのでルートで add する
git status --porcelain                        # バージョン・CHANGELOG・lock・manifest 以外の変更が無いか確認する
git diff --name-only -z | xargs -0 git add --  # 追跡済みの変更ファイルを名前で add する（未追跡は拾わない）
git diff --cached --stat                      # ステージ内容がリリース対象のファイルだけかを確認する
git commit -m "release: v<version>"
git push origin develop
```

`git add -A` を使わないのは、未追跡ファイル（ビルド成果物・他セッションの新規ファイル）をリリースコミットに混ぜないため（global `CLAUDE.md`「広域 add 禁止」。`destructive-guard.sh` も止める）。この add は追跡済みの変更をすべて拾うので、他セッションが追跡済みファイルを編集中だとそれも混ざる。`git status --porcelain` と `git diff --cached --stat` に、リリースで変えたファイル（各 `package.json`・CHANGELOG・`package-lock.json`・manifest）以外が出たらコミットせず、`git restore --staged <path>` で外すか作業を止めて確認する。

**失敗時**: push が rejected された場合は `git pull --rebase origin develop` で最新を取り込んでから再 push。コンフリクトが発生した場合はユーザーに確認。

### Step 8.5: CI 検証ゲート

push 後に GitHub Actions（CI / Publish VS Code Extension ワークフローの `ci` ジョブ）の完了を待つ。

develop push の CI は高速フィードバック用で、以下のみ実行される:
- 型チェック・lint

ユニットテスト・e2e・ビルド・VSIX 作成・audit は master PR で実行されるため、develop push では省略される。Step 5 でローカル実行済みのため、CI での再実行は不要。

- CI が全通過 → Step 9 へ進む
- CI が失敗 → 原因を修正し、**Step 5 に戻って全検証を再実行**する

**注意**: 修正の規模に関わらず、コード変更後は必ず Step 5 からやり直すこと。「軽微な修正だから lint だけ」という例外は認めない。

### ループバックルール

**Step 5 通過後、Step 9（PR マージ）までの間にコード修正が発生した場合は、修正規模に関わらず必ず Step 5 に戻って全検証を再実行する。** rebase や force push が発生した場合も同様。

### Step 9: PR 作成・マージ

develop → master の PR を作成してマージする。

```bash
gh pr create --base master --head develop --title "release: v<version>" --body "v<version> リリース"
```

**失敗時**: マージコンフリクトが発生した場合は、develop 上で `git merge master` してコンフリクトを解決 → 再 push → PR を再作成。

master PR の CI は品質ゲートとして全項目を実行する:
- 依存チェック・audit・型チェック・lint
- 全ユニットテスト
- web-app ビルド + バンドルレポート
- 拡張機能ビルド・VSIX 作成
- e2e テスト（3ブラウザ）

master PR の CI が全通過したらマージする。

master へのマージ後、GitHub Actions が自動で以下を実行する（markdown 系・graph 系・sheet 系・diagram 系・history 系・extension pack 系それぞれ独立した publish ジョブ）:
- `ci.yml` の CI ジョブで拡張機能ビルド・VSIX を作成（テスト等は master push ではスキップ）
- Marketplace に公開（バージョンが変わっていない系統はタグが既存のためスキップ）
- git タグを自動作成・push（markdown 系: `v<version>`、graph 系: `graph-v<version>`、sheet 系: `sheet-v<version>`、diagram 系: `diagram-v<version>`、history 系: `history-v<version>`、extension pack 系: `pack-v<version>`）
- GitHub Release を自動作成（VSIX 添付 + リリースノート自動生成）

### Step 10: 公開確認

GitHub Actions の実行結果を確認する:
- `gh run list --repo anytime-trial/anytime-markdown --branch master --limit 1` で成功を確認
- 失敗した場合はログを確認して対処

**失敗時**: `gh run view --log-failed` でエラーログを確認する。公開のステップが失敗していたら、先に `npx @vscode/vsce@4.1.1 show anytime-trial.<拡張名> --json` で Marketplace の版を確かめる。

| 状況 | 対処 |
| --- | --- |
| 認証で失敗した | 末尾の「Trusted Publishing のポリシー」の 4 項目と突き合わせ、人が直してから、失敗したジョブを再実行する |
| 途中で失敗し、まだ公開されていない | 失敗したジョブを再実行する |
| 既に公開されていて、タグが無い | 再実行しない（同じ版の再公開は拒まれる）。下の「タグと GitHub Release を手で作る」へ進む |
| `ci.yml` の公開の手順を直した | 直した `develop` を `master` へマージし直す。古い実行の再実行は、その実行が始まったときの定義で動く |

（メモ）

- VSIX は 30 日残る。過ぎていたら、全ジョブを再実行する
- `gh run rerun --failed` はこのリポジトリの PAT では `Resource not accessible by personal access token` で拒否され、`ci.yml` に `workflow_dispatch` も無い。再実行は、人が GitHub の画面で行う

**手動公開（CI を直せないときに、人が行う）:**

手元の CLI からは公開しない。Trusted Publishing は GitHub Actions の中でしか使えないためである。

1. [Publisher 管理ページ](https://marketplace.visualstudio.com/manage) で、publisher `anytime-trial` の該当する拡張に `.vsix` ファイルをアップロードする
2. 下の「タグと GitHub Release を手で作る」を行う

**タグと GitHub Release を手で作る:**

公開ジョブはタグの有無だけで公開を決めるので、タグが無いと、次の `master` への push で同じ版を再公開しようとして失敗する。公開したコミットを確かめ、人の承認を得てから行う。タグ名は Step 2 の表に従う。

```bash
git tag <タグ> <公開したコミット>
git push origin refs/tags/<タグ>
gh release create <タグ> <vsix> --generate-notes --verify-tag
```

### master ビルド失敗時のロールバック手順

master の CI または publish が失敗し、Marketplace に公開されていない場合:

1. 失敗原因を特定（`gh run view --log-failed`）

2. develop で修正 → Step 5 からやり直し

3. 修正後、再度 develop → master PR を作成・マージ

4. 同一バージョンのタグが既存の場合は自動スキップされるため、タグを削除してから再マージ:

   ```bash
   # markdown 系
   git push origin --delete v<version>
   git tag -d v<version>
   # graph 系
   git push origin --delete graph-v<version>
   git tag -d graph-v<version>
   ```

Marketplace に公開済みで問題が発覚した場合:
1. develop で修正 → パッチバージョンを上げて再リリース（revert より前進を優先）
2. 緊急時は Marketplace の管理画面から該当バージョンを非公開にできる

## 完了確認

```plaintext
[ ] develop ブランチが最新
[ ] バージョンが各系統内で統一（リリース対象の系統）
[ ] CHANGELOG 更新済み（リリース対象の系統）
[ ] npm audit で critical/high 脆弱性なし
[ ] tsc --noEmit 通過
[ ] npm run lint 通過
[ ] npm run check-skills 通過
[ ] jest 設定を持つ全ワークスペースを実測列挙し、ユニットテスト全通過（固定リストで済ませない）
[ ] 変更した共有パッケージ（vscode-common 等）の波及先を grep で確認し、bump 対象に漏れがない
[ ] e2e テスト通過（packages/web-app）
[ ] E2E カバレッジ出力確認（coverage/coverage-final.json）
[ ] next build 通過（packages/web-app）
[ ] webpack ビルド通過（拡張機能 5 本）
[ ] 新機能のテスト仕様書を人が確認し、仕様書と log.md の記録を docsRoot にコミットした（新機能が無ければ対象外）
[ ] VSIX 生成済み（リリース対象の拡張機能・extension pack）
[ ] ローカルインストール完了（動作確認依頼は不要）
[ ] コミット・push 済み
[ ] CI 検証ゲート通過（GitHub Actions の ci ジョブが全通過）
[ ] develop → master PR マージ済み
[ ] GitHub Actions 成功（タグ自動作成・公開完了）
```

## GitHub Actions 自動公開

ワークフロー: `.github/workflows/ci.yml`

- **トリガー**: master ブランチへの push（PR マージ時）
- **処理**:
  - `ci.yml`: CI ジョブ（テスト + ビルド + 拡張機能の VSIX 作成）→ publish-markdown / publish-graph / publish-history / publish-sheet / publish-diagram / publish-extension-pack ジョブ（並行実行、各 CI の VSIX を取得 → vsce publish → タグ作成 → GitHub Release 作成）
- **スキップ条件**: 同一バージョンのタグが既に存在する場合はスキップ（markdown 系: `v<version>`、graph 系: `graph-v<version>`、history 系: `history-v<version>`、sheet 系: `sheet-v<version>`、diagram 系: `diagram-v<version>`、extension pack 系: `pack-v<version>`）
- **認証**: Trusted Publishing（GitHub Actions の OIDC。`vsce publish --oidc`）。PAT とシークレットは使わない

### Trusted Publishing のポリシー（人が行う）

[Publisher 管理ページ](https://marketplace.visualstudio.com/manage) で publisher `anytime-trial` を開き、「Trusted Publishing」に次のポリシーがあることを確かめる。

| 項目 | 値 |
| --- | --- |
| Repository owner | `anytime-trial` |
| Repository | `anytime-markdown` |
| Workflow | `ci.yml` |
| Environment | 空 |

- 値は完全一致で照合される。`ci.yml` の名前を変えるか、公開ジョブに environment を付けたら、ポリシーも作り直す。
- `@vscode/vsce` は 4.0.0 以上、Node.js は 22 以上が要る。

## 備考

- `packages/vscode-markdown-extension/.vscodeignore` でパッケージに含めないファイルを制御
- VSIX のみ作成してローカル配布する場合は Step 7 のタグ push をスキップ可
- hotfix の場合は main ブランチから作業し、main と develop の両方にマージする
