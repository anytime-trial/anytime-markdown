// status/AgentStatusStore.ts — node:sqlite で agent_sessions を読み書きする唯一の場所
//
// 本ファイルだけが node:sqlite を import する（SQLite アクセスの単一所有者）。ワーカープロセスが
// このストアを 1 インスタンス保持し、HTTP POST/GET を直列に処理する。reader/writer 競合は構造的に発生しない。
//
// 拡張ホスト node (v22) では node:sqlite が experimental だが、ワーカーを
// `--disable-warning=ExperimentalWarning` で起動して警告を抑止する（コード側では握らない）。

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, copyFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  CREATE_AGENT_SESSIONS,
  CREATE_GIT_ACTIVITY,
  CREATE_GIT_ACTIVITY_INDEXES,
  agentSessionsDDL,
} from './agentStatusSchema';
import type {
  AgentSessionRow,
  CommitUpsertInput,
  EditUpsertInput,
  GitActivityInput,
  GitActivityRow,
  GitAttribution,
  GitOpType,
  SummaryUpsertInput,
} from './types';

interface RawRow {
  session_id: string;
  editing: number;
  file: string;
  branch: string;
  workspace_path: string;
  session_edits: string;
  planned_edits: string;
  last_head: string | null;
  committed_count: number;
  last_commit_hash: string | null;
  last_commit_at: string | null;
  pid: number | null;
  terminal_pid: number | null;
  summary: string;
  summary_at: string | null;
  handoff_at: string | null;
  updated_at: string;
}

interface RawGitActivityRow {
  id: number;
  workspace_path: string;
  op_type: string;
  destructive: number;
  ref_name: string;
  before_sha: string | null;
  after_sha: string | null;
  attribution: string;
  agent_kind: string | null;
  session_id: string | null;
  occurred_at: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** JSON 文字列を安全にパースし、配列でなければ空配列を返す */
function parseJsonArray<T>(raw: string): T[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch (err) {
    // 破損 JSON は空配列にフォールバック（CHECK json_valid で防がれるが読み取り側でも保険）
    console.error(`[agent-status] failed to parse JSON array: ${String(err)}`);
    return [];
  }
}

function toRow(r: RawRow): AgentSessionRow {
  return {
    sessionId: r.session_id,
    editing: r.editing === 1,
    file: r.file,
    branch: r.branch,
    workspacePath: r.workspace_path,
    sessionEdits: parseJsonArray(r.session_edits),
    plannedEdits: parseJsonArray(r.planned_edits),
    lastHead: r.last_head,
    committedCount: r.committed_count,
    lastCommit:
      r.last_commit_hash && r.last_commit_at
        ? { hash: r.last_commit_hash, timestamp: r.last_commit_at }
        : null,
    pid: r.pid,
    terminalPid: r.terminal_pid,
    summary: r.summary,
    summaryAt: r.summary_at,
    handoffAt: r.handoff_at,
    updatedAt: r.updated_at,
  };
}

function toGitActivityRow(r: RawGitActivityRow): GitActivityRow {
  return {
    id: Number(r.id),
    workspacePath: r.workspace_path,
    opType: r.op_type as GitOpType,
    destructive: r.destructive === 1,
    refName: r.ref_name,
    beforeSha: r.before_sha,
    afterSha: r.after_sha,
    attribution: r.attribution as GitAttribution,
    agentKind: r.agent_kind,
    sessionId: r.session_id,
    occurredAt: r.occurred_at,
  };
}

export class AgentStatusStore {
  private readonly db: DatabaseSync;
  private readonly dbPath: string;

  /**
   * @param dbPath DB ファイルのパス。`':memory:'` も可。親ディレクトリは自動作成する。
   */
  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.init();
  }

