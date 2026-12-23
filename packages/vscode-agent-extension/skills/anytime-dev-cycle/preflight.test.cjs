const {
  extractSkillUpdated,
  needsPreflight,
  computeSkillHash,
  listOtherLiveSessions,
  isClaimLive,
  summarizeCached,
  formatHeadline,
  filterRecentEntries,
  runPreflight,
  MARKER_TTL_MS,
  classifyOutcome,
  findIncompletePlans,
  parseDocsRoot,
} = require('./preflight.cjs');

describe('parseDocsRoot', () => {
  it('CLAUDE.md の「- docsRoot: <path>」行からパスを取り出す', () => {
    const md = '## ドキュメント保存先（docsRoot）\n\n- docsRoot: /data/docs-repo\n- 補足行';
    expect(parseDocsRoot(md)).toBe('/data/docs-repo');
  });

  it('箇条書きが * でも取り出せる', () => {
    expect(parseDocsRoot('* docsRoot: /data/docs-repo')).toBe('/data/docs-repo');
  });

  it('末尾の空白は無視する', () => {
    expect(parseDocsRoot('- docsRoot: /data/docs-repo  \n')).toBe('/data/docs-repo');
  });

  it('定義行が無ければ null', () => {
    expect(parseDocsRoot('# CLAUDE.md\n\n- 出力先: 各所参照')).toBeNull();
  });

  it('null / undefined 入力は null', () => {
    expect(parseDocsRoot(undefined)).toBeNull();
    expect(parseDocsRoot(null)).toBeNull();
  });
});

describe('extractSkillUpdated', () => {
  it('SKILL.md の「更新日:」行から日付を取り出す', () => {
    const md = '# anytime-dev-cycle — 開発基本スキル\n\n更新日: 2026-07-13\n\n本文';
    expect(extractSkillUpdated(md)).toBe('2026-07-13');
  });

  it('括弧の注記が付いていても日付のみ返す', () => {
    const md = '更新日: 2026-07-13（旧スキル統合）';
    expect(extractSkillUpdated(md)).toBe('2026-07-13');
  });

  it('更新日行が無ければ null', () => {
    expect(extractSkillUpdated('# タイトルのみ')).toBeNull();
  });
});

describe('needsPreflight', () => {
  const now = Date.parse('2026-12-23T00:00:00Z');
  const cachedMarker = { skillHash: 'aaa', ok: true, degraded: [], checkedAt: new Date(now).toISOString() };

  it('マーカーが無ければ初回として実行必須', () => {
    expect(needsPreflight(null, 'aaa')).toEqual({ required: true, reason: 'first-run' });
  });

  it('skillHash が一致し、前回が ok なら再実行不要', () => {
    expect(needsPreflight(cachedMarker, 'aaa', now)).toEqual({ required: false, reason: 'cached' });
  });

  // リグレッション: 更新日で比べると、同じ日に 2 回更新したスキルを「実行済み」と誤判定した。
  it('更新日が同じでも skillHash が違えば再実行必須', () => {
    const marker = { ...cachedMarker, skillUpdated: '2026-12-22' };
    expect(needsPreflight(marker, 'bbb')).toEqual({ required: true, reason: 'skill-updated' });
  });

  it('skillHash を持たない旧形式・壊れたマーカーは実行必須', () => {
    expect(needsPreflight({ skillUpdated: '2026-12-22', ok: true }, 'aaa')).toEqual({
      required: true,
      reason: 'invalid-marker',
    });
    expect(needsPreflight({ skillHash: 'aaa', ok: true }, 'aaa').reason).toBe('invalid-marker');
  });

  it('前回が必須 NG なら実行必須', () => {
    expect(needsPreflight({ ...cachedMarker, ok: false }, 'aaa')).toEqual({ required: true, reason: 'last-failed' });
  });

  it('7 日ちょうどは有効で、1 ミリ秒超過すると期限切れになる', () => {
    expect(MARKER_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(needsPreflight(cachedMarker, 'aaa', now + MARKER_TTL_MS).reason).toBe('cached');
    expect(needsPreflight(cachedMarker, 'aaa', now + MARKER_TTL_MS + 1)).toEqual({
      required: true, reason: 'expired',
    });
  });

  it.each([undefined, '不明'])('日時を読めないマーカーは期限切れにする（%s）', (checkedAt) => {
    expect(needsPreflight({ ...cachedMarker, checkedAt }, 'aaa', now)).toEqual({
      required: true, reason: 'expired',
    });
  });
});

describe('computeSkillHash', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-hash-'));
    fs.mkdirSync(path.join(dir, 'references'));
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '更新日: 2026-12-22\n');
    fs.writeFileSync(path.join(dir, 'references', 'a.md'), 'a');
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('内容が同じなら同じ値、references だけの変更でも別の値になる', () => {
    const before = computeSkillHash(dir);
    expect(computeSkillHash(dir)).toBe(before);
    fs.writeFileSync(path.join(dir, 'references', 'a.md'), 'b');
    expect(computeSkillHash(dir)).not.toBe(before);
  });
});

