import * as path from 'node:path';

/**
 * `target` を `baseDir` 基準で解決し、`baseDir` の配下（自身を含む）ならその絶対パスを返す。
 * 配下の外、または文字列でない入力は null を返す。
 *
 * 判定は字句上のもので、シンボリックリンクの先は追わない。配下にリンクを置けるのは
 * そのディレクトリの持ち主だけで、外から届くパス文字列の検証という目的には足りるため。
 */
export function resolveInside(baseDir: string, target: unknown): string | null {
	if (typeof target !== 'string' || target === '') return null;
	const base = path.resolve(baseDir);
	const resolved = path.resolve(base, target);
	const rel = path.relative(base, resolved);
	if (rel === '') return resolved;
	// Windows で別ドライブを指すと relative は絶対パスを返す。
	if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
	return resolved;
}

/**
 * 相対パスは先頭のルートを基準に解決し、いずれかのルートの配下ならその絶対パスを返す。
 */
export function resolveInsideAny(roots: readonly string[], target: unknown): string | null {
	if (roots.length === 0 || typeof target !== 'string' || target === '') return null;
	const resolved = path.resolve(roots[0], target);
	return roots.some((root) => resolveInside(root, resolved) !== null) ? resolved : null;
}