  private init(): void {
    // WAL への切り替えもロックを取るため、待ち時間を先に設定する
    // （複数ウィンドウのワーカーが同時に開くと、待たずに database is locked で落ちる）。
    this.db.exec('PRAGMA busy_timeout = 3000');
    // WAL: 単一 writer だが外部プロセスが同一ファイルを開く場合の保険。
    this.db.exec('PRAGMA journal_mode = WAL');
    // 新規 DB はこの CREATE で最新スキーマになる。既存の旧スキーマ DB は no-op のため、
    // handoff_at 列の有無で旧スキーマを検出し 12-step 移行を走らせる。
    this.db.exec(CREATE_AGENT_SESSIONS);
    this.db.exec(CREATE_GIT_ACTIVITY);
    for (const sql of CREATE_GIT_ACTIVITY_INDEXES) {
      this.db.exec(sql);
    }
    if (!this.hasColumn('agent_sessions', 'handoff_at')) {
      this.migrateToHandoffSchema();
    }
    // handoff スキーマ済みだが pid 列を持たない DB への軽量移行。nullable 列の追加のみ
    // なので 12-step 再作成は不要（既存行は NULL のまま CHECK を満たす）。
    // 列ごとに独立判定する: 1 本目の ALTER 後に中断すると片方だけ残り、
    // まとめ判定では二度と復旧できない（terminal_pid 欠落のまま upsert が失敗し続ける）。
    if (!this.hasColumn('agent_sessions', 'pid')) {
      this.db.exec('ALTER TABLE agent_sessions ADD COLUMN pid INTEGER CHECK (pid IS NULL OR pid > 0)');
    }
    if (!this.hasColumn('agent_sessions', 'terminal_pid')) {
      this.db.exec(
        'ALTER TABLE agent_sessions ADD COLUMN terminal_pid INTEGER CHECK (terminal_pid IS NULL OR terminal_pid > 0)',
      );
    }
  }

  private hasColumn(table: string, column: string): boolean {
    const rows = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return rows.some((r) => r.name === column);
  }

  /**
   * summary を json_valid CHECK 付きにし handoff_at 列を加える 12-step 再作成移行。
   * 旧スキーマ（summary CHECK 無し・DEFAULT ''）からの一度きりの移行。空/不正な summary は
   * '{}' へサニタイズする（json_valid CHECK 違反を防ぐ）。移行前に `.bak` バックアップを取る。
   */
  private migrateToHandoffSchema(): void {
    if (this.dbPath !== ':memory:') {
      // WAL に滞留したコミット済みデータを .db 本体へ書き込んでからバックアップする
      // （.db だけのコピーでは WAL 分が欠落し不整合バックアップになる）。
      this.db.exec('PRAGMA wal_checkpoint(FULL)');
      copyFileSync(this.dbPath, `${this.dbPath}.bak`);
    }
    this.db.exec('PRAGMA foreign_keys = OFF');
    this.db.exec('BEGIN');
    try {
      this.db.exec(agentSessionsDDL('agent_sessions_new'));
      this.db.exec(`INSERT INTO agent_sessions_new
        (session_id, editing, file, branch, workspace_path, session_edits, planned_edits,
         last_head, committed_count, last_commit_hash, last_commit_at,
         summary, summary_at, handoff_at, updated_at)
        SELECT session_id, editing, file, branch, workspace_path, session_edits, planned_edits,
         last_head, committed_count, last_commit_hash, last_commit_at,
         CASE WHEN json_valid(summary) THEN summary ELSE '{}' END,
         summary_at, NULL, updated_at
        FROM agent_sessions`);
      this.db.exec('DROP TABLE agent_sessions');
      this.db.exec('ALTER TABLE agent_sessions_new RENAME TO agent_sessions');
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    } finally {
      // 失敗・成功いずれでも foreign_keys を必ず復帰する（ROLLBACK throw で取りこぼさない）。
      this.db.exec('PRAGMA foreign_keys = ON');
    }
  }

