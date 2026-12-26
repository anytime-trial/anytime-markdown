// docs-publish.cjs の検査と公開を固定する。origin はローカルの bare リポジトリで代用する。
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, 'docs-publish.cjs');
const { toBlobUrl, undoOwnCommit, validateRelPath } = require('./docs-publish.cjs');

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-publish-'));
  const origin = path.join(base, 'origin.git');
  const root = path.join(base, 'docs');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'test');
  git(root, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(root, 'README.md'), '# docs\n');
  git(root, 'add', 'README.md');
  git(root, 'commit', '-q', '-m', 'init');
  git(root, 'push', '-q', 'origin', 'HEAD');
  const message = path.join(base, 'commit.md');
  fs.writeFileSync(message, 'docs: 検討結果を追加する\n\nIssue: #12\n');
  return { base, origin, root, message };
}

function run(root, message, ...rels) {
  return spawnSync('node', [SCRIPT, root, message, ...rels], { encoding: 'utf8' });
}

describe('validateRelPath', () => {
  test.each([
    ['--no-verify', 'オプションの形'],
    ['-A', 'オプションの形'],
    ['../outside.md', '.. を含む'],
    ['a/../../b.md', '.. を含む'],
    ['/etc/passwd', '絶対パス'],
    ['.claude/settings.json', 'ドットで始まる区間'],
    ['.github/workflows/ci.yml', 'ドットで始まる区間'],
    ['spec/.env', 'ドットで始まる区間'],
    ['scripts/run.sh', '許可しない拡張子'],
    ['spec/a.md;rm -rf x', '許可しない拡張子'],
    ['', '空'],
  ])('%s は拒否する（%s）', (rel) => {
    expect(validateRelPath(rel).ok).toBe(false);
  });

  test.each(['spec/a.md', 'report/2026/図 1.png', 'proposal/x.ja.md'])('%s は通す', (rel) => {
    expect(validateRelPath(rel)).toEqual({ ok: true });
  });
});

describe('toBlobUrl', () => {
  test('SSH と HTTPS の GitHub の URL を blob の URL に直し、パスをエスケープする', () => {
    expect(toBlobUrl('git@github.com:org/repo.git', 'main', 'spec/図 1.md')).toBe(
      'https://github.com/org/repo/blob/main/spec/%E5%9B%B3%201.md',
    );
    expect(toBlobUrl('https://github.com/org/repo.git', 'feature/x', 'a.md')).toBe(
      'https://github.com/org/repo/blob/feature/x/a.md',
    );
    expect(toBlobUrl('ssh://git@github.com/org/repo.git', 'main', 'a.md')).toBe('https://github.com/org/repo/blob/main/a.md');
  });

  test('ブランチ名の # などをエスケープする（そのまま埋めると # 以降がフラグメントになる）', () => {
    expect(toBlobUrl('git@github.com:org/repo.git', 'docs/issue#12', 'a.md')).toBe(
      'https://github.com/org/repo/blob/docs/issue%2312/a.md',
    );
  });

  test('GitHub でない origin と、資格情報を含む URL は null を返す', () => {
    expect(toBlobUrl('/tmp/origin.git', 'main', 'a.md')).toBeNull();
    expect(toBlobUrl('https://user:token@github.com/org/repo.git', 'main', 'a.md')).toBeNull();
  });
});

