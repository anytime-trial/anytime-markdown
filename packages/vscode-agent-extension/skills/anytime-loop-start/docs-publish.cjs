#!/usr/bin/env node
'use strict';
// anytime-loop-start: 子セッションが成果物ドキュメントを docsRoot へ公開する唯一の経路。
//
//   node docs-publish.cjs <docsRoot> <コミットメッセージのファイル> <docsRoot からの相対パス>...
//
// 指定したファイルだけを add / commit / push し、issue に書くリンクを stdout へ出す。
//
// Why not: 子の許可リストに `git add:*` / `git commit:*` / `git fetch:*` を並べない。前方一致では
// `-A`・`--no-verify`・`--amend`・`--upload-pack=<コマンド>` まで通り、公開 issue の文章を読む子に
// 任意のコマンド実行と検査の迂回を許すことになる。git の引数をここで組み立て、子にはパスだけを渡させる。
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** 公開してよい拡張子。ドキュメントと、その中で使う画像に限る（スクリプト・設定ファイルは公開しない）。 */
const ALLOWED_EXTENSIONS = new Set(['.md', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);

/**
 * 相対パスの形だけを検査する（ファイルの実在は見ない）。
 * 返り値: { ok: true } | { ok: false, reason }
 */
function validateRelPath(rel) {
  if (typeof rel !== 'string' || rel.length === 0) return { ok: false, reason: 'パスが空' };
  if (rel.startsWith('-')) return { ok: false, reason: 'オプションの形のパスは指定できない' };
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return { ok: false, reason: '絶対パスは指定できない' };
  if (rel.includes('\\') || rel.includes('\0')) return { ok: false, reason: '使えない文字を含む' };
  const segments = rel.split('/');
  if (segments.some((s) => s === '' || s === '..' || s === '.')) return { ok: false, reason: '.. や空の区間を含む' };
  if (segments.some((s) => s.startsWith('.'))) return { ok: false, reason: 'ドットで始まる区間（.git・.github・.claude・.env 等）は公開しない' };
  if (!ALLOWED_EXTENSIONS.has(path.extname(rel).toLowerCase())) {
    return { ok: false, reason: `公開できる拡張子は ${[...ALLOWED_EXTENSIONS].join(' ')} だけ` };
  }
  return { ok: true };
}

/** GitHub の origin と相対パスから blob の URL を作る。GitHub でない・資格情報を含む URL は null。 */
function toBlobUrl(originUrl, branch, rel) {
  const m =
    /^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(originUrl) ??
    /^ssh:\/\/git@github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(originUrl) ??
    /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(originUrl);
  if (!m) return null;
  // ブランチ名もエスケープする。`#` をそのまま埋めると、それ以降が URL のフラグメントになる
  const encode = (p) => p.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${m[1]}/${m[2]}/blob/${encode(branch)}/${encode(rel)}`;
}

function git(root, args) {
  // --literal-pathspecs: `--` はオプションの解釈を止めるだけで、`*.md` や `:(glob)` の展開は止めない。
  // 検査したパスだけを扱うために、パスを文字どおりに解釈させる
  return execFileSync('git', ['--literal-pathspecs', '-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function currentBranch(root) {
  let branch = '';
  try {
    branch = git(root, ['symbolic-ref', '--short', 'HEAD']);
  } catch (e) {
    fail(`ブランチ上にいない（detached HEAD）ため公開できない（${e instanceof Error ? e.message : String(e)}）`);
  }
  return branch;
}

function fail(message) {
  process.stderr.write(`[docs-publish] ${message}\n`);
  process.exit(1);
}

/** 実在・通常ファイル・root の内側であることを確かめる。シンボリックリンクは root の外を公開し得るので拒否する。 */
function assertPublishable(root, rel) {
  const shape = validateRelPath(rel);
  if (!shape.ok) fail(`${rel}: ${shape.reason}`);
  const abs = path.join(root, rel);
  let stat;
  try {
    stat = fs.lstatSync(abs);
  } catch (e) {
    fail(`${rel}: ファイルが無い（${e instanceof Error ? e.message : String(e)}）`);
  }
  if (!stat.isFile()) fail(`${rel}: 通常のファイルでない（シンボリックリンク・ディレクトリは公開しない）`);
  const real = fs.realpathSync(abs);
  if (!real.startsWith(fs.realpathSync(root) + path.sep)) fail(`${rel}: docsRoot の外を指している`);
}

function gitErrorText(e) {
  const stderr = e && typeof e === 'object' && 'stderr' in e ? String(e.stderr) : '';
  return stderr.trim() || (e instanceof Error ? e.message : String(e));
}

/**
 * push できなかった自分のコミットを取り消し、結果を説明する文を返す。ファイルの内容は作業ツリーに残す。
 *
 * Why not: コミットを残さない。残すと次の実行が「未 push のコミットがある」で必ず止まり、
 * 子セッションには fetch も reset も許していないので、人が直すまで公開が塞がる。
 * 取り消すのは、ブランチの先端が自分の作ったコミットのままのときだけで、作業ツリーは変わらない。
 */
function undoOwnCommit(root, branch, commit, rels) {
  try {
    if (git(root, ['rev-parse', `${commit.mine}^`]) !== commit.before) {
      return 'コミットが想定と違うため、取り消していない（未 push のコミットが残っている）';
    }
    // ブランチの先端が自分のコミットのときだけ戻す（旧値を指定した更新）。確かめてから戻すまでの間に
    // 別のセッションがコミットを足していれば、この更新が失敗し、そのコミットを巻き込まない。
    // インデックスと作業ツリーは変わらない（reset --soft と同じ）
    git(root, ['update-ref', '-m', 'docs-publish: push に失敗したコミットを取り消す', `refs/heads/${branch}`, commit.before, commit.mine]);
    // 公開対象がステージされたまま残る。対象のパスだけを外し、他人がステージした変更は残す
    git(root, ['reset', '-q', '--', ...rels]);
    return 'コミットを取り消した（ファイルは作業ツリーに残っている）';
  } catch (e) {
    return `コミットの取り消しにも失敗した（${gitErrorText(e)}）。未 push のコミットが残っている`;
  }
}

/**
 * origin の先行分を取り込む（fast-forward のみ）。
 *
 * Why not: 取り込まずに push へ進まない。別のセッションや人が先に push していると push は必ず拒否され、
 * 子セッションには fetch も pull も許していないので、人が pull するまで公開が塞がる。
 * 引数はここで組み立てる（子に `git fetch` を許すと `--upload-pack=<コマンド>` まで通る）。
 * fast-forward できない（作業ツリーの変更と重なる）ときは、何も変えずに止める。
 */
function syncWithOrigin(root, branch) {
  try {
    git(root, ['fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  } catch (e) {
    // 通信できないだけなら、手元の origin の位置で続ける（push が失敗すれば、そこで分かる）
    process.stderr.write(`[docs-publish] origin を取得できない: ${gitErrorText(e)}\n`);
    return;
  }
  const behind = git(root, ['rev-list', '--count', `HEAD..refs/remotes/origin/${branch}`]);
  const ahead = git(root, ['rev-list', '--count', `refs/remotes/origin/${branch}..HEAD`]);
  if (behind === '0' || ahead !== '0') return; // 未 push のコミットがある場合は、呼び出し元の検査が止める
  try {
    git(root, ['merge', '-q', '--ff-only', `refs/remotes/origin/${branch}`]);
  } catch (e) {
    fail(`origin が ${behind} 件先行しているが、取り込めない（${gitErrorText(e)}）。人が docsRoot で pull する必要がある`);
  }
}

function main(argv) {
  const [root, messageFile, ...rels] = argv;
  if (!root || !messageFile || rels.length === 0) {
    fail('使い方: docs-publish.cjs <docsRoot> <コミットメッセージのファイル> <相対パス>...');
  }
  let top;
  try {
    top = git(root, ['rev-parse', '--show-toplevel']);
  } catch (e) {
    fail(`docsRoot が git リポジトリでない: ${root}（${e instanceof Error ? e.message : String(e)}）`);
  }
  if (fs.realpathSync(top) !== fs.realpathSync(root)) fail(`docsRoot が git リポジトリのルートでない: ${root}`);
  let message = '';
  try {
    message = fs.readFileSync(messageFile, 'utf8');
  } catch (e) {
    fail(`コミットメッセージのファイルを読めない: ${messageFile}（${e instanceof Error ? e.message : String(e)}）`);
  }
  if (message.trim().length === 0) fail('コミットメッセージが空');
  for (const rel of rels) assertPublishable(root, rel);

  // push は HEAD までの全コミットを送る。未 push のコミットが既にあると、ここで検査していない内容まで公開される
  const branch = currentBranch(root);
  syncWithOrigin(root, branch);
  let ahead = '';
  try {
    ahead = git(root, ['rev-list', '--count', `refs/remotes/origin/${branch}..HEAD`]);
  } catch (e) {
    fail(`origin/${branch} が無いため、未 push のコミットの有無を確かめられない（${e instanceof Error ? e.message : String(e)}）`);
  }
  if (ahead !== '0') fail(`未 push のコミットが ${ahead} 件ある。検査していない内容を公開しないよう、公開を止めた`);

  const commit = { before: git(root, ['rev-parse', 'HEAD']), mine: '' };
  try {
    // `--` より後ろはパスとして扱われる。commit にもパスを渡し、他人がステージした変更を巻き込まない
    git(root, ['add', '--', ...rels]);
    git(root, ['commit', '-q', '-F', messageFile, '--', ...rels]);
    commit.mine = git(root, ['rev-parse', 'HEAD']);
  } catch (e) {
    fail(`git の実行に失敗した: ${gitErrorText(e)}`);
  }
  try {
    git(root, ['push', '-q', 'origin', 'HEAD']);
  } catch (e) {
    const undone = undoOwnCommit(root, branch, commit, rels);
    fail(`push に失敗した: ${gitErrorText(e)}。${undone}`);
  }

  let origin = '';
  try {
    origin = git(root, ['remote', 'get-url', 'origin']);
  } catch (e) {
    process.stderr.write(`[docs-publish] origin の URL を取得できない: ${e instanceof Error ? e.message : String(e)}\n`);
  }
  for (const rel of rels) {
    const url = toBlobUrl(origin, branch, rel);
    // ローカルの絶対パスは出さない。公開 issue に書かれると、利用者名とディレクトリ構成が外へ出る
    process.stdout.write(url ? `${url}\n` : `${rel}（URL 未確定: origin が GitHub でない）\n`);
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { toBlobUrl, undoOwnCommit, validateRelPath };
