import { apiRequest } from './api';

const toBase64 = (buf: ArrayBuffer) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

/** Rows of the first sheet of a spreadsheet / CSV file the employee picked. The file is parsed on the server in an isolated worker, never inside this page (the browser-side reader has known prototype-pollution and ReDoS flaws). */
export async function readSpreadsheetRows(file: File): Promise<Record<string, unknown>[]> {
  const { rows } = await apiRequest<{ rows: Record<string, unknown>[] }>('/api/spreadsheets/rows', { method: 'POST', body: JSON.stringify({ fileName: file.name, contentBase64: toBase64(await file.arrayBuffer()) }) });
  return rows;
}
