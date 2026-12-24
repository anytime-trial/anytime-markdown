import * as fs from 'node:fs';
import * as path from 'node:path';

/** 字句上の包含判定。どちらも絶対パスで渡す。`base` 自身も配下として扱う。 */
function contains(base: string, target: string): boolean {
	const rel = path.relative(base, target);
	if (rel === '') return true;
	// Windows で別ドライブ・UNC を指すと relative は絶対パスを返す。
	return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * シンボリックリンクを解決した実体パスを返す。存在しない部分は、存在する最も近い祖先の
 * 実体パスへ字句上で連結する（まだ無いファイルでも、置かれる場所で判定できるようにする）。
 */
function realpathOfExisting(absolutePath: string): string {
	let current = absolutePath;
	const missing: string[] = [];
	for (;;) {
		try {
			return path.join(fs.realpathSync.native(current), ...missing);
		} catch {
			// 存在しない・読めない要素は 1 つ上で解決し直す。ルートまで上がれば必ず解決できる。
			const parent = path.dirname(current);
			if (parent === current) return absolutePath;
			missing.unshift(path.basename(current));
			current = parent;
		}
	}
}

/**
 * `target` を `baseDir` 基準で解決し、`baseDir` の配下（自身を含む）ならその絶対パスを返す。
 * 配下の外、または文字列でない入力は null を返す。
 *
 * 判定は実体パスで行う。配下に置かれたリンクが外を指していれば拒否し、`baseDir` がリンクで
 * 対象が実体パスで届いた場合は通す。返すのは解決前のパスで、呼び出し側はそれを開く。
 */
export function resolveInside(baseDir: string, target: unknown): string | null {
	if (typeof target !== 'string' || target === '') return null;
	const base = path.resolve(baseDir);
	const resolved = path.resolve(base, target);
	return contains(realpathOfExisting(base), realpathOfExisting(resolved)) ? resolved : null;
}

/**
 * 相対パスは先頭のルートを基準に解決し、いずれかのルートの配下ならその絶対パスを返す。
 */
export function resolveInsideAny(roots: readonly string[], target: unknown): string | null {
	if (roots.length === 0 || typeof target !== 'string' || target === '') return null;
	const resolved = path.resolve(roots[0], target);
	return roots.some((root) => resolveInside(root, resolved) !== null) ? resolved : null;
}
