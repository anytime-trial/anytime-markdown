-- 040: Trail の情報源の限定に伴い、検索履歴のテーブルを削除する
-- （plan 20261221-trail-scope-reduction）。
--
-- caravan_search_events: 知識グラフ画面の検索計測とエージェント照会の記録（031 / 032）。
-- 記録・表示の両経路を削除したため、蓄積済みの行も含めて捨てる。インデックス
-- idx_caravan_search_events_occurred_at はテーブルと一緒に消える。
--
-- 040 は mcp-trail（main チェックアウトのソースから起動）経由で、拡張の新版を
-- リリースする前に既存 DB へ適用される。未リリースの旧拡張が記録を試みても
-- fail-open（INSERT 失敗は WARN に落ち、検索は止まらない）なので、共有期間の実害は無い。設計書の取り込みの
-- 後始末は旧拡張が読み書きを続けるため 041 / 042 に分け、リリース後に登録する（runner.ts）。
--
-- 031 / 032 は削除しない: 適用済み DB の _migrations とバージョン連番を保つため。
-- 新規 DB では 031 / 032 で作って 040 で消す順になる。

DROP TABLE IF EXISTS caravan_search_events;
