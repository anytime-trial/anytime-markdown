import {
  CARAVAN_FLIGHT_RECORD_RENAMES,
  CREATE_DOCTRINE_JUDGMENT_INDEXES,
  CREATE_DOCTRINE_JUDGMENTS,
  CREATE_DOCTRINE_POINT_RESOLUTIONS,
  CREATE_INSTRUCTION_INDEXES,
  CREATE_INSTRUCTION_SESSIONS,
  CREATE_INSTRUCTIONS,
} from '@anytime-markdown/trail-activity';

import type { CaravanDbConnection } from '../../db/connection/types';
import type { CaravanLogger } from '../../logger';
import { existingTables } from './clearJudgmentLogDerivedRows';

/**
 * 取り込みが行ごと導出するテーブル。書き手はこの取り込みだけなので、無ければここで作る
 * （DDL の正本は trail-activity の tables.ts。source_path 列も CREATE に含まれる）。
 * `parent` は作る前に在るべき親テーブル。親が無いまま子を作ると、foreign_keys=ON の接続では
 * 子への DELETE が「no such table」で失敗する。
 */
interface TargetTable {
  readonly name: string;
  readonly ddl: readonly string[];
  readonly parent?: string;
}

const TARGET_TABLES: readonly TargetTable[] = [
  { name: 'caravan_instructions', ddl: [CREATE_INSTRUCTIONS, ...indexesOn('caravan_instructions', CREATE_INSTRUCTION_INDEXES)] },
  {
    name: 'caravan_instruction_sessions',
    ddl: [CREATE_INSTRUCTION_SESSIONS, ...indexesOn('caravan_instruction_sessions', CREATE_INSTRUCTION_INDEXES)],
    parent: 'caravan_instructions',
  },
  { name: 'caravan_doctrine_judgments', ddl: [CREATE_DOCTRINE_JUDGMENTS, ...CREATE_DOCTRINE_JUDGMENT_INDEXES] },
  {
    name: 'caravan_doctrine_point_resolutions',
    ddl: [CREATE_DOCTRINE_POINT_RESOLUTIONS],
    parent: 'caravan_doctrine_judgments',
  },
];

function indexesOn(table: string, indexes: readonly string[]): string[] {
  return indexes.filter((sql) => sql.includes(` ON ${table}(`));
}

/**
 * 導出先のテーブルが無ければ作る（冪等）。
 *
 * 旧名のテーブル（FlightRecordDatabase が `caravan_` へ改名する instructions / doctrine_judgments 等）が
 * 在る DB では、そのテーブルを作らない。改名は「新名が無いとき」だけ行われるため、新名の空テーブルを
 * 先に作ると旧名側のデータと分裂する。その場合は従来どおり書き込みを待ち、改名後の回に入れる。
 *
 * 副作用: caravan-book.db のスキーマ変更（CREATE TABLE / CREATE INDEX）。
 */
export function ensureJudgmentLogTargetTables(db: CaravanDbConnection, logger: CaravanLogger): void {
  const tables = new Set(existingTables(db));
  for (const target of TARGET_TABLES) {
    if (tables.has(target.name)) continue;
    const legacy = CARAVAN_FLIGHT_RECORD_RENAMES.find((r) => r.to === target.name)?.from;
    if (legacy !== undefined && tables.has(legacy)) {
      logger.info(`[judgment-log] ${target.name} not created: legacy table ${legacy} awaits rename`);
      continue;
    }
    if (target.parent !== undefined && !tables.has(target.parent)) continue;
    for (const sql of target.ddl) db.execMany(sql);
    tables.add(target.name);
    logger.info(`[judgment-log] created ${target.name}`);
  }
}
