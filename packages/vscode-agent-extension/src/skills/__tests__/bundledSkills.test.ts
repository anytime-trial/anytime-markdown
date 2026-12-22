import * as fs from 'node:fs';
import * as path from 'node:path';
import { BUNDLED_STATIC_SKILLS } from '../bundledSkills';

/** テンプレート展開のため installTemplatedSkill 側で扱うスキル（静的展開の対象外）。 */
const TEMPLATED_SKILLS = new Set(['anytime-note']);

const skillsDir = path.join(__dirname, '..', '..', '..', 'skills');

/**
 * 同梱 dir と配線リストのドリフトを検知する。
 *
 * skills/ に置いただけで配線を忘れると、vsix には入るのに配置されないスキルができる。
 * 逆に配線だけして同梱を忘れると、installStaticSkillDir が sourceMissing で無言の no-op になる。
 */
describe('BUNDLED_STATIC_SKILLS', () => {
  it('配線した全スキルが skills/<name>/SKILL.md として同梱されている', () => {
    for (const skill of BUNDLED_STATIC_SKILLS) {
      const skillMd = path.join(skillsDir, skill.name, 'SKILL.md');
      expect(fs.existsSync(skillMd)).toBe(true);
    }
  });

  it('同梱した全スキルが配線されている（テンプレート展開スキルを除く）', () => {
    const bundled = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !TEMPLATED_SKILLS.has(e.name))
      .map((e) => e.name)
      .sort();
    const wired = BUNDLED_STATIC_SKILLS.map((s) => s.name).sort();
    expect(wired).toEqual(bundled);
  });

  it('統合した anytime-session-exit の旧 dir を、統合先の配置時に掃除する', () => {
    const devCycle = BUNDLED_STATIC_SKILLS.find((s) => s.name === 'anytime-dev-cycle');
    expect(devCycle?.oldNames).toEqual(expect.arrayContaining(['anytime-session-exit', 'anytime-debrief']));
  });

  it('統合した anytime-test-spec の旧 dir を掃除し、手順・雛形・列挙スクリプトを統合先に同梱する', () => {
    const docAuthoring = BUNDLED_STATIC_SKILLS.find((s) => s.name === 'anytime-doc-authoring');
    expect(docAuthoring?.oldNames).toContain('anytime-test-spec');
    const body = fs.readFileSync(path.join(skillsDir, 'anytime-doc-authoring', 'SKILL.md'), 'utf-8');
    for (const rel of ['references/test-spec.ja.md', 'references/test-spec-template.ja.md', 'scripts/collect-tests.cjs']) {
      expect(fs.existsSync(path.join(skillsDir, 'anytime-doc-authoring', rel))).toBe(true);
      expect(body).toContain(rel);
    }
  });

  it('anytime-doc-authoring の本文が案内する参照ファイルをすべて同梱し、同梱した参照ファイルをすべて案内する', () => {
    const dir = path.join(skillsDir, 'anytime-doc-authoring');
    const body = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf-8');
    // `anytime-dev-cycle` の references/delegation.md は別スキルのファイル
    const mentioned = new Set([...body.matchAll(/references\/([\w.-]+\.ja\.md)/g)].map((m) => m[1]));
    expect([...mentioned].sort()).toEqual(fs.readdirSync(path.join(dir, 'references')).sort());
  });

  it('anytime-dev-audit の本文が案内する参照ファイルをすべて同梱し、同梱した参照ファイルをすべて案内する', () => {
    const dir = path.join(skillsDir, 'anytime-dev-audit');
    const body = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf-8');
    const mentioned = new Set([...body.matchAll(/references\/([\w.-]+\.md)/g)].map((m) => m[1]));
    expect(mentioned).toContain('adoption.md');
    expect(mentioned).toContain('config-eval.md');
    expect([...mentioned].sort()).toEqual(fs.readdirSync(path.join(dir, 'references')).sort());
  });

  it('導入モードの CLAUDE.md の雛形から、anytime-dev-cycle の事前チェックが docsRoot を読み取れる', () => {
    const adoption = fs.readFileSync(path.join(skillsDir, 'anytime-dev-audit', 'references', 'adoption.md'), 'utf-8');
    const template = /```markdown\n([\s\S]*?)```/.exec(adoption)?.[1];
    const { parseDocsRoot } = jest.requireActual<{ parseDocsRoot: (markdown?: string) => string | null }>(
      path.join(skillsDir, 'anytime-dev-cycle', 'preflight.cjs'),
    );
    expect(parseDocsRoot(template)).toBe('/path/to/<project>-docs');
  });

  it('検証モードの手順書にあるタスク集の例が、スクリプトの検査を通る', () => {
    const guide = fs.readFileSync(path.join(skillsDir, 'anytime-dev-audit', 'references', 'config-eval.md'), 'utf-8');
    const example = /```json\n([\s\S]*?)```/.exec(guide)?.[1] ?? '';
    const { suiteProblems } = jest.requireActual<{ suiteProblems: (suite: unknown, suitePath: string) => string[] }>(
      path.join(skillsDir, 'anytime-dev-audit', 'config-eval-core.cjs'),
    );
    expect(suiteProblems(JSON.parse(example), '/path/to/evals/suite.json')).toEqual([]);
  });

  it('markdown 拡張から移した anytime-reverse-spec を配置し、markdown 拡張の同梱には残さない', () => {
    expect(BUNDLED_STATIC_SKILLS.map((s) => s.name)).toContain('anytime-reverse-spec');
    // 2 つの拡張が同名の dir を配置すると、別々の版数ゲートで上書きし合う。
    const markdownManifest = path.join(skillsDir, '..', '..', 'vscode-markdown-extension', 'skills', 'manifest.json');
    expect(Object.keys(JSON.parse(fs.readFileSync(markdownManifest, 'utf-8')))).not.toContain('anytime-reverse-spec');
  });

  it('oldNames は同梱中のスキルを指さない（配置した dir を次の activate で消してしまうため）', () => {
    const names = new Set(BUNDLED_STATIC_SKILLS.map((s) => s.name));
    const collisions = BUNDLED_STATIC_SKILLS.flatMap((s) => s.oldNames ?? []).filter((n) => names.has(n));
    expect(collisions).toEqual([]);
  });

  it('obsoleteFiles は同梱中のファイルを指さない（配置直後に消してしまうため）', () => {
    for (const skill of BUNDLED_STATIC_SKILLS) {
      for (const rel of skill.obsoleteFiles ?? []) {
        expect(path.isAbsolute(rel) || rel.split('/').includes('..')).toBe(false);
        expect(fs.existsSync(path.join(skillsDir, skill.name, rel))).toBe(false);
      }
    }
  });
});