  /**
   * 編集状況を部分更新する。commit 系・summary 系の列は触らない。
   *
   * `undefined` のフィールドは既存値を保持する read-modify-write。ワーカーは単一プロセスで
   * POST を直列処理するため、read→write 間に他 writer は割り込まない。
   */
  upsertEditing(input: EditUpsertInput): void {
    const updatedAt = input.updatedAt ?? nowIso();
    const prev = this.queryOne(input.sessionId);

    const editing = input.editing ?? prev?.editing ?? false;
    const file = input.file ?? prev?.file ?? '';
    const branch = input.branch ?? prev?.branch ?? '';
    const workspacePath = input.workspacePath ?? prev?.workspacePath ?? '';
    const pid = input.pid ?? prev?.pid ?? null;
    const terminalPid = input.terminalPid ?? prev?.terminalPid ?? null;

    let sessionEdits: AgentSessionRow['sessionEdits'] = input.clearEdits
      ? []
      : (prev?.sessionEdits ?? []);
    if (!input.clearEdits && input.appendEdit) {
      const next = [...sessionEdits];
      const idx = next.findIndex((e) => e.file === input.appendEdit!.file);
      if (idx >= 0) next[idx] = input.appendEdit;
      else next.push(input.appendEdit);
      sessionEdits = next;
    }

    const plannedEdits = input.clearEdits
      ? []
      : (input.plannedEdits ?? prev?.plannedEdits ?? []);

    const stmt = this.db.prepare(`
      INSERT INTO agent_sessions
        (session_id, editing, file, branch, workspace_path, pid, terminal_pid,
         session_edits, planned_edits, updated_at)
      VALUES
        ($sid, $editing, $file, $branch, $ws, $pid, $terminalPid, $sedits, $pedits, $updatedAt)
      ON CONFLICT(session_id) DO UPDATE SET
        editing = excluded.editing,
        file = excluded.file,
        branch = excluded.branch,
        workspace_path = excluded.workspace_path,
        pid = excluded.pid,
        terminal_pid = excluded.terminal_pid,
        session_edits = excluded.session_edits,
        planned_edits = excluded.planned_edits,
        updated_at = excluded.updated_at
    `);
    stmt.run({
      $sid: input.sessionId,
      $editing: editing ? 1 : 0,
      $file: file,
      $branch: branch,
      $ws: workspacePath,
      $pid: pid,
      $terminalPid: terminalPid,
      $sedits: JSON.stringify(sessionEdits),
      $pedits: JSON.stringify(plannedEdits),
      $updatedAt: updatedAt,
    });
  }

  /** セッション行を削除する（deleteSessionFile 相当）。存在しなくてもエラーにしない。 */
  deleteSession(sessionId: string): void {
    this.db.prepare('DELETE FROM agent_sessions WHERE session_id = ?').run(sessionId);
  }

  /**
   * 最終アクティビティ（updated_at）が cutoffIso より古いセッション行を削除する（破壊的）。
   * 未使用セッションの定期 prune に使う。境界（updated_at == cutoffIso）は残す（厳密 < のみ削除）。
   * @param cutoffIso 削除しきい値（UTC ISO 8601）。これより古い行を削除する。
   * @returns 削除した行数
   */
  pruneSessionsOlderThan(cutoffIso: string): number {
    const result = this.db
      .prepare('DELETE FROM agent_sessions WHERE updated_at < ?')
      .run(cutoffIso);
    return Number(result.changes);
  }

  /**
   * handoff payload（圧縮ステート JSON）と handoff_at のみ UPSERT する。
   * 編集系・コミット系の列は触らない。`summary` は json_valid である必要がある（CHECK で担保）。
   * 行が無い場合は最小行として作成する。
   */
  upsertSummary(input: SummaryUpsertInput): void {
    const updatedAt = input.updatedAt ?? nowIso();
    const handoffAt = input.handoffAt ?? nowIso();
    const stmt = this.db.prepare(`
      INSERT INTO agent_sessions
        (session_id, summary, handoff_at, updated_at)
      VALUES
        ($sid, $summary, $handoffAt, $updatedAt)
      ON CONFLICT(session_id) DO UPDATE SET
        summary = excluded.summary,
        handoff_at = excluded.handoff_at,
        updated_at = excluded.updated_at
    `);
    stmt.run({
      $sid: input.sessionId,
      $summary: input.summary,
      $handoffAt: handoffAt,
      $updatedAt: updatedAt,
    });
  }

