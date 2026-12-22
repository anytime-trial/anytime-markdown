// 品質の催促であり安全ゲートではないため、読み取りや解析に失敗したら何も出さず終了する。
const fs = require('node:fs');
const path = require('node:path');

const RULES_REL_PATH = '.claude/skills/anytime-doc-authoring/references/simplicity.ja.md';
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);
const EXCLUDE = [
  /\/\.claude\/projects\/[^/]+\/memory\//,
  /\/CHANGELOG\.md$/i,
  /\/\.tickets\//,
  /\/node_modules\//,
  /\/scratchpad\//,
];

function isTargetDoc(filePath) {
  if (typeof filePath !== 'string' || filePath === '') return false;
  const p = filePath.replace(/\\/g, '/');
  if (!/\.md$/i.test(p)) return false;
  return !EXCLUDE.some((re) => re.test(p));
}

function isUserUtterance(entry) {
  if (entry.type !== 'user' || entry.isMeta) return false;
  const content = entry.message?.content;
  if (typeof content === 'string') return true;
  return Array.isArray(content) && content.some((c) => c?.type === 'text');
}

/** シェルのコマンド列を単純コマンドごとの語へ分ける。ヒアドキュメントの本文とコメントは捨てる。 */
function splitCommands(source) {
  const commands = [];
  let words = [];
  let word = null;
  const heredocs = [];
  const endWord = () => { if (word !== null) words.push({ text: word }); word = null; };
  const endCommand = () => { endWord(); if (words.length > 0) commands.push(words); words = []; };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      if (source[i + 1] !== '\n') word = (word ?? '') + (source[i + 1] ?? '');
      i += 2;
    } else if (ch === "'" || ch === '"') {
      word = word ?? '';
      i++;
      while (i < source.length && source[i] !== ch) {
        if (ch === '"' && source[i] === '\\') i++;
        word += source[i] ?? '';
        i++;
      }
      i++;
    } else if (ch === '\n') {
      endCommand();
      i++;
      while (heredocs.length > 0) {
        const { delimiter, stripTabs } = heredocs.shift();
        while (i < source.length) {
          const next = source.indexOf('\n', i);
          const end = next === -1 ? source.length : next;
          const text = source.slice(i, end);
          i = end + 1;
          if ((stripTabs ? text.replace(/^\t+/, '') : text) === delimiter) break;
        }
      }
    } else if (ch === '#' && word === null) {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (ch === '<' || ch === '>') {
      const heredoc = /^<<(-?)\s*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([\w.-]+))/.exec(source.slice(i, i + 200));
      endWord();
      if (heredoc && source[i + 2] !== '<') {
        heredocs.push({ delimiter: heredoc[2] ?? heredoc[3] ?? heredoc[4], stripTabs: heredoc[1] === '-' });
        i += heredoc[0].length;
      } else {
        const operator = /^(?:<<<|<|>>|>\||>)/.exec(source.slice(i, i + 3))[0];
        words.push({ operator });
        i += operator.length;
      }
    } else if (/[;&|()]/.test(ch)) {
      // '&>' は出力のリダイレクトなので、コマンドの区切りにしない
      if (ch === '&' && source[i + 1] === '>') endWord();
      else endCommand();
      i++;
    } else if (/\s/.test(ch)) {
      endWord();
      i++;
    } else {
      word = (word ?? '') + ch;
      i++;
    }
  }
  endCommand();
  return commands;
}

/**
 * Bash のコマンド列が書き換える文書を集める。対象は sed -i・出力のリダイレクト・tee だけで、
 * スクリプト（node -e 等）の中での書き込みは分からない。
 * 除外パスを見分けるため、同じコマンド列の中の変数の代入と cd だけは解決する。
 */