/**
 * cron の prompt はスラッシュコマンドとして展開されず平文で届き、手動起動専用のスキルは
 * Skill ツールからも呼べない。prompt をスラッシュコマンドにすると、2 回目以降の tick が無言で止まる。
 */
describe('手動起動専用スキルの自己再発火', () => {
  const read = (name: string) => fs.readFileSync(path.join(skillsDir, name, 'SKILL.md'), 'utf-8');

  it.each(['anytime-loop-start', 'anytime-loop-stop'])('%s は手動起動専用である', (name) => {
    expect(read(name).split('---')[1]).toMatch(/^disable-model-invocation: true$/m);
  });

  it('anytime-loop-start の cron prompt は SKILL.md の Read を指示し、停止スキルが探す文字列を含む', () => {
    const prompts = [...read('anytime-loop-start').matchAll(/CronCreate\(\{[^}]*prompt: "([^"]+)"/g)].map((m) => m[1]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatch(/^\.claude\/skills\/anytime-loop-start\/SKILL\.md を Read/);
    expect(prompts[0]).toContain('/anytime-loop-start の');
    expect(read('anytime-loop-stop')).toContain('`prompt` に `/anytime-loop-start` を含む recurring');
  });
});

/**
 * manifest のキーと同梱スキル（テンプレート展開を含む）のドリフトを検知する。
 *
 * manifest に載っていないスキルは版数ゲートを持たず、配布済みコピーに差分があると
 * 更新が永久に届かない（2026-10-05: anytime-note がこの状態だった）。
 */
describe('skills/manifest.json', () => {
  it('同梱した全スキル（テンプレート展開スキルを含む）に正の整数の版数がある', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(skillsDir, 'manifest.json'), 'utf-8')) as Record<string, unknown>;
    const bundled = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    expect(Object.keys(manifest).sort()).toEqual(bundled);
    for (const name of bundled) {
      const v = manifest[name];
      expect(Number.isInteger(v) && (v as number) > 0).toBe(true);
    }
  });
});
