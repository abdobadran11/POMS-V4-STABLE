// CSV for spreadsheet programs. A text cell that starts with = + - @ (or a tab / carriage return, also after leading spaces) would be run as a formula when the file is opened,
// so such text gets a leading apostrophe and stays text. Numbers are never touched. Fields with a comma, quote or line break are quoted (RFC 4180).
export const csvText = (v: string): string => (/^[\s]*[=+\-@\t\r]/.test(v) ? `'${v}` : v);
export function csvCell(v: string | number | null): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = csvText(String(v ?? ''));
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (rows: (string | number | null)[][]): string => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