describe('listOtherLiveSessions', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  let claimsDir;
  let errorSpy;

  const claim = (sessionId, extra = {}) =>
    fs.writeFileSync(
      path.join(claimsDir, `${sessionId}.json`),
      JSON.stringify({ sessionId, pid: 1, starttime: '1', worktree: '/repo', branch: 'develop', ...extra }),
    );

  beforeEach(() => {
    claimsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-claims-'));
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    fs.rmSync(claimsDir, { recursive: true, force: true });
  });

  it('同じ worktree を持つ、自分以外の生存セッションだけを返す', () => {
    claim('me');
    claim('other');
    claim('dead', { pid: 2 });
    claim('elsewhere', { worktree: '/repo/.worktrees/x' });
    const found = listOtherLiveSessions({
      claimsDir,
      worktree: '/repo',
      selfSessionId: 'me',
      isLive: (c) => c.pid === 1,
    });
    expect(found.map((c) => c.sessionId)).toEqual(['other']);
  });

  it('台帳が無ければ null（検知できないことと 0 件を区別する）', () => {
    expect(
      listOtherLiveSessions({ claimsDir: path.join(claimsDir, 'none'), worktree: '/repo', selfSessionId: 'me' }),
    ).toBeNull();
  });

  it('壊れたクレームは警告を出して読み飛ばす', () => {
    fs.writeFileSync(path.join(claimsDir, 'broken.json'), '{');
    fs.writeFileSync(path.join(claimsDir, 'null.json'), 'null');
    claim('other');
    expect(
      listOtherLiveSessions({ claimsDir, worktree: '/repo', selfSessionId: 'me', isLive: () => true }),
    ).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('broken.json'));
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('null.json'));
  });

});

describe('isClaimLive', () => {
  // comm に空白と括弧を含めて、最後の `)` で区切れていることも確かめる。
  const proc = ({ comm = 'claude', state = 'S', starttime = '777' } = {}) => (file) => {
    if (file === '/proc/42/comm') return `${comm}\n`;
    if (file === '/proc/42/stat') return `42 (a) b) ${state} ${'0 '.repeat(18)}${starttime} 0 0`;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  };
  const claim = { pid: 42, starttime: '777' };

  it('comm・状態・starttime がすべて合えば生存', () => {
    expect(isClaimLive(claim, proc())).toBe(true);
  });

  it.each([
    ['pid が再利用された（starttime 不一致）', { starttime: '778' }],
    ['ゾンビ', { state: 'Z' }],
    ['claude ではない', { comm: 'node' }],
  ])('%s なら生存と見なさない', (_label, overrides) => {
    expect(isClaimLive(claim, proc(overrides))).toBe(false);
  });

  it('プロセスが無ければ生存と見なさない', () => {
    expect(isClaimLive({ ...claim, pid: 43 }, proc())).toBe(false);
  });
});

describe('summarizeCached', () => {
  it('並行セッションの検知可否は、前回の記録でなく今回の結果で縮退に載せる', () => {
    const marker = { checkedAt: 't', degraded: ['codex-cli', 'session-claims'] };
    expect(summarizeCached(marker, { id: 'session-claims', passed: true }).degraded).toEqual(['codex-cli']);
    expect(
      summarizeCached({ ...marker, degraded: [] }, { id: 'session-claims', passed: false }).degraded,
    ).toEqual(['session-claims']);
  });

  it('codex-cli の縮退を現在の検査結果に置き換える', () => {
    const marker = { checkedAt: 't', degraded: ['codex-cli', 'agent-core'] };
    const sessions = { id: 'session-claims', passed: false, others: null };
    const codex = { id: 'codex-cli', passed: true };
    expect(summarizeCached(marker, sessions, codex)).toEqual({
      cached: true, checkedAt: 't', ok: true, degraded: ['agent-core', 'session-claims'], sessions, codex,
    });
    expect(summarizeCached({ ...marker, degraded: [] }, sessions, { ...codex, passed: false }).degraded)
      .toEqual(expect.arrayContaining(['session-claims', 'codex-cli']));
  });
});

