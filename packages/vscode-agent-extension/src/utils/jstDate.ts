const jstFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });

/** YYYY-MM-DD 形式の JST 日付文字列を返す */
export function jstDateString(date: Date = new Date()): string {
  return jstFormat.format(date);
}