describe('docs-publish.cjs', () => {
  test('指定したファイルだけをコミットして push し、ほかの変更は残す', () => {
    const { origin, root, message } = setup();
    fs.mkdirSync(path.join(root, 'spec'));
    fs.writeFileSync(path.join(root, 'spec', 'a.md'), '# a\n');
    fs.writeFileSync(path.join(root, 'other.md'), '# other\n');
    git(root, 'add', 'other.md'); // 他人がステージした変更を巻き込まないこと

    const res = run(root, message, 'spec/a.md');

    expect(res.status).toBe(0);
    expect(git(root, 'show', '--name-only', '--format=', 'HEAD')).toBe('spec/a.md');
    expect(git(root, 'log', '-1', '--format=%B')).toContain('Issue: #12');
    expect(git(origin, 'rev-parse', 'main')).toBe(git(root, 'rev-parse', 'HEAD'));
    expect(git(root, 'status', '--short')).toBe('A  other.md');
    expect(res.stdout).toContain('spec/a.md');
    expect(res.stdout).toContain('URL 未確定');
  });

  test('ワイルドカードを含む名前のファイルを指定しても、ほかのファイルを巻き込まない', () => {
    const { root, message } = setup();
    fs.mkdirSync(path.join(root, 'spec'));
    fs.writeFileSync(path.join(root, 'spec', '*.md'), '# star\n');
    fs.writeFileSync(path.join(root, 'spec', 'unchecked.md'), '# unchecked\n');

    const res = run(root, message, 'spec/*.md');

    expect(res.status).toBe(0);
    expect(git(root, 'show', '--name-only', '--format=', 'HEAD')).toBe('spec/*.md');
    expect(git(root, 'status', '--short')).toBe('?? spec/unchecked.md');
  });

  test('未 push のコミットが既にあれば、公開せずに止める（検査していない内容を push しない）', () => {
    const { origin, root, message } = setup();
    fs.writeFileSync(path.join(root, 'earlier.md'), '# earlier\n');
    git(root, 'add', 'earlier.md');
    git(root, 'commit', '-q', '-m', 'earlier');
    const head = git(root, 'rev-parse', 'HEAD');
    const remoteHead = git(origin, 'rev-parse', 'main');
    fs.writeFileSync(path.join(root, 'a.md'), '# a\n');

    const res = run(root, message, 'a.md');

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('未 push');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(origin, 'rev-parse', 'main')).toBe(remoteHead);
  });

  /** 別のセッションが先に push した状態を作る。 */
  function pushFromElsewhere(base, origin, name, content) {
    const other = path.join(base, 'other');
    if (!fs.existsSync(other)) {
      execFileSync('git', ['clone', '-q', origin, other]);
      git(other, 'config', 'user.email', 'test@example.com');
      git(other, 'config', 'user.name', 'test');
    }
    fs.writeFileSync(path.join(other, name), content);
    git(other, 'add', name);
    git(other, 'commit', '-q', '-m', `theirs: ${name}`);
    git(other, 'push', '-q', 'origin', 'HEAD');
  }
  const shortStatus = (root) =>
    execFileSync('git', ['-C', root, 'status', '--short'], { encoding: 'utf8' }).split('\n').filter(Boolean).sort();

  test('origin が先行していれば取り込んでから公開する（別のセッションの push で塞がらない）', () => {
    const { base, origin, root, message } = setup();
    pushFromElsewhere(base, origin, 'theirs.md', '# theirs\n');
    fs.writeFileSync(path.join(root, 'a.md'), '# a\n');
    fs.writeFileSync(path.join(root, 'README.md'), '# docs\n\n追記\n'); // 取り込みと重ならない未コミットの変更

    const res = run(root, message, 'a.md');

    expect(res.status).toBe(0);
    expect(git(origin, 'rev-parse', 'main')).toBe(git(root, 'rev-parse', 'HEAD'));
    expect(git(origin, 'ls-tree', '--name-only', 'main').split('\n').sort()).toEqual(['README.md', 'a.md', 'theirs.md']);
    expect(shortStatus(root)).toEqual([' M README.md']);
  });

  test('origin の先行分が作業ツリーの変更と重なれば、何も変えずに止める', () => {
    const { base, origin, root, message } = setup();
    pushFromElsewhere(base, origin, 'README.md', '# docs\n\ntheirs\n');
    const head = git(root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'README.md'), '# docs\n\nmine\n');
    fs.writeFileSync(path.join(root, 'a.md'), '# a\n');

    const res = run(root, message, 'a.md');

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('人が docsRoot で pull する必要がある');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(fs.readFileSync(path.join(root, 'README.md'), 'utf8')).toBe('# docs\n\nmine\n');
    expect(shortStatus(root)).toEqual([' M README.md', '?? a.md']);
  });

  test('push に失敗したら自分のコミットを取り消し、次の公開を塞がない', () => {
    const { origin, root, message } = setup();
    // origin が push を拒否する状態を作る
    const hook = path.join(origin, 'hooks', 'pre-receive');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const head = git(root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'a.md'), '# a\n');
    fs.writeFileSync(path.join(root, 'README.md'), '# docs\n\n追記\n');
    fs.writeFileSync(path.join(root, 'other.md'), '# other\n');
    git(root, 'add', 'other.md'); // 他人がステージした変更は、取り消しの後もステージされたまま

    const res = run(root, message, 'a.md', 'README.md');

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('push に失敗した');
    expect(res.stderr).toContain('コミットを取り消した');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(fs.readFileSync(path.join(root, 'a.md'), 'utf8')).toBe('# a\n');
    expect(shortStatus(root)).toEqual([' M README.md', '?? a.md', 'A  other.md']);

    // 拒否が解ければ、次の実行で公開できる
    fs.rmSync(hook);
    expect(run(root, message, 'a.md', 'README.md').status).toBe(0);
    expect(git(origin, 'rev-parse', 'main')).toBe(git(root, 'rev-parse', 'HEAD'));
    expect(shortStatus(root)).toEqual(['A  other.md']);
  });

  test('取り消しは、別のセッションが後から足したコミットを巻き込まない', () => {
    const { root } = setup();
    const before = git(root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'a.md'), '# a\n');
    git(root, 'add', 'a.md');
    git(root, 'commit', '-q', '-m', 'mine');
    const mine = git(root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'b.md'), '# b\n');
    git(root, 'add', 'b.md');
    git(root, 'commit', '-q', '-m', 'theirs');
    const theirs = git(root, 'rev-parse', 'HEAD');

    expect(undoOwnCommit(root, 'main', { before, mine }, ['a.md'])).toContain('取り消しにも失敗した');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(theirs);
    // 渡されたコミットが「実行前の HEAD の直後」でなければ、ブランチに触れない
    expect(undoOwnCommit(root, 'main', { before, mine: theirs }, ['b.md'])).toContain('取り消していない');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(theirs);
  });

  test('1 つでも不正なパスがあれば、何もコミットしない', () => {
    const { root, message } = setup();
    fs.writeFileSync(path.join(root, 'a.md'), '# a\n');
    const head = git(root, 'rev-parse', 'HEAD');

    const res = run(root, message, 'a.md', '--no-verify');

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('--no-verify');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  });

  test('シンボリックリンクと、root の外を指すパスは拒否する', () => {
    const { base, root, message } = setup();
    fs.writeFileSync(path.join(base, 'secret.md'), 'secret\n');
    fs.symlinkSync(path.join(base, 'secret.md'), path.join(root, 'link.md'));

    const res = run(root, message, 'link.md');

    expect(res.status).toBe(1);
    expect(res.stderr).toContain('link.md');
  });

  test('root が git リポジトリのルートでなければ拒否する', () => {
    const { root, message } = setup();
    fs.mkdirSync(path.join(root, 'spec'));
    fs.writeFileSync(path.join(root, 'spec', 'a.md'), '# a\n');

    const res = run(path.join(root, 'spec'), message, 'a.md');

    expect(res.status).toBe(1);
  });

  test('パスの指定が無い・メッセージが空なら拒否する', () => {
    const { base, root, message } = setup();
    expect(run(root, message).status).toBe(1);
    const empty = path.join(base, 'empty.md');
    fs.writeFileSync(empty, '\n');
    fs.writeFileSync(path.join(root, 'a.md'), '# a\n');
    expect(run(root, empty, 'a.md').status).toBe(1);
  });
});
