-- 040: Trail の情報源の限定に伴い、廃止した機能のテーブルを削除する
-- （plan 20261221-trail-scope-reduction）。
--
-- caravan_search_events: 知識グラフ画面の検索計測とエージェント照会の記録（031 / 032）。
-- 記録・表示の両経路を削除したため、蓄積済みの行も含めて捨てる。インデックス
-- idx_caravan_search_events_occurred_at はテーブルと一緒に消える。
--
-- 031 / 032 は削除しない: 適用済み DB の _migrations とバージョン連番を保つため。
-- 新規 DB では 031 / 032 で作って 040 で消す順になる。

DROP TABLE IF EXISTS caravan_search_events;
