// Scanner Center (server side): SANE on Linux (scanimage), WIA on Windows (PowerShell), a watched scan folder, page assembly into PDF/TIFF/JPG/PNG
// and OCR. Hardware access is only possible on the machine that runs the server; other PCs use the browser upload or the scan folder.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import express from 'express';
import { PDFDocument } from 'pdf-lib';
import type { ChatContext } from '../chat.ts';
import { ocrImage, tiffToPng } from './extract.ts';
import { kickQueue } from './jobs.ts';
import { createDocument, createFolder, getFolder, getSettings, hashFile, mimeOf, normalizeArabic, putBlob, q, tmpDir, type Emp } from './store.ts';

const run = (cmd: string, args: string[], timeout = 120_000) =>
  new Promise<{ code: number; out: Buffer; err: string }>((resolve) => execFile(cmd, args, { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout, windowsHide: true },
    (e, out, err) => resolve({ code: e ? ((e as any).code === 'ENOENT' ? 127 : 1) : 0, out: out as Buffer, err: String(err ?? '') })));
const isWin = process.platform === 'win32';

export async function listDevices() {
  if (isWin) {
    const ps = `Add-Type -AssemblyName System.Runtime.InteropServices; $m = New-Object -ComObject WIA.DeviceManager; $m.DeviceInfos | Where-Object { $_.Type -eq 1 } | ForEach-Object { $_.DeviceID + '|' + $_.Properties.Item('Name').Value }`;
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 30_000);
    return { driver: 'wia', available: r.code === 0, devices: r.out.toString('utf8').split(/\r?\n/).filter(Boolean).map((l) => ({ id: l.split('|')[0], name: l.split('|')[1] ?? l })), error: r.code ? 'WIA غير متاح' : '' };
  }
  const r = await run('scanimage', ['-L'], 30_000);
  if (r.code === 127) return { driver: 'sane', available: false, devices: [], error: 'SANE (scanimage) غير مثبت على جهاز الخادم' };
  const devices = [...r.out.toString('utf8').matchAll(/device `([^']+)' is a (.+)/g)].map((m) => ({ id: m[1], name: m[2] }));
  return { driver: 'sane', available: true, devices, error: devices.length ? '' : 'لم يتم العثور على اسكنر متصل' };
}
export interface ScanOptions { device: string; dpi: number; mode: 'color' | 'gray' | 'bw'; source: 'flatbed' | 'adf' | 'duplex' }
async function scanOne(o: ScanOptions): Promise<Buffer[]> {
  const dpi = [75, 100, 150, 200, 300, 400, 600].includes(o.dpi) ? o.dpi : 200;
  if (isWin) {
    const out = path.join(tmpDir(), `wia-${crypto.randomUUID()}.png`); const intent = o.mode === 'color' ? 1 : o.mode === 'gray' ? 2 : 4;
    const ps = `$d=(New-Object -ComObject WIA.DeviceManager).DeviceInfos | Where-Object {$_.DeviceID -eq '${o.device.replace(/'/g, "''")}'} | Select-Object -First 1; $dev=$d.Connect(); $it=$dev.Items.Item(1);
      foreach($n in @(@(6146,${intent}),@(6147,${dpi}),@(6148,${dpi}))){ try{$it.Properties.Item($n[0]).Value=$n[1]}catch{} }
      $img=$it.Transfer('{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}'); $img.SaveFile('${out.replace(/'/g, "''")}')`;
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    if (r.code || !fs.existsSync(out)) throw new Error(`فشل المسح (WIA): ${r.err.slice(0, 160)}`);
    const b = fs.readFileSync(out); fs.rmSync(out, { force: true }); return [b];
  }
  const src = o.source === 'flatbed' ? 'Flatbed' : 'ADF';
  const args = ['-d', o.device, '--format=png', `--resolution=${dpi}`, `--mode=${o.mode === 'color' ? 'Color' : o.mode === 'gray' ? 'Gray' : 'Lineart'}`, `--source=${src}`];
  const r = await run('scanimage', args);
  if (r.code || !r.out.length) throw new Error(`فشل المسح (SANE): ${r.err.slice(0, 160)}`);
  return [r.out];
}