describe('formatHeadline', () => {
  it.each([
    [{ ok: false, others: 2 }, '[dev-cycle preflight] NG（必須チェック失敗）'],
    [{ ok: true, others: 2, cachedAt: 't' }, '[dev-cycle preflight] 警告: 同じ worktree に他の生存セッション 2 件。git worktree add で分離する'],
    [{ ok: true, cachedAt: 't', degraded: ['codex-cli', 'agent-core'] }, '[dev-cycle preflight] OK（t に検査済み。縮退: codex-cli, agent-core）'],
    [{ ok: true, cachedAt: 't', degraded: [] }, '[dev-cycle preflight] OK（t に検査済み。縮退: なし）'],
    [{ ok: true, others: null }, '[dev-cycle preflight] OK'],
  ])('必須の成否・並行セッション・キャッシュを順に反映する（%j）', (input, expected) => {
    expect(formatHeadline(input)).toBe(expected);
  });
});

describe('filterRecentEntries', () => {
  it('日数の境界を含み、それより古い項目を除く', () => {
    const dayMs = 24 * 60 * 60 * 1000;
    const now = Date.parse('2026-12-23T00:00:00Z');
    const entries = [
      { file: '古い.md', content: '', mtime: now - 30 * dayMs - 1 },
      { file: '境界.md', content: '', mtime: now - 30 * dayMs },
      { file: '新しい.md', content: '', mtime: now },
    ];
    expect(filterRecentEntries(entries, now, 30)).toEqual(entries.slice(1));
  });
});

describe('classifyOutcome', () => {
  const checks = [
    { id: 'git-develop', kind: 'required', passed: true, detail: 'develop あり' },
    { id: 'docs-root', kind: 'required', passed: false, detail: 'ディレクトリ欠落' },
    { id: 'codex-cli', kind: 'optional', passed: false, detail: 'PATH に codex なし' },
    { id: 'agent-core', kind: 'optional', passed: true, detail: 'packages/agent-core あり' },
  ];

  it('必須 NG と任意 NG（縮退）を分類し、必須 NG があれば ok=false', () => {
    expect(classifyOutcome(checks)).toEqual({
      ok: false,
      requiredFailures: ['docs-root'],
      degraded: ['codex-cli'],
    });
  });

  it('必須が全て pass なら任意 NG が残っても ok=true（縮退で続行）', () => {
    const allRequiredPass = checks.map((c) =>
      c.kind === 'required' ? { ...c, passed: true } : c,
    );
    expect(classifyOutcome(allRequiredPass)).toEqual({
      ok: true,
      requiredFailures: [],
      degraded: ['codex-cli'],
    });
  });
});

describe('findIncompletePlans', () => {
  it('未チェックのタスク行（- [ ] / N. [ ]）を含むプランのみ返す', () => {
    const entries = [
      { file: 'a.ja.md', content: '## タスク\n\n1. [x] 済み\n2. [ ] 未了\n' },
      { file: 'b.ja.md', content: '- [x] 済み\n- [x] 済み\n' },
      { file: 'c.ja.md', content: '- [ ] 未了\n' },
      { file: 'd.ja.md', content: 'タスク表なし\n' },
    ];
    expect(findIncompletePlans(entries)).toEqual(['a.ja.md', 'c.ja.md']);
  });

  it('コードフェンス内のチェックボックス例はカウントしない', () => {
    const entries = [
      { file: 'tmpl.ja.md', content: '```markdown\n- [ ] テンプレ例\n```\n- [x] 実タスク\n' },
    ];
    expect(findIncompletePlans(entries)).toEqual([]);
  });
});

