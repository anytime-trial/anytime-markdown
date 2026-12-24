import * as path from 'node:path';

/**
 * トレース対象にする npm スクリプト名。`test` / `e2e` / `coverage` と、その派生（`test:unit` 等）。
 *
 * 派生部分は英数字と `_ : . -` に限る。package.json は信頼していないリポジトリのものでもあり得るため、
 * シェルに解釈される文字（空白・`;`・`$`・引用符など）を含む名前は CodeLens にも出さず、実行もしない。
 */
const TRACE_SCRIPT_RE = /^(test|e2e|coverage)([:.-][\w:.-]+)?$/;

export function isTraceableScriptName(name: string): boolean {
	return TRACE_SCRIPT_RE.test(name);
}

/**
 * タスクへ渡すパスに含められない文字。
 *
 * - `'` と `"`: タスクの「強い引用」は値を引用符で挟むだけで、値の中の引用符を逃がさない。
 *   含まれていると引用が閉じ、残りがシェルに解釈される。
 * - `${`: VS Code が引数・作業ディレクトリ・環境変数をタスク変数として展開する。
 * - 制御文字: 改行でコマンド行が分かれる。
 */
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH_RE = /['"\u0000-\u001f]|\$\{/;

/** 実行内容。引数は 1 要素が 1 引数で、引用は呼び出し側（タスク）が担う。 */
export interface TraceInvocation {
	readonly cwd: string;
	readonly command: string;
	readonly args: readonly string[];
	readonly env: Readonly<Record<string, string>>;
}

export type TraceInvocationResult =
	| { readonly kind: 'ok'; readonly invocation: TraceInvocation }
	| { readonly kind: 'error'; readonly reason: 'missing-file' | 'invalid-script' | 'unsafe-path' };

export interface TraceInvocationInput {
	readonly wsRoot: string;
	readonly traceDir: string;
	/** CodeLens が渡すファイルパス。コマンドパレット等からは渡らないため unknown で受ける。 */
	readonly filePath: unknown;
	/** 文字列なら npm スクリプト名、それ以外（行番号）なら jest のテストファイル実行。 */
	readonly target: unknown;
}

const TRACE_NODE_OPTIONS = '--require @anytime-markdown/trace-agent-node';

export function buildTraceInvocation(input: TraceInvocationInput): TraceInvocationResult {
	const { wsRoot, traceDir, filePath, target } = input;
	if (typeof filePath !== 'string' || filePath === '') {
		return { kind: 'error', reason: 'missing-file' };
	}
	if (UNSAFE_PATH_RE.test(traceDir)) {
		return { kind: 'error', reason: 'unsafe-path' };
	}
	const env = { TRACE_OUTPUT_DIR: traceDir, NODE_OPTIONS: TRACE_NODE_OPTIONS };

	if (typeof target === 'string') {
		if (!isTraceableScriptName(target)) {
			return { kind: 'error', reason: 'invalid-script' };
		}
		const cwd = path.dirname(filePath);
		if (UNSAFE_PATH_RE.test(cwd)) {
			return { kind: 'error', reason: 'unsafe-path' };
		}
		return { kind: 'ok', invocation: { cwd, command: 'npm', args: ['run', target], env } };
	}

	const relPath = path.relative(wsRoot, filePath).split(path.sep).join('/');
	if (UNSAFE_PATH_RE.test(relPath) || UNSAFE_PATH_RE.test(wsRoot)) {
		return { kind: 'error', reason: 'unsafe-path' };
	}
	// jest は位置引数を正規表現として読む。`[id]` などを含むパスでも対象のファイルだけを
	// 実行するよう、--runTestsByPath でパスとして渡す。
	return {
		kind: 'ok',
		invocation: { cwd: wsRoot, command: 'npx', args: ['jest', '--runTestsByPath', relPath, '--maxWorkers=1'], env },
	};
}