interface ScanSession { id: string; uid: string; pages: string[]; dir: string }
const sessions = new Map<string, ScanSession>();
const sdir = (id: string) => { const d = path.join(tmpDir(), `scan-${id}`); fs.mkdirSync(d, { recursive: true }); return d; };
const isImage = (b: Buffer) => (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d) || (b[0] === 0x42 && b[1] === 0x4d);

/** Builds one multi-page PDF (JPEG/PNG pages embedded as they are; TIFF/BMP are converted to PNG first). */
export async function pagesToPdf(pages: Buffer[]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (let b of pages) {
    if ((b[0] === 0x49 || b[0] === 0x4d) && (b[2] === 0x2a || b[3] === 0x2a)) b = tiffToPng(b);
    const img = b[0] === 0xff ? await pdf.embedJpg(b) : await pdf.embedPng(b);
    const page = pdf.addPage([img.width * 72 / 200, img.height * 72 / 200]); page.drawImage(img, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
  }
  return Buffer.from(await pdf.save());
}
/** Heuristic blank-page detector for PNG/JPEG pages is done in the browser (canvas); the server only guards the page count. */

export function registerScannerRoutes(app: Express, ctx: ChatContext, h: {
  emp: (r: Request) => Emp; audit: (r: Request, a: string, t: string, id: string, d: string) => unknown; fail: (res: Response, c: number, m: string) => unknown;
  folderFor: (r: Request, res: Response, id: string, w?: boolean) => Promise<{ f: any; s: any } | null>;
  saveUpload: (r: Request, res: Response, buf: Buffer, name: string) => Promise<{ sha: string; size: number } | null>;
}) {
  const { requireAuth, requirePerm } = ctx;
  const ah = (fn: (req: any, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req, res); }); const scan = [requireAuth, requirePerm('archive.scan')];
  const mine = (req: Request, res: Response) => { const s = sessions.get(String(req.params.sid)); if (!s || s.uid !== h.emp(req).uid) { h.fail(res, 404, 'جلسة المسح غير موجودة'); return null; } return s; };

  app.get('/api/dms/scanner/devices', ...scan, ah(async (_req, res) => { res.json({ ...(await listDevices()), os: process.platform, note: 'التحكم المباشر ممكن فقط في الاسكنر المتصل بجهاز الخادم. من أي جهاز آخر استخدم رفع الصور أو مجلد المسح.' }); }));
  app.post('/api/dms/scanner/sessions', ...scan, ah(async (req, res) => { const id = crypto.randomUUID(); sessions.set(id, { id, uid: h.emp(req).uid, pages: [], dir: sdir(id) }); res.json({ sessionId: id }); }));
  app.post('/api/dms/scanner/sessions/:sid/scan', ...scan, ah(async (req, res) => {
    const s = mine(req, res); if (!s) return; const b = req.body ?? {};
    const o: ScanOptions = { device: String(b.device || ''), dpi: Number(b.dpi) || 200, mode: ['color', 'gray', 'bw'].includes(b.mode) ? b.mode : 'gray', source: ['flatbed', 'adf', 'duplex'].includes(b.source) ? b.source : 'flatbed' };
    if (!o.device) return h.fail(res, 400, 'اختر الاسكنر');
    try {
      const added: number[] = [];
      for (const img of await scanOne(o)) { const f = path.join(s.dir, `${String(s.pages.length + 1).padStart(4, '0')}-${crypto.randomUUID()}.png`); fs.writeFileSync(f, img); s.pages.push(f); added.push(s.pages.length - 1); }
      h.audit(req, 'scan', 'scanner', s.id, `${o.device} ${o.dpi}dpi ${o.mode} ${o.source}`); res.json({ pages: s.pages.length, added });
    } catch (e: any) { h.fail(res, 502, e.message); }
  }));
  // Pages can also arrive from the browser (file picker, drag & drop, a phone camera, or the user's own scanner software).
  app.post('/api/dms/scanner/sessions/:sid/pages', ...scan, express.raw({ type: () => true, limit: '60mb' }), ah(async (req, res) => {
    const s = mine(req, res); if (!s) return;
    if (!Buffer.isBuffer(req.body) || !isImage(req.body)) return h.fail(res, 400, 'الملف ليس صورة مدعومة (PNG/JPG/TIFF/BMP)');
    const f = path.join(s.dir, `${String(s.pages.length + 1).padStart(4, '0')}-${crypto.randomUUID()}.img`); fs.writeFileSync(f, req.body); s.pages.push(f); res.json({ pages: s.pages.length });
  }));
  app.get('/api/dms/scanner/sessions/:sid/pages/:i', ...scan, ah(async (req, res) => {
    const s = mine(req, res); if (!s) return; const f = s.pages[Number(req.params.i)]; if (!f) return h.fail(res, 404, 'الصفحة غير موجودة');
    let b: Buffer = fs.readFileSync(f); if (b[0] === 0x49 || b[0] === 0x4d) b = tiffToPng(b);
    res.setHeader('Content-Type', b[0] === 0xff ? 'image/jpeg' : b[0] === 0x42 ? 'image/bmp' : 'image/png'); res.setHeader('Cache-Control', 'no-store'); res.end(b);
  }));
  app.put('/api/dms/scanner/sessions/:sid/pages/:i', ...scan, express.raw({ type: () => true, limit: '60mb' }), ah(async (req, res) => { // edited page (rotate / crop / enhance done in the browser)
    const s = mine(req, res); if (!s) return; const i = Number(req.params.i);
    if (!s.pages[i] || !Buffer.isBuffer(req.body) || !isImage(req.body)) return h.fail(res, 400, 'صفحة غير صالحة'); fs.writeFileSync(s.pages[i], req.body); res.json({ ok: true });
  }));
  app.delete('/api/dms/scanner/sessions/:sid/pages/:i', ...scan, ah(async (req, res) => { const s = mine(req, res); if (!s) return; const [f] = s.pages.splice(Number(req.params.i), 1); if (f) fs.rmSync(f, { force: true }); res.json({ pages: s.pages.length }); }));
  app.post('/api/dms/scanner/sessions/:sid/reorder', ...scan, ah(async (req, res) => {
    const s = mine(req, res); if (!s) return; const order: number[] = req.body?.order;
    if (!Array.isArray(order) || order.length !== s.pages.length || new Set(order).size !== order.length || order.some((i) => !Number.isInteger(i) || i < 0 || i >= s.pages.length)) return h.fail(res, 400, 'ترتيب غير صالح');
    s.pages = order.map((i) => s.pages[i]); res.json({ ok: true });
  }));
  app.post('/api/dms/scanner/sessions/:sid/save', ...scan, ah(async (req, res) => {
    const s = mine(req, res); if (!s) return; const b = req.body ?? {};
    if (!s.pages.length) return h.fail(res, 400, 'لا توجد صفحات للحفظ');
    const folder = b.folderId ? await h.folderFor(req, res, b.folderId, true) : null; if (b.folderId && !folder) return;
    const format = ['pdf', 'jpg', 'png', 'tiff'].includes(b.format) ? b.format : 'pdf';
    const base = String(b.name || `مسح ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`).replace(/\.[^.]+$/, '');
    const pages = s.pages.map((f) => fs.readFileSync(f)); const created: any[] = []; let ocrText = '';
    const store = async (buf: Buffer, name: string) => {
      const tmp = path.join(tmpDir(), `scan-${crypto.randomUUID()}`); fs.writeFileSync(tmp, buf); const { sha, size } = await hashFile(tmp); await putBlob(tmp, sha, size, mimeOf(name.split('.').pop()!));
      const d = await createDocument({ folderId: folder?.f.id ?? null, name, sha256: sha, size, emp: h.emp(req), source: 'scan', ministryId: b.ministryId || null });
      let reqId = b.requestId; let citId = b.citizenId; // the screen may send the printed request number / national id instead of internal ids
      if (!reqId && typeof b.requestNumber === 'string' && b.requestNumber.trim()) reqId = (await q<{ id: string }>('SELECT id FROM requests WHERE request_number = $1 LIMIT 1', [b.requestNumber.trim()]))[0]?.id;
      if (!citId && typeof b.nationalId === 'string' && b.nationalId.trim()) citId = (await q<{ id: string }>('SELECT id FROM citizens WHERE national_id = $1 LIMIT 1', [b.nationalId.trim()]))[0]?.id;
      for (const [t, id] of [['citizen', citId], ['request', reqId], ['ministry', b.ministryId]] as const) if (typeof id === 'string' && id) await q(`INSERT INTO dms_links (id, document_id, target_type, target_id, created_by_uid) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [crypto.randomUUID(), d.id, t, id, h.emp(req).uid]);
      created.push(d); return d;
    };
    if (format === 'pdf') await store(await pagesToPdf(pages), `${base}.pdf`);
    else pages.forEach((_, i) => void 0), await Promise.all([]); // image formats: one file per page below
    if (format !== 'pdf') for (const [i, buf] of pages.entries()) { const png = (buf[0] === 0x49 || buf[0] === 0x4d) ? tiffToPng(buf) : buf; await store(format === 'tiff' ? buf : png, `${base}${pages.length > 1 ? `-${i + 1}` : ''}.${format === 'jpg' ? 'jpg' : format === 'tiff' ? 'tif' : 'png'}`); }
    // OCR makes the scan searchable: the text is stored in the archive index (the PDF itself keeps the original page images).
    if (b.ocr !== false && format === 'pdf' && (await getSettings()).ocr_enabled) {
      const doc = created[0];
      try { for (const [i, buf] of pages.entries()) { const t = await ocrImage((buf[0] === 0x49 || buf[0] === 0x4d) ? tiffToPng(buf) : buf); ocrText += t + '\n'; await q(`INSERT INTO dms_pages (document_id, page_no, label, text, norm, source) VALUES ($1,$2,$3,$4,$5,'tesseract') ON CONFLICT (document_id, page_no) DO UPDATE SET text = EXCLUDED.text, norm = EXCLUDED.norm`, [doc.id, i + 1, `صفحة ${i + 1}`, t, normalizeArabic(t)]); }
        await q(`UPDATE dms_documents SET index_status = 'done' WHERE id = $1`, [doc.id]); await q(`DELETE FROM dms_jobs WHERE document_id = $1 AND status = 'queued'`, [doc.id]);
      } catch (e: any) { await q(`UPDATE dms_documents SET index_error = $2 WHERE id = $1`, [doc.id, `OCR: ${String(e.message).slice(0, 200)}`]); }
    }
    kickQueue(); for (const f of s.pages) fs.rmSync(f, { force: true }); sessions.delete(s.id); fs.rmSync(s.dir, { recursive: true, force: true });
    h.audit(req, 'scan-save', 'scanner', created[0]?.id ?? s.id, `${pages.length} صفحة → ${format}`); res.json({ documents: created, pages: pages.length });
  }));
  app.delete('/api/dms/scanner/sessions/:sid', ...scan, ah(async (req, res) => { const s = mine(req, res); if (!s) return; fs.rmSync(s.dir, { recursive: true, force: true }); sessions.delete(s.id); res.json({ ok: true }); }));
  void getFolder; void createFolder;
}