  /**
   * コミット情報のみ UPSERT する。編集系・summary 系の列は触らない。
   * `last_head` を更新し、`committed_count` に `count` を加算、`last_commit_*` を上書きする。
   * 行が無い場合は editing=0 の最小行として作成する。
   */
  upsertCommit(input: CommitUpsertInput): void {
    const updatedAt = input.updatedAt ?? nowIso();
    const prev = this.queryOne(input.sessionId);

    // count===0 のシードでは last_commit_* を上書きしない（既存値を保持）。
    const hasCommit = input.count > 0 && !!input.commitHash && !!input.committedAt;
    const hash = hasCommit ? input.commitHash! : (prev?.lastCommit?.hash ?? null);
    const committedAt = hasCommit ? input.committedAt! : (prev?.lastCommit?.timestamp ?? null);

    const stmt = this.db.prepare(`
      INSERT INTO agent_sessions
        (session_id, last_head, committed_count, last_commit_hash, last_commit_at, updated_at)
      VALUES
        ($sid, $lastHead, $count, $hash, $committedAt, $updatedAt)
      ON CONFLICT(session_id) DO UPDATE SET
        last_head = excluded.last_head,
        committed_count = agent_sessions.committed_count + excluded.committed_count,
        last_commit_hash = excluded.last_commit_hash,
        last_commit_at = excluded.last_commit_at,
        updated_at = excluded.updated_at
    `);
    stmt.run({
      $sid: input.sessionId,
      $lastHead: input.lastHead,
      $count: input.count,
      $hash: hash,
      $committedAt: committedAt,
      $updatedAt: updatedAt,
    });
  }

  queryOne(sessionId: string): AgentSessionRow | null {
    const stmt = this.db.prepare('SELECT * FROM agent_sessions WHERE session_id = ?');
    const r = stmt.get(sessionId) as RawRow | undefined;
    return r ? toRow(r) : null;
  }

  queryAll(): AgentSessionRow[] {
    const stmt = this.db.prepare('SELECT * FROM agent_sessions ORDER BY updated_at DESC');
    const rows = stmt.all() as unknown as RawRow[];
    return rows.map(toRow);
  }

  /**
   * git 操作を 1 件記録する（git_activity への追記のみ。他テーブルには一切書かない）。
   *
   * session_id は FK ではないため、対応する agent_sessions 行が無くても記録できる。
   * 親行を捏造しないこと（Agent マッピングに幽霊エージェントが出る）。理由は
   * agentStatusSchema.ts の gitActivityDDL コメントを参照。
   */
  insertGitActivity(input: GitActivityInput): void {
    this.db
      .prepare(
        `INSERT INTO git_activity (
           workspace_path, op_type, destructive, ref_name, before_sha, after_sha,
           attribution, agent_kind, session_id, occurred_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.workspacePath,
        input.opType,
        input.destructive ? 1 : 0,
        input.refName,
        input.beforeSha,
        input.afterSha,
        input.attribution,
        input.agentKind,
        input.sessionId,
        input.occurredAt,
      );
  }

  /**
   * 新しい順に、最新 limit 件と破壊的操作の全件を返す。
   * 破壊的操作は事故調査の対象なので、その後の commit や fetch に押し出されないようにする
   * （件数は保持期間で抑えられる）。
   */
  queryGitActivity(limit: number): GitActivityRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, workspace_path, op_type, destructive, ref_name, before_sha, after_sha,
                attribution, agent_kind, session_id, occurred_at
           FROM git_activity
          WHERE destructive = 1
             OR id IN (SELECT id FROM git_activity ORDER BY occurred_at DESC, id DESC LIMIT ?)
          ORDER BY occurred_at DESC, id DESC`,
      )
      .all(limit) as unknown as RawGitActivityRow[];

    return rows.map(toGitActivityRow);
  }

  /** cutoff より古い記録を削除し、削除件数を返す */
  pruneGitActivityOlderThan(cutoffIso: string): number {
    const result = this.db
      .prepare('DELETE FROM git_activity WHERE occurred_at < ?')
      .run(cutoffIso);
    return Number(result.changes);
  }

  close(): void {
    this.db.close();
  }
}
