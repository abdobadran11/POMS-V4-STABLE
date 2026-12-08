// Reads a spreadsheet an employee picked in the browser (citizen / ministry import) through the isolated reader (server/xlsxSafe.ts).
// The browser used to parse it itself with SheetJS 0.18.5, whose known flaws (prototype pollution, ReDoS) then ran inside the application page. Untrusted files are now parsed ONLY here,
// in a short-lived worker with limits, and only plain rows go back. Needs the permission of an import it serves; at most two files are parsed at the same time.
import type { Express, Request } from 'express';
import type { ChatContext } from './chat.ts';
import { hasPermission } from './rbac.ts';
import { readSpreadsheetSafe, SpreadsheetRejected } from './xlsxSafe.ts';

const IMPORT_PERMS = ['citizens.create', 'ministries.manage'];
const MAX_BASE64 = 28_000_000; // ~21 MB of file, inside the 30 MB JSON body limit
const MAX_ROWS = 20_000; const MAX_PARALLEL = 2; let busy = 0;

export function registerSpreadsheetRoutes(app: Express, ctx: ChatContext) {
  app.post('/api/spreadsheets/rows', ctx.requireAuth, ctx.asyncHandler(async (req, res) => {
    const emp = (req as Request & { employee: { role: string; permissions: string[]; status?: string } }).employee;
    if (!IMPORT_PERMS.some((p) => hasPermission(emp, p))) { res.status(403).json({ error: 'لا تملك صلاحية استيراد الملفات.' }); return; }
    const name = String(req.body?.fileName ?? '').slice(0, 200); const b64 = String(req.body?.contentBase64 ?? '');
    if (!/\.(xlsx|xlsm|xls|csv)$/i.test(name)) { res.status(400).json({ error: 'نوع الملف غير مدعوم. استخدم xlsx أو xls أو csv.' }); return; }
    if (!b64 || b64.length > MAX_BASE64) { res.status(400).json({ error: 'الملف فارغ أو أكبر من الحد المسموح.' }); return; }
    if (busy >= MAX_PARALLEL) { res.status(429).json({ error: 'يجري تحليل ملفات أخرى الآن. أعد المحاولة بعد لحظات.' }); return; }
    busy++;
    try {
      const buf = Buffer.from(b64, 'base64'); const csv = /\.csv$/i.test(name);
      const r = await readSpreadsheetSafe('firstSheetJson', csv ? Buffer.from(buf.toString('utf8').replace(/^﻿/, '')) : buf, csv ? { type: 'string', raw: true } : { type: 'buffer', cellDates: false });
      res.json({ rows: (r as { rows: Record<string, unknown>[] }).rows.slice(0, MAX_ROWS) });
    } catch (e) {
      if (e instanceof SpreadsheetRejected) { res.status(422).json({ error: e.message, reason: e.reason }); return; }
      throw e;
    } finally { busy--; }
  }));
}
