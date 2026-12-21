/**
 * 廃止した機能が activity.db に残したテーブルの一覧。
 *
 * activity.db にはマイグレーション台帳が無いため、trail-db の TrailDatabase が初期化のたびに
 * 本一覧を `DROP TABLE IF EXISTS` する（存在しなければ no-op で冪等）。インデックスはテーブルと
 * 一緒に消える。接頭辞移行（tablePrefixMigration）の改名表からは外してあるため、旧名
 * （接頭辞なし）が残る DB もあり得る — 新名・旧名の両方を載せる。
 *
 * 機能を廃止するときは、DDL・改名表からテーブルを外し、ここへ追記する。
 */
export const RETIRED_ACTIVITY_TABLES: readonly string[] = [
  // C4 の手入力（2026-12-21 廃止）。子（relationships / groups）を親（elements）より先に並べる。
  'activity_c4_manual_relationships',
  'activity_c4_manual_groups',
  'activity_c4_manual_elements',
  'c4_manual_relationships',
  'c4_manual_groups',
  'c4_manual_elements',
  // 検証台帳（2026-12-21 廃止）。
  'activity_verification_runs',
  'verification_runs',
];
