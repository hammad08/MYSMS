/** Cells a spreadsheet would run as a formula (= + - @, tab, return) get a leading quote. */
function cell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/** Starts with a byte order mark, so Excel opens Urdu names correctly. */
export const toCsv = (header: string[], rows: unknown[][]): string => `\uFEFF${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
