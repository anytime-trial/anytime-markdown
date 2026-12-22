# 検証ステージ（スキル開発者用）

更新日: 2026-12-22

`anytime-reverse-spec` の手順書。`{skillDir}`・`{workDir}`、モデルと effort、待ち合わせ、成果の受け渡しは `SKILL.md`「委譲の決まり」に従う。

スキル本体の動作確認は以下の順で実行する。各ステージで失敗があれば SKILL.md またはテンプレを修正して再実行する。

| ステージ | コマンド | 成功条件 |
| --- | --- | --- |
| 1 | `/anytime-reverse-spec chapter=1 dry-run` | 章 1 が `templates/01-system-overview.ja.md` の §1〜§6 順に出力、ファイル変更なし |
| 2 | `/anytime-reverse-spec chapter=4 dry-run` | テンプレ §3 テーブル別詳細にカラム表（カラム / 型 / NULL / DEFAULT / 制約 / 説明）が全テーブル分含まれる |
| 3 | `/anytime-reverse-spec chapter=5 dry-run` | テンプレ §1〜§8 の構造で出力、検出 ifKind のみ章として残る |
| 3.5 | `/anytime-reverse-spec chapter=6 dry-run` | 画面一覧と遷移図 mermaid が出力。検出 0 件ならテンプレ §1 縮退プレースホルダのみ |
| 3.6 | `/anytime-reverse-spec chapter=9 dry-run` | テンプレ §1〜§5 構造で出力。業務トランザクション表が章 5 へのアンカーリンク付きで生成される |
| 3.7 | `/anytime-reverse-spec chapter=10 dry-run` | テンプレ §1〜§6 構造で出力。ビルドシステム検出値・fanIn 上位ファイル・外部依存一覧が空欄でなく埋まる |
| 3.8 | `/anytime-reverse-spec chapter=11 dry-run` | テンプレ §1〜§7 構造で出力。TODO/FIXME 集計値が grep で再現できる |
| 4 | `/anytime-reverse-spec chapter=3 community=<one-id> dry-run` | コミュニティ 1 件で §1 目的とスコープ・§2 ユースケース・§7 設計判断・§8 制約までフル展開、フォーマット OK |
| 5 | `/anytime-reverse-spec chapter=all mode=wash-away`（初回） | 全ファイル生成（章 0〜11 の 12 ファイル + `_meta.json`）、5-3 の Markdown 検証が全 OK、`_community-map.json` 整合 |
| 6 | 同条件で 2 回目 `mode=additive` | 章 3 ファイルは無変更、章 0/1/2/4/5/6/7/8/9/10/11 と `_meta.json` のみ再生成 |
| 7 | 章 3 ファイルを 1 つ手動編集 → `mode=additive` 再実行 | 手動編集が保護されている |
| 8 | 章 3 ファイルから `communityId` を削除 → `mode=additive` 再実行 | 警告検出、スキル中断 |
| 9 | 任意の章生成後、`<!-- ガイダンス: -->` コメントが出力ファイルに残っていないか `grep -r '<!-- ガイダンス' {outputDir}` で確認 | 該当 0 件 |
