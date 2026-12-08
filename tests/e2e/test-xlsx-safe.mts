// Untrusted spreadsheets (security hardening, npm audit: xlsx 0.18.5 prototype pollution + ReDoS, no fixed version on npm): hostile containers are refused BEFORE parsing, parsing runs in an
// isolated worker with a timeout, and every legitimate workbook still reads exactly like a direct SheetJS read. Synthetic files only. node via tsx.
import { createRequire } from 'node:module';
import JSZip from 'jszip';
const require = createRequire(import.meta.url); const XLSX = require('xlsx');
const { readSpreadsheetSafe, inspectSpreadsheet, SpreadsheetRejected, LIMITS } = await import('../../server/xlsxSafe.ts');
const results: boolean[] = []; const check = (n: string, c: boolean, d: unknown = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const rejects = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof SpreadsheetRejected ? e.reason : `other:${(e as Error).message}`; } };
const protoKeys = () => Object.getOwnPropertyNames(Object.prototype).sort().join(',');
const baseline = protoKeys();

const rows = [{ 'الاسم': 'مؤسسة الاختبار', 'الهاتف': '0100000000', 'عدد': 12, 'تاريخ': '2026-12-08' }, { 'الاسم': '=SUM(1,1)', 'الهاتف': '+201000', 'عدد': 3.5, 'تاريخ': '' }];
const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'ورقة1'); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2], [3, 4]]), 'Sheet2');
const xlsxBuf: Buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); const xlsBuf: Buffer = XLSX.write(wb, { type: 'buffer', bookType: 'biff8' });
console.log('--- legitimate files read exactly as before');
const direct = (b: Buffer) => { const w = XLSX.read(b, { type: 'buffer', cellDates: false }); return XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]], { defval: '', raw: false }); };
const viaWorker = async (b: Buffer) => ((await readSpreadsheetSafe('firstSheetJson', b, { type: 'buffer', cellDates: false })) as { rows: unknown[] }).rows;
check('xlsx: first sheet rows from the worker equal a direct SheetJS read (Arabic text, numbers, formula-looking text stays text)', JSON.stringify(await viaWorker(xlsxBuf)) === JSON.stringify(direct(xlsxBuf)) && (await viaWorker(xlsxBuf)).length === 2);
check('legacy .xls (BIFF8) reads the same way', JSON.stringify(await viaWorker(xlsBuf)) === JSON.stringify(direct(xlsBuf)));
const csv = Buffer.from('الاسم,الهاتف\nجهة أ,0100\nجهة ب,0200\n'); const csvRows = ((await readSpreadsheetSafe('firstSheetJson', csv, { type: 'string', raw: true })) as { rows: Record<string, string>[] }).rows;
check('CSV (as the directory import sends it) reads the same way', csvRows.length === 2 && csvRows[0]['الاسم'] === 'جهة أ');
const csvAll = await readSpreadsheetSafe('sheetsCsv', xlsxBuf, { type: 'buffer', sheetRows: 20000 }, { sep: ' | ' }) as { sheets: { name: string; csv: string }[] };
const dw = XLSX.read(xlsxBuf, { type: 'buffer' });
check('archive text extraction: every sheet, same text with the " | " separator', csvAll.sheets.length === 2 && csvAll.sheets.every((s, i) => s.name === dw.SheetNames[i] && s.csv === XLSX.utils.sheet_to_csv(dw.Sheets[s.name], { FS: ' | ' })));
const prev = await readSpreadsheetSafe('sheetsRows', xlsxBuf, { type: 'buffer', sheetRows: 301 }) as { sheets: { name: string; rows: string[][] }[] };
check('archive preview: rows as arrays of strings', prev.sheets[1].rows.length === 3 && prev.sheets[1].rows[1].join(',') === '1,2' && prev.sheets.every((s) => s.rows.every((r) => r.every((c) => typeof c === 'string'))));
check('the server\'s own Object.prototype is untouched by all of it', protoKeys() === baseline);

