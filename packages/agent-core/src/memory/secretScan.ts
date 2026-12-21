// memory/secretScan.ts — 記憶（memory/・log.md）へ書く本文から秘密情報を見つける。
//
// handoff/redact.ts と分けている理由: redact は「伏せ過ぎても害が無い」ので取りこぼし防止を優先し、
// `authorization configuration` のような文章も伏せる。こちらは書き込みを拒否するので、
// 同じパターンを使うと普通の文章が書けなくなる。値の形まで確かめられるものだけを対象にする。

export interface SecretFinding {
  /** 種類。値そのものは決して含めない（拒否理由やログへ出すため）。 */
  readonly label: string;
  /** 1 始まりの行番号。 */
  readonly line: number;
}

interface SecretPattern {
  readonly label: string;
  readonly re: RegExp;
  /** 一致した文字列を追加で確かめる。省略時は一致だけで検出とする。 */
  readonly accept?: (match: RegExpMatchArray) => boolean;
}

const HAS_DIGIT = /\d/;
const SECRET_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY/;
/** 変数参照・伏せ字・置き場所の案内など、値そのものではないもの。 */
const PLACEHOLDER = /(?:^(?:[$<{*…%[(]|process\.env|x+$|\.{3}))|REDACTED/i;
/** `TOKEN_PATH=/home/me/token1.json` のような置き場所の案内。拒否の理由で勧めている書き方なので通す。 */
const LOCATION_NAME = /_(?:PATH|FILE|DIR)$/;
const NUMERIC = /^[\d._,-]+$/;

/**
 * 乱数から作った値の形か。`test-secret-for-ci` や `true` のような単語だけの値は、
 * 説明用のことが多いため対象外にする（単語だけの本物のパスワードは見逃す）。
 */
const looksGenerated = (value: string): boolean =>
  !NUMERIC.test(value) && (HAS_DIGIT.test(value) || (/[a-z]/.test(value) && /[A-Z]/.test(value)));

const PATTERNS: readonly SecretPattern[] = [
  { label: 'API キー（sk-）', re: /\bsk-[A-Za-z0-9_-]{16,}/g, accept: (m) => HAS_DIGIT.test(m[0]) },
  { label: 'AWS アクセスキー', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'Google API キー', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { label: 'GitHub トークン', re: /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/g },
  { label: 'Slack トークン', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { label: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g },
  { label: '秘密鍵', re: /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----\s*[A-Za-z0-9+/=]{16,}[A-Za-z0-9+/=\s]*/g },
  {
    label: 'Bearer トークン',
    re: /\bbearer[ \t]+([A-Za-z0-9._~+/-]{20,})/gi,
    accept: (m) => HAS_DIGIT.test(m[1]),
  },
  {
    label: '秘密の環境変数',
    re: /\b([A-Z][A-Z0-9_]*)=["']?([^\s"'`]{8,})/g,
    accept: (m) =>
      SECRET_NAME.test(m[1]) && !LOCATION_NAME.test(m[1]) && !PLACEHOLDER.test(m[2]) && looksGenerated(m[2]),
  },
];

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line += 1;
  return line;
}

/** 本文に含まれる秘密情報の種類と行番号を返す。無ければ空配列。 */
export function findSecrets(text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const { label, re, accept } of PATTERNS) {
    for (const match of text.matchAll(re)) {
      if (accept && !accept(match)) continue;
      findings.push({ label, line: lineOf(text, match.index) });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

/** findSecrets が見つける文字列を伏せる。検出と伏せ字で対象が食い違わないよう、同じパターンを使う。 */
export function maskSecrets(text: string): string {
  let masked = text;
  for (const { re, accept } of PATTERNS) {
    for (const match of [...masked.matchAll(re)].reverse()) {
      if (accept && !accept(match)) continue;
      masked = `${masked.slice(0, match.index)}[REDACTED]${masked.slice(match.index + match[0].length)}`;
    }
  }
  return masked;
}
