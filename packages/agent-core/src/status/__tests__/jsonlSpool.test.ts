import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { claimJsonlSpool } from '../jsonlSpool';

const isString = (value: unknown): value is string => typeof value === 'string';

describe('claimJsonlSpool', () => {
  let dir: string;
  let path: string;
  let errors: string[];

  const claim = (max = 100) =>
    claimJsonlSpool<string>({ path, max, isValid: isString, onError: (m) => errors.push(m) });
  const spool = (...rows: string[]) => {
    for (const row of rows) appendFileSync(path, `${JSON.stringify(row)}\n`);
  };
  const files = () => readdirSync(dir);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'jsonl-spool-'));
    path = join(dir, 'spool.jsonl');
    errors = [];
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('settle するまで記録はディスクに残り、確定すると消える', () => {
    spool('a', 'b');
    const first = claim();
    expect(first.events).toEqual(['a', 'b']);
    expect(files()).toHaveLength(1);
    first.settle([]);
    expect(files()).toEqual([]);
  });

  it('送信中にプロセスが終了した退避ファイルは、次の引き取りで全件回収する', () => {
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    spool('lost-before-fix');
    renameSync(path, `${path}.draining-p${dead}-x-uuid`);
    expect(claim().events).toEqual(['lost-before-fix']);
  });

  it('稼働中の別プロセスが送信中のファイルは横取りしない', () => {
    spool('theirs');
    renameSync(path, `${path}.draining-p${process.ppid}-x-uuid`);
    spool('mine');
    expect(claim().events).toEqual(['mine']);
    expect(files()).toContain(`spool.jsonl.draining-p${process.ppid}-x-uuid`);
  });

  it('自プロセスが送信中のファイルを、重なった引き取りが二重に取らない', () => {
    spool('a');
    const first = claim();
    spool('b');
    const second = claim();
    expect(second.events).toEqual(['b']);
    first.settle(['a']);
    second.settle([]);
    expect(claim().events).toEqual(['a']);
  });

  it('未送信分だけを次回へ残す', () => {
    spool('sent', 'failed');
    claim().settle(['failed']);
    spool('new');
    expect(claim().events).toEqual(['failed', 'new']);
  });

  it('引き取り後に、開いたままの書き手が足した行も次回へ残す', () => {
    spool('a');
    const held = claim();
    appendFileSync(join(dir, files()[0]), `${JSON.stringify('late')}\n`);
    held.settle([]);
    expect(claim().events).toEqual(['late']);
  });

  it('未送信分が上限を超えたら新しい側を落とし、破棄を報告する', () => {
    spool('a', 'b', 'c');
    claim().settle(['a', 'b', 'c'].slice());
    errors = [];
    const held = claim(2);
    held.settle(held.events);
    expect(errors).toHaveLength(1);
    expect(claim().events).toEqual(['a', 'b']);
  });

  it('未送信分を書けないときは、元の退避ファイルを残して次回に再送する', () => {
    spool('a');
    const held = claim();
    const moved = `${dir}-moved`;
    renameSync(dir, moved);
    held.settle(['a']);
    renameSync(moved, dir);
    expect(errors).toHaveLength(1);
    expect(claim().events).toEqual(['a']);
  });

  it('書きかけの一時ファイルは回収しない', () => {
    writeFileSync(`${path}.draining-retained-x.tmp`, '"partial');
    expect(claim().events).toEqual([]);
    expect(errors).toEqual([]);
  });
});