console.log('--- hostile files');
const mkProto = async (xml: (x: string) => string) => { const z = await JSZip.loadAsync(xlsxBuf); z.file('xl/workbook.xml', xml(await z.file('xl/workbook.xml')!.async('string'))); return z.generateAsync({ type: 'nodebuffer' }); };
const protoSheet = await mkProto((x) => x.replace('name="Sheet2"', 'name="__proto__"'));
const protoName = await mkProto((x) => x.replace('</sheets>', '</sheets><definedNames><definedName name="constructor">Sheet2!$A$1</definedName></definedNames>'));
const ctrl = XLSX.read(protoSheet, { type: 'buffer' });
const sheetjsVersion: string = XLSX.version;
check(`control: the installed SheetJS is 0.20.3 (the fixed release, vendored and checksummed) and reading the hostile workbook in-process leaves the global Object.prototype untouched`, sheetjsVersion === '0.20.3' && protoKeys() === baseline && ({} as Record<string, unknown>).polluted === undefined, [sheetjsVersion]);
// 0.20.3 still lets a sheet NAMED __proto__ replace the prototype of the workbook's own Sheets map (local, not global): that is why the pre-parse refusal below stays in place
check('control: the library itself still mis-handles that sheet name locally (the pre-parse refusal is still needed)', Object.getPrototypeOf(ctrl.Sheets) !== Object.prototype, Object.keys(ctrl.Sheets));
check('a sheet named __proto__ is refused before parsing ("unsafe")', (await rejects(readSpreadsheetSafe('firstSheetJson', protoSheet))) === 'unsafe');
check('a defined name «constructor» is refused before parsing ("unsafe")', (await rejects(readSpreadsheetSafe('firstSheetJson', protoName))) === 'unsafe');
check('…and the server\'s Object.prototype is still untouched', protoKeys() === baseline && ({} as Record<string, unknown>).polluted === undefined);
const big = Buffer.alloc(3 * 1024 * 1024); const bomb = await (async () => { const z = new JSZip(); z.file('xl/workbook.xml', '<workbook/>'); z.file('xl/worksheets/sheet1.xml', big); return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } }); })();
check('a zip bomb (3 MB of zeros stored in a few KB) is refused by the expanded-size limit', bomb.length < 20_000 && (await rejects(inspectSpreadsheet(bomb, { ...LIMITS, expandedBytes: 1024 * 1024 }))) === 'unsafe', bomb.length);
check('…and the real limit is large enough for legitimate big workbooks (400 MB expanded)', LIMITS.expandedBytes >= 400 * 1024 * 1024 && (await rejects(inspectSpreadsheet(xlsxBuf))) === null);
const many = await (async () => { const z = new JSZip(); for (let i = 0; i < 30; i++) z.file(`xl/x${i}.xml`, '<a/>'); return z.generateAsync({ type: 'nodebuffer' }); })();
check('too many parts in one container is refused', (await rejects(inspectSpreadsheet(many, { ...LIMITS, zipEntries: 10 }))) === 'unsafe');
check('an oversized file is refused with a size reason', (await rejects(inspectSpreadsheet(xlsxBuf, { ...LIMITS, fileBytes: 100 }))) === 'too_large');
check('a corrupted container ("PK" but not a zip) is refused cleanly', (await rejects(readSpreadsheetSafe('firstSheetJson', Buffer.from('PK\u0003\u0004garbage')))) === 'invalid');
check('random garbage that is not a spreadsheet does not crash the server (read as text or refused)', await (async () => { const r = await rejects(readSpreadsheetSafe('firstSheetJson', Buffer.from([1, 2, 3, 250, 251, 7]))); return r === null || r === 'invalid'; })());

console.log('--- a parse that takes too long cannot freeze the server');
const hugeWb = XLSX.utils.book_new(); const hugeRows: (string | number)[][] = []; for (let i = 0; i < 200_000; i++) hugeRows.push([`r${i}`, i, 'نص طويل '.repeat(5)]); XLSX.utils.book_append_sheet(hugeWb, XLSX.utils.aoa_to_sheet(hugeRows), 'big');
const hugeBuf: Buffer = XLSX.write(hugeWb, { type: 'buffer', bookType: 'xlsx' });
let maxGap = 0; let last = Date.now(); const tick = setInterval(() => { const n = Date.now(); maxGap = Math.max(maxGap, n - last); last = n; }, 10);
const t0 = Date.now(); const reason = await rejects(readSpreadsheetSafe('firstSheetJson', hugeBuf, { type: 'buffer' }, { timeoutMs: 150 })); const took = Date.now() - t0; clearInterval(tick);
check('with a tiny timeout the parse is stopped ("timeout") close to the deadline', reason === 'timeout' && took < 1500, [reason, took]);
check('…and the event loop stayed responsive meanwhile (parsing is NOT on the server thread: max gap < 250 ms)', maxGap < 250, maxGap);
const okBig = await readSpreadsheetSafe('firstSheetJson', hugeBuf, { type: 'buffer', sheetRows: 1000 }) as { rows: unknown[] };
check('the same big file reads fine with the normal timeout and a row limit (no regression for real use)', okBig.rows.length === 999 || okBig.rows.length === 1000, okBig.rows.length);
check('the server\'s Object.prototype is still untouched at the end', protoKeys() === baseline);
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