function collectBashDocs(command) {
  if (typeof command !== 'string' || !/\.md/i.test(command)) return [];
  const found = [];
  const vars = new Map();
  let dir = '';
  const expand = (text) => text.replace(/\$(?:\{(\w+)\}|(\w+))/g, (raw, braced, bare) => vars.get(braced ?? bare) ?? raw);
  const addDocs = (targets) => {
    for (const target of targets) {
      const isRooted = /^(?:[/~$]|[A-Za-z]:)/.test(target);
      const filePath = dir === '' || isRooted ? target : `${dir.replace(/\/+$/, '')}/${target}`;
      if (isTargetDoc(filePath)) found.push(filePath);
    }
  };
  for (const words of splitCommands(command)) {
    const args = [];
    for (let i = 0; i < words.length; i++) {
      if (words[i].operator === undefined) { args.push(expand(words[i].text)); continue; }
      const target = words[++i]?.text;
      if (target !== undefined && words[i - 1].operator.startsWith('>')) addDocs([expand(target)]);
    }
    for (const arg of args) {
      const assignment = /^(\w+)=(.*)$/s.exec(arg);
      if (!assignment) break;
      vars.set(assignment[1], assignment[2]);
    }
    if (args[0] === 'cd' && args[1]) dir = /^[/~$]/.test(args[1]) || dir === '' ? args[1] : `${dir}/${args[1]}`;
    const sed = args.indexOf('sed');
    if (sed !== -1 && args.slice(sed).some((a) => /^(?:-[nErsuz]*i|--in-place)/.test(a))) addDocs(args.slice(sed + 1));
    const tee = args.indexOf('tee');
    if (tee !== -1) addDocs(args.slice(tee + 1));
  }
  return found;
}

function changedDocsOf(toolUse) {
  if (toolUse?.type !== 'tool_use') return [];
  if (toolUse.name === 'Bash') return collectBashDocs(toolUse.input?.command);
  if (!EDIT_TOOLS.has(toolUse.name)) return [];
  return [toolUse.input?.file_path].filter(isTargetDoc);
}

function collectChangedDocs(lines) {
  const found = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]) continue;
    let entry;
    try { entry = JSON.parse(lines[i]); } catch { continue; }
    if (!entry || typeof entry !== 'object' || entry.isSidechain) continue;
    if (isUserUtterance(entry)) break;
    const content = entry.message?.content;
    if (entry.type !== 'assistant' || !Array.isArray(content)) continue;
    for (const c of content) found.push(...changedDocsOf(c));
  }
  return [...new Set(found.reverse())];
}

function buildReason(files, rulesPath) {
  return [
    'この応答で次の文書を変えた。',
    files.map((f) => `- ${f}`).join('\n'),
    `${rulesPath} に沿って、変えた箇所だけを点検し、当てはまるものを直してから終える。`,
    '点検の結果は応答の最後に 1 行で書く（直した点、または「指摘なし」）。',
  ].join('\n');
}

function decide(input, deps) {
  if (input.stop_hook_active || typeof input.transcript_path !== 'string') return null;
  if (deps.fileSize(input.transcript_path) > 50 * 1024 * 1024) return null;
  const root = deps.projectDir ?? input.cwd;
  if (typeof root !== 'string') return null;
  if (!deps.exists(path.join(root, RULES_REL_PATH))) return null;
  const files = collectChangedDocs(deps.readFile(input.transcript_path).split(/\r?\n/));
  if (files.length === 0) return null;
  return JSON.stringify({ decision: 'block', reason: buildReason(files, RULES_REL_PATH) });
}

module.exports = { RULES_REL_PATH, isTargetDoc, isUserUtterance, collectChangedDocs, buildReason, decide };

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('error', () => { process.exit(0); });
  process.stdin.on('end', () => {
    try {
      const output = decide(JSON.parse(raw), {
        readFile: (filePath) => fs.readFileSync(filePath, 'utf8'),
        fileSize: (filePath) => fs.statSync(filePath).size,
        exists: (filePath) => fs.existsSync(filePath),
        projectDir: process.env.CLAUDE_PROJECT_DIR,
      });
      if (output !== null) process.stdout.write(output);
    } catch (error) {
      // fail-open: 応答は止めず、原因だけを stderr に残す（Claude Code の詳細表示で見える）
      process.stderr.write(`doc-check: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  });
}
