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
    for (const c of content) {
      if (c?.type !== 'tool_use' || !EDIT_TOOLS.has(c.name)) continue;
      const filePath = c.input?.file_path;
      if (isTargetDoc(filePath)) found.push(filePath);
    }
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
