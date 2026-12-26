/** unknown 型の catch 値からエラーメッセージ文字列を取得する。 */
export function extractErrorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Unknown error';
}
