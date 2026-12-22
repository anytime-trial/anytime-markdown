// 品質の催促であり安全ゲートではないため、読み取りや解析に失敗したら何も出さず終了する。
const fs = require('node:fs');
const path = require('node:path');

const RULES_REL_PATH = '.claude/skills/anytime-doc-authoring/references/simplicity.ja.md';
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);
const ASSIGNMENT = /^(\w+)=(.*)$/s;
const DECLARATIONS = new Set(['export', 'local', 'declare', 'readonly']);
const COMMAND_PREFIXES = new Set(['sudo', 'env', 'xargs', 'command', 'exec', 'nohup', 'time', 'if', 'while', 'until', 'then', 'else', 'elif', 'do', '!', '{']);
/** コマンド置換の結果が入る位置の印。 */
const SUBSTITUTION = '$(...)';
const EXCLUDE = [
  /(?:^|\/)\.claude\/projects\/[^/]+\/memory\//,
  /(?:^|\/)CHANGELOG\.md$/i,
  /(?:^|\/)\.tickets\//,
  /(?:^|\/)node_modules\//,
  /(?:^|\/)scratchpad\//,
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

/**
 * シェルのコマンド列を単純コマンドごとの語へ分ける。ヒアドキュメントの本文・コメント・算術式は捨てる。
 * ( ) と $( ) の中身は { scope: [...] } として入れ子で返す（中の cd や代入を外へ漏らさないため）。
 */
function splitCommands(source) {
  const heredocs = [];
  let i = 0;

  const skipHeredocs = () => {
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
  };
  // i は '((' の先頭。閉じていなければ末尾まで捨てる
  const skipArithmetic = () => {
    const end = source.indexOf('))', i);
    i = end === -1 ? source.length : end + 2;
  };

  const parse = (nested) => {
    const commands = [];
    let words = [];
    let word = null;
    const endWord = () => { if (word !== null) words.push({ text: word }); word = null; };
    const endCommand = () => { endWord(); if (words.length > 0) commands.push(words); words = []; };
    // i は '$(' の先頭。展開結果は分からないので、語には印だけを残す
    const readSubstitution = () => {
      i++;
      if (source.startsWith('((', i)) skipArithmetic();
      else { i++; commands.push({ scope: parse(true) }); }
      word = (word ?? '') + SUBSTITUTION;
    };
    const readDoubleQuoted = () => {
      word = word ?? '';
      i++;
      while (i < source.length && source[i] !== '"') {
        if (source.startsWith('$(', i)) { readSubstitution(); continue; }
        if (source[i] === '\\') i++;
        word += source[i] ?? '';
        i++;
      }
      i++;
    };
    const readRedirection = () => {
      const heredoc = /^<<(?!<)(-?)\s*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([\w.-]+))/.exec(source.slice(i, i + 200));
      endWord();
      if (heredoc) {
        heredocs.push({ delimiter: heredoc[2] ?? heredoc[3] ?? heredoc[4], stripTabs: heredoc[1] === '-' });
        i += heredoc[0].length;
        return;
      }
      const operator = /^(?:<<<|<|>>|>\||>)/.exec(source.slice(i, i + 3))[0];
      words.push({ operator });
      i += operator.length;
    };

    while (i < source.length) {
      const ch = source[i];
      if (ch === '\\') {
        if (source[i + 1] !== '\n') word = (word ?? '') + (source[i + 1] ?? '');
        i += 2;
      } else if (ch === "'") {
        const end = source.indexOf("'", i + 1);
        word = (word ?? '') + source.slice(i + 1, end === -1 ? source.length : end);
        i = end === -1 ? source.length : end + 1;
      } else if (ch === '"') {
        readDoubleQuoted();
      } else if (source.startsWith('$(', i)) {
        readSubstitution();
      } else if (ch === '\n') {
        endCommand();
        i++;
        skipHeredocs();
      } else if (ch === '#' && word === null) {
        while (i < source.length && source[i] !== '\n') i++;
      } else if (ch === '<' || ch === '>') {
        readRedirection();
      } else if (source.startsWith('((', i)) {
        endCommand();
        skipArithmetic();
      } else if (ch === '(') {
        endCommand();
        i++;
        commands.push({ scope: parse(true) });
      } else if (ch === ')') {
        endCommand();
        i++;
        if (nested) return commands;
      } else if (/[;&|]/.test(ch)) {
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
  };
  return parse(false);
}

/** 代入と、別のコマンドを起動する語（sudo・xargs・then 等）を飛ばし、実際に動くコマンドを返す。 */
function resolveCommand(args) {
  const exec = args[0] === 'find' ? args.findIndex((a) => /^-(?:exec|ok)(?:dir)?$/.test(a)) : -1;
  let i = exec + 1;
  let prefixed = false;
  while (i < args.length) {
    if (COMMAND_PREFIXES.has(args[i])) prefixed = true;
    else if (!ASSIGNMENT.test(args[i]) && !(prefixed && /^(?:-|\d+$)/.test(args[i]))) break;
    i++;
  }
  return { name: (args[i] ?? '').replace(/^.*\//, ''), operands: args.slice(i + 1) };
}

/** sed -i が書き換えるファイル。-i が無ければ空。 */
function sedTargets(operands) {
  if (!operands.some((a) => /^(?:-[nErsuz]*i|--in-place)/.test(a))) return [];
  const files = [];
  let hasScript = false;
  for (let i = 0; i < operands.length; i++) {
    if (/^(?:-[nErsuz]*[ef]|--expression|--file)$/.test(operands[i])) { hasScript = true; i++; }
    else if (/^--(?:expression|file)=/.test(operands[i])) hasScript = true;
    else if (!operands[i].startsWith('-')) files.push(operands[i]);
  }
  return hasScript ? files : files.slice(1);
}

/**
 * Bash のコマンド列が書き換える文書を集める。対象は sed -i・出力のリダイレクト・tee だけで、
 * スクリプト（node -e 等）の中での書き込みは分からない。
 * 除外パスを見分けるため、同じコマンド列の中の変数の代入と cd だけは解決する。
 */
function collectBashDocs(command) {
  if (typeof command !== 'string' || !/\.md/i.test(command)) return [];
  const found = [];
  const visit = (commands, outerVars, outerDir) => {
    const vars = new Map(outerVars);
    let dir = outerDir;
    const expand = (text) => text.replace(/\$(?:\{(\w+)\}|(\w+))/g, (raw, braced, bare) => vars.get(braced ?? bare) ?? raw);
    const resolvePath = (target) => (dir === '' || /^(?:[/~$]|[A-Za-z]:)/.test(target) ? target : `${dir.replace(/\/+$/, '')}/${target}`);
    const addDocs = (targets) => { found.push(...targets.map(resolvePath).filter(isTargetDoc)); };
    for (const words of commands) {
      if (words.scope) { visit(words.scope, vars, dir); continue; }
      const args = [];
      for (let i = 0; i < words.length; i++) {
        if (words[i].operator === undefined) { args.push(expand(words[i].text)); continue; }
        const target = words[++i]?.text;
        if (target !== undefined && words[i - 1].operator.startsWith('>')) addDocs([expand(target)]);
      }
      for (const arg of DECLARATIONS.has(args[0]) ? args.slice(1) : args) {
        const assignment = ASSIGNMENT.exec(arg);
        if (!assignment) break;
        if (assignment[2].includes(SUBSTITUTION)) vars.delete(assignment[1]);
        else vars.set(assignment[1], assignment[2]);
      }
      const { name, operands } = resolveCommand(args);
      if (name === 'sed') addDocs(sedTargets(operands));
      else if (name === 'tee') addDocs(operands);
      else if (name === 'cd') {
        const to = operands.find((a) => a === '-' || !a.startsWith('-'));
        if (to !== undefined) dir = to === '-' ? '' : resolvePath(to);
      }
    }
  };
  visit(splitCommands(command), new Map(), '');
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
