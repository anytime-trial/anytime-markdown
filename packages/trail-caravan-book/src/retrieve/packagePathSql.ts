/**
 * パッケージ名を、ファイルパスの前方一致（`packages/<pkg>/`）の条件にする。
 *
 * レビュー指摘はパッケージの列を持たず、所属はパスでしか分からない。バグ修正の package 列
 * （コミット件名の scope 由来）と同じ名前で絞れるよう、モノレポのディレクトリ名に合わせる。
 * パスを持たない指摘は一致しない。LIKE のワイルドカードはエスケープする（名前に `_` を含むため）。
 */
export function packagePathCondition(column: string, pkg: string): { sql: string; params: string[] } {
  // 正規表現でなく split で前後の / を落とす（入力は MCP の引数で、繰り返しのある正規表現を避ける）
  const segment = pkg.split('/').filter((s) => s !== '').join('/').replace(/[\\%_]/g, (c) => `\\${c}`);
  if (segment === '') {
    // 空のまま返すと packages//% になり、黙って 0 件になる（「該当なし」と区別できない）
    throw new Error(`package must name a directory under packages/: ${JSON.stringify(pkg)}`);
  }
  return { sql: `${column} LIKE ? ESCAPE '\\'`, params: [`packages/${segment}/%`] };
}
