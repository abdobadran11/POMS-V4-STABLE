// Reads UNTRUSTED spreadsheets (uploaded to the archive, imported into the directory) without exposing the server process to the known flaws of SheetJS 0.18.5
// (npm audit: prototype pollution GHSA-4r6h-8v6p-xvw6, ReDoS GHSA-5pgg-2g8v-p4x9; the fixed versions are not published on npm). Defence in depth, no new dependency:
//   1. the file is inspected BEFORE parsing: a ZIP container must stay within entry / expanded-size limits (zip bombs), and names that target prototypes (`__proto__`, `constructor`, `prototype`) are refused;
//   2. parsing happens in a short-lived worker thread: a hard timeout (the thread is terminated, the server never blocks), a memory ceiling, and `Object.prototype` frozen inside it, so a
//      pollution attempt can neither succeed nor leave a trace in the server's own realm;
//   3. only plain data (strings, numbers, arrays) comes back to the server — never the parsed workbook object.
// Writing spreadsheets (`XLSX.write`) is not affected and stays in-process.
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
export class SpreadsheetRejected extends Error { constructor(message: string, readonly reason: 'too_large' | 'unsafe' | 'timeout' | 'invalid') { super(message); } }

export const LIMITS = { fileBytes: 60 * 1024 * 1024, zipEntries: 2000, expandedBytes: 400 * 1024 * 1024, timeoutMs: 30_000, heapMb: 768 };
const BAD_NAME = /(^|[^A-Za-z0-9_])(__proto__|constructor|prototype)([^A-Za-z0-9_]|$)/i;

/** Rejects hostile containers before any parser sees them. Plain CSV / text / legacy binary files are not ZIP and only get the size check. */
export async function inspectSpreadsheet(buf: Buffer, limits = LIMITS): Promise<void> {
  if (buf.length > limits.fileBytes) throw new SpreadsheetRejected('الملف أكبر من الحد المسموح لجداول البيانات.', 'too_large');
  if (buf.subarray(0, 2).toString('latin1') !== 'PK') return;
  let zip: JSZip; try { zip = await JSZip.loadAsync(buf); } catch { throw new SpreadsheetRejected('ملف الجدول تالف أو ليس بصيغة صالحة.', 'invalid'); }
  const names = Object.keys(zip.files); if (names.length > limits.zipEntries) throw new SpreadsheetRejected('الملف يحتوي عددًا غير معقول من الأجزاء.', 'unsafe');
  let total = 0; for (const n of names) { const size = Number((zip.files[n] as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0); total += size; if (total > limits.expandedBytes) throw new SpreadsheetRejected('حجم الملف بعد فك الضغط أكبر من الحد المسموح (ملف مضغوط بشكل مشبوه).', 'unsafe'); }
  const wbXml = zip.file('xl/workbook.xml'); if (wbXml) { const x = await wbXml.async('string'); if (BAD_NAME.test([...x.matchAll(/\b(?:name|localSheetId|r:id)="([^"]*)"/g)].map((m) => m[1]).join('\n'))) throw new SpreadsheetRejected('أسماء الأوراق أو النطاقات في الملف غير مقبولة.', 'unsafe'); }
}

export type XlsxOp = 'firstSheetJson' | 'sheetsCsv' | 'sheetsRows';
export interface XlsxRead { type: 'buffer' | 'string'; sheetRows?: number; raw?: boolean; cellDates?: boolean }
export type XlsxResult =
  | { op: 'firstSheetJson'; rows: Record<string, unknown>[] }
  | { op: 'sheetsCsv'; sheets: { name: string; csv: string }[] }
  | { op: 'sheetsRows'; sheets: { name: string; rows: string[][] }[] };

// Runs inside the worker. `require` is the worker's own CommonJS loader; the absolute path of the xlsx package is resolved by the parent (works in the dev tree and in the bundled server).
const WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');
Object.freeze(Object.prototype); Object.freeze(Array.prototype);
try {
  const XLSX = require(workerData.xlsxPath); const { op, input, read, sep } = workerData;
  const wb = XLSX.read(read.type === 'string' ? Buffer.from(input).toString('utf8') : Buffer.from(input), { ...read, cellFormula: false, bookVBA: false, cellHTML: false });
  const names = wb.SheetNames.slice(0, 200);
  if (names.some((n) => /^(__proto__|constructor|prototype)$/i.test(n))) throw new Error('unsafe sheet name');
  let out;
  if (op === 'firstSheetJson') out = { op, rows: XLSX.utils.sheet_to_json(wb.Sheets[names[0]], { defval: '', raw: false }) };
  else if (op === 'sheetsCsv') out = { op, sheets: names.map((n) => ({ name: n, csv: XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: sep }) })) };
  else out = { op, sheets: names.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' }).map((r) => r.map((c) => String(c ?? ''))) })) };
  parentPort.postMessage({ ok: true, out: JSON.parse(JSON.stringify(out)) });
} catch (e) { parentPort.postMessage({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
`;

/** Parses `buf` in an isolated worker. `read` mirrors the SheetJS read options we use (sheetRows keeps previews small). */
export async function readSpreadsheetSafe(op: XlsxOp, buf: Buffer, read: XlsxRead = { type: 'buffer' }, opts: { timeoutMs?: number; sep?: string } = {}): Promise<XlsxResult> {
  await inspectSpreadsheet(buf);
  const timeoutMs = opts.timeoutMs ?? LIMITS.timeoutMs;
  return new Promise<XlsxResult>((resolve, reject) => {
    const worker = new Worker(WORKER_CODE, { eval: true, workerData: { xlsxPath: require.resolve('xlsx'), op, input: new Uint8Array(buf), read, sep: opts.sep ?? ',' }, resourceLimits: { maxOldGenerationSizeMb: LIMITS.heapMb, maxYoungGenerationSizeMb: 64 } });
    let done = false; const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); void worker.terminate(); fn(); };
    const timer = setTimeout(() => finish(() => reject(new SpreadsheetRejected('استغرقت قراءة الملف وقتًا أطول من المسموح فأُوقفت.', 'timeout'))), timeoutMs);
    worker.once('message', (m: { ok: boolean; out?: XlsxResult; error?: string }) => finish(() => (m.ok ? resolve(m.out!) : reject(new SpreadsheetRejected(/unsafe/.test(m.error ?? '') ? 'أسماء الأوراق في الملف غير مقبولة.' : 'تعذّرت قراءة الملف (صيغة غير صالحة).', /unsafe/.test(m.error ?? '') ? 'unsafe' : 'invalid')))));
    worker.once('error', (e) => finish(() => reject(new SpreadsheetRejected(/memory|heap/i.test(String(e?.message)) ? 'الملف يحتاج ذاكرة أكبر من المسموح.' : 'تعذّرت قراءة الملف (صيغة غير صالحة).', /memory|heap/i.test(String(e?.message)) ? 'too_large' : 'invalid'))));
    worker.once('exit', (code) => finish(() => reject(new SpreadsheetRejected('توقفت قراءة الملف قبل اكتمالها.', code === 0 ? 'invalid' : 'too_large'))));
  });
}