describe('collectChecks: skill-integrity（統合・tmp dir）', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { collectChecks } = require('./preflight.cjs');

  function makeFixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-test-'));
    const docsRoot = path.join(root, 'docs');
    for (const d of ['proposal', 'plan', 'spec', 'review']) {
      fs.mkdirSync(path.join(docsRoot, d), { recursive: true });
    }
    const skillDir = path.join(root, 'skill');
    fs.mkdirSync(path.join(skillDir, 'references'), { recursive: true });
    for (const f of [
      'agent-rotation.md',
      'delegation.md',
      'codex-cli.md',
      'stopping-rules-playbook.md',
      'model-effort.md',
      'review-log.md',
    ]) {
      fs.writeFileSync(path.join(skillDir, 'references', f), '# stub\n');
    }
    fs.writeFileSync(path.join(skillDir, 'delegation-triage.cjs'), '// stub\n');
    fs.writeFileSync(path.join(skillDir, 'delegation-contract-check.cjs'), '// stub\n');
    return { root, docsRoot, skillDir };
  }

  it('references と委譲スクリプトが揃っていれば passed=true', () => {
    const { root, docsRoot, skillDir } = makeFixture();
    const { checks } = collectChecks({ workspaceRoot: root, docsRoot, skillDir });
    const integrity = checks.find((c) => c.id === 'skill-integrity');
    expect(integrity.passed).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('委譲スクリプト（delegation-triage.cjs）が欠落したら passed=false で欠落名を報告する', () => {
    const { root, docsRoot, skillDir } = makeFixture();
    fs.rmSync(path.join(skillDir, 'delegation-triage.cjs'));
    const { checks } = collectChecks({ workspaceRoot: root, docsRoot, skillDir });
    const integrity = checks.find((c) => c.id === 'skill-integrity');
    expect(integrity.passed).toBe(false);
    expect(integrity.detail).toContain('delegation-triage.cjs');
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('契約チェッカーの欠落を報告し、未完了プランは直近 30 日に絞る', () => {
    const { root, docsRoot, skillDir } = makeFixture();
    try {
      fs.rmSync(path.join(skillDir, 'delegation-contract-check.cjs'));
      const oldPlan = path.join(docsRoot, 'plan', '古い.md');
      fs.writeFileSync(oldPlan, '- [ ] 未了\n');
      const oldTime = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
      fs.utimesSync(oldPlan, oldTime, oldTime);
      fs.writeFileSync(path.join(docsRoot, 'plan', '最近.md'), '- [ ] 未了\n');
      const { checks, info } = collectChecks({ workspaceRoot: root, docsRoot, skillDir });
      expect(checks.find((c) => c.id === 'skill-integrity')).toMatchObject({
        passed: false, detail: expect.stringContaining('delegation-contract-check.cjs'),
      });
      expect(info).toMatchObject({
        incompletePlanWindowDays: 30, incompletePlanTotal: 1, incompletePlans: ['最近.md'],
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('プリフライトのマーカー（統合・tmp dir）', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  let workspace;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-marker-'));
  });

  afterEach(() => fs.rmSync(workspace, { recursive: true, force: true }));

  it('同じディレクトリの一時ファイルを rename して結果を保存する', () => {
    const rename = jest.spyOn(fs, 'renameSync');
    try {
      const { marker, markerPath } = runPreflight({ workspaceRoot: workspace, docsRoot: null });
      const temporaryPath = `${markerPath}.${process.pid}.tmp`;
      expect(rename).toHaveBeenCalledWith(temporaryPath, markerPath);
      expect(JSON.parse(fs.readFileSync(markerPath, 'utf8'))).toEqual(marker);
      expect(fs.existsSync(temporaryPath)).toBe(false);
    } finally {
      rename.mockRestore();
    }
  });

  it('キャッシュ利用時も codex CLI を再検査し、JSON とテキストに出す', () => {
    const { marker, markerPath } = runPreflight({ workspaceRoot: workspace, docsRoot: null });
    const actual = marker.checks.find((check) => check.id === 'codex-cli');
    fs.writeFileSync(markerPath, JSON.stringify({
      ...marker,
      ok: true,
      degraded: actual.passed ? ['codex-cli'] : [],
    }));
    const args = [path.join(__dirname, 'preflight.cjs'), '--if-needed', '--workspace', workspace];
    const json = spawnSync(process.execPath, [...args, '--json'], { encoding: 'utf8' });
    const plain = spawnSync(process.execPath, args, { encoding: 'utf8' });
    expect(json.status).toBe(0);
    expect(plain.status).toBe(0);
    const summary = JSON.parse(json.stdout);
    expect(summary).toMatchObject({ cached: true, codex: actual, sessions: { others: null } });
    expect(summary.degraded.includes('codex-cli')).toBe(!actual.passed);
    expect(plain.stdout).toContain(`  - codex-cli: ${actual.detail}\n`);
  });
});
