// Text extraction, previews and OCR for the Smart Archive. Everything runs locally and offline; documents are only
// parsed (never executed): no macros, no scripts, no external converters are required.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import { readSpreadsheetSafe } from '../xlsxSafe.ts';
import { normalizeArabic, previewDir, storageRoot } from './store.ts';

const require = createRequire(import.meta.url);
export interface TextPage { label: string; text: string; no?: number; source?: string }
export interface Extracted { pages: TextPage[]; method: string; note?: string; searchablePdf?: Buffer }
export const MAX_ENTRY_BYTES = 80 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 20000;

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp']);
const TEXT_EXT = new Set(['txt', 'md', 'csv', 'rtf', 'json']);
export const kindOf = (ext: string): string =>
  ext === 'pdf' ? 'pdf' : IMAGE_EXT.has(ext) ? 'image' : ['tif', 'tiff'].includes(ext) ? 'tiff' : ['docx'].includes(ext) ? 'docx' : ext === 'doc' ? 'doc'
  : ['xls', 'xlsx', 'ods', 'csv'].includes(ext) ? 'sheet' : ['pptx', 'odp'].includes(ext) ? 'slides' : ext === 'odt' ? 'odt' : TEXT_EXT.has(ext) ? 'text'
  : ext === 'eml' ? 'eml' : ext === 'msg' ? 'msg' : ext === 'zip' ? 'zip' : ['mp3', 'wav', 'm4a'].includes(ext) ? 'audio' : ['mp4', 'avi', 'mkv', 'webm'].includes(ext) ? 'video' : 'other';

// ------------------------------------------------------------------------------------------------ helpers
function decodeText(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  const s = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  return s.includes('�') ? new TextDecoder('windows-1256').decode(buf) : s;
}
const stripXml = (x: string) => x.replace(/<\/(w:p|text:p|text:h|a:p)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
export async function readZip(buf: Buffer): Promise<JSZip> {
  const zip = await JSZip.loadAsync(buf);
  const names = Object.keys(zip.files);
  if (names.length > MAX_ZIP_ENTRIES) throw new Error('الأرشيف المضغوط يحتوي عدد ملفات غير معتاد');
  let total = 0;
  for (const n of names) { const sz = (zip.files[n] as any)._data?.uncompressedSize ?? 0; if (sz > MAX_ENTRY_BYTES) throw new Error('ملف داخل الأرشيف كبير جداً'); total += sz; }
  if (total > 1.5 * 1024 * 1024 * 1024) throw new Error('حجم المحتوى بعد الفك كبير جداً (حماية Zip Bomb)');
  return zip;
}
const zipText = async (zip: JSZip, name: string) => { const f = zip.file(name); if (!f) return ''; const sz = (f as any)._data?.uncompressedSize ?? 0; if (sz > MAX_ENTRY_BYTES) return ''; return f.async('string'); };

/** Safe listing of a ZIP: names are validated (no traversal / absolute paths) and sizes come from the central directory only. */
export async function listZip(buf: Buffer) {
  const zip = await readZip(buf);
  return Object.values(zip.files).map((f) => ({ name: f.name, dir: f.dir, size: (f as any)._data?.uncompressedSize ?? 0,
    unsafe: ((f as any).unsafeOriginalName ?? f.name) !== f.name || /(^|[\\/])\.\.([\\/]|$)|^[\\/]|^[a-zA-Z]:/.test(f.name) }));
}

// ------------------------------------------------------------------------------------------------ PNG/BMP for TIFF
export function encodePng(rgba: Uint8Array, w: number, h: number): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
export function tiffToPng(buf: Buffer): Buffer {
  const UTIF = require('utif');
  const ifds = UTIF.decode(buf);
  if (!ifds.length) throw new Error('TIFF غير صالح');
  UTIF.decodeImage(buf, ifds[0]);
  return encodePng(new Uint8Array(UTIF.toRGBA8(ifds[0])), ifds[0].width, ifds[0].height);
}

// ------------------------------------------------------------------------------------------------ OCR
let ocrWorker: Promise<any> | null = null;
function ocrLangPath(): string {
  const dir = path.join(storageRoot(), 'ocr-lang'); fs.mkdirSync(dir, { recursive: true });
  for (const l of ['ara', 'eng']) {
    const dest = path.join(dir, `${l}.traineddata.gz`);
    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(path.dirname(require.resolve(`@tesseract.js-data/${l}/package.json`)), '4.0.0_best_int', `${l}.traineddata.gz`), dest);
  }
  return dir;
}
// tesseract.js re-THROWS a worker error from inside its message handler unless an errorHandler is given — an uncaught exception that killed the WHOLE server when one uploaded «image» could not be
// read (security finding: any user with archive.upload could stop the system with a corrupt PNG). With the handler the job's promise rejects (the queue marks only that document as failed), and the
// damaged worker is discarded so the next job gets a fresh one.
const ocrOptions = () => ({ langPath: ocrLangPath(), gzip: true, cacheMethod: 'none', errorHandler: (e: unknown) => console.warn(`[POMS-OCR] the image could not be read, that file is skipped: ${String((e as Error)?.message ?? e).slice(0, 160)}`) });
async function getOcrWorker() {
  const { createWorker } = require('tesseract.js');
  ocrWorker ??= createWorker(['ara', 'eng'], 1, ocrOptions());
  return ocrWorker as Promise<any>;
}
async function recognizeSafe(png: Buffer, ...args: unknown[]) {
  const pending = await getOcrWorker();
  try { return await pending.recognize(png, ...args); }
  catch (e) { if (ocrWorker && (await ocrWorker) === pending) ocrWorker = null; void Promise.resolve(pending.terminate()).catch(() => undefined); throw e; }
}
export async function ocrImage(png: Buffer): Promise<string> {
  const { data } = await recognizeSafe(png);
  return String(data.text || '');
}
/** OCR with word boxes (pixel coordinates of the given image), used to build the invisible text layer of a searchable PDF. */
export async function ocrPage(png: Buffer): Promise<{ text: string; words: { text: string; x0: number; y0: number; x1: number; y1: number }[] }> {
  const { data } = await recognizeSafe(png, {}, { blocks: true });
  const words: { text: string; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const b of data.blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) for (const w of l.words ?? []) words.push({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 });
  return { text: String(data.text || ''), words };
}
export async function stopOcr() { if (ocrWorker) { const w = await ocrWorker; ocrWorker = null; await w.terminate(); } }

// ------------------------------------------------------------------------------------------------ extraction
export async function extractText(file: string, ext: string, opts: { ocr: boolean; pauseMs?: number }): Promise<Extracted> {
  const kind = kindOf(ext);
  const buf = fs.readFileSync(file);
  switch (kind) {
    case 'pdf': {
      const { readPdfPages, makeSearchablePdf } = await import('./pdfocr.ts');
      const r = await readPdfPages(buf, { ocr: opts.ocr, pauseMs: opts.pauseMs });
      const pages: TextPage[] = r.pages.map((p) => ({ label: `صفحة ${p.pageNo}`, text: p.text, no: p.pageNo, source: p.ocr ? 'tesseract' : 'pdf.js' }));
      const out: Extracted = { pages, method: r.ocrPages ? 'pdf.js+tesseract' : 'pdf.js' };
      if (r.scannedPages && !opts.ocr) out.note = 'يحتوي صفحات ممسوحة ضوئياً بلا نص. OCR معطل في الإعدادات.';
      else if (r.truncated) out.note = `تمت معالجة أول ${r.ocrPages} صفحة ممسوحة فقط (حد الأمان).`;
      else if (r.ocrPages) out.note = `تم التعرف على نص ${r.ocrPages} صفحة ممسوحة بالـ OCR.`;
      if (r.ocrPages) out.searchablePdf = await makeSearchablePdf(buf, r.pages);
      return out;
    }
    case 'docx': { const m = require('mammoth'); return { pages: [{ label: 'المستند', text: (await m.extractRawText({ buffer: buf })).value }], method: 'mammoth' }; }
    case 'doc': { const WE = require('word-extractor'); const d = await new WE().extract(file); return { pages: [{ label: 'المستند', text: d.getBody() }], method: 'word-extractor' }; }
    case 'sheet': {
      // untrusted upload: parsed in an isolated worker with limits (see xlsxSafe.ts)
      const r = await readSpreadsheetSafe('sheetsCsv', buf, { type: 'buffer', sheetRows: 20000 }, { sep: ' | ' }) as { sheets: { name: string; csv: string }[] };
      return { pages: r.sheets.map((sh) => ({ label: `ورقة: ${sh.name}`, text: sh.csv })), method: 'sheetjs' };
    }
    case 'slides': {
      const zip = await readZip(buf);
      if (ext === 'odp') return { pages: (await zipText(zip, 'content.xml')).split(/<draw:page /).slice(1).map((s, i) => ({ label: `شريحة ${i + 1}`, text: stripXml(s) })), method: 'odf' };
      const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
      const pages: TextPage[] = [];
      for (const [i, n] of slides.entries()) pages.push({ label: `شريحة ${i + 1}`, text: stripXml((await zipText(zip, n)).replace(/<\/a:t>/g, '</a:t> ')) });
      return { pages, method: 'pptx-xml' };
    }
    case 'odt': return { pages: [{ label: 'المستند', text: stripXml(await zipText(await readZip(buf), 'content.xml')) }], method: 'odf' };
    case 'text': {
      let t = decodeText(buf);
      if (ext === 'rtf') t = t.replace(/\\par[d]?/g, '\n').replace(/\\'([0-9a-f]{2})/gi, (_, h) => new TextDecoder('windows-1256').decode(Uint8Array.from([parseInt(h, 16)]))).replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(Number(n) < 0 ? Number(n) + 65536 : Number(n))).replace(/\\[a-z]+-?\d* ?|[{}]/gi, '');
      return { pages: [{ label: 'النص', text: t }], method: 'text' };
    }
    case 'eml': {
      const { simpleParser } = require('mailparser');
      const m = await simpleParser(buf, { skipImageLinks: true });
      const head = `الموضوع: ${m.subject ?? ''}\nمن: ${m.from?.text ?? ''}\nإلى: ${m.to?.text ?? ''}\nالتاريخ: ${m.date?.toISOString() ?? ''}\nمرفقات: ${(m.attachments ?? []).map((a: any) => a.filename).join(', ')}`;
      return { pages: [{ label: 'الرسالة', text: `${head}\n\n${m.text ?? ''}` }], method: 'mailparser' };
    }
    case 'msg': {
      const MsgReader = require('@kenjiuno/msgreader').default;
      const r = new MsgReader(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)).getFileData();
      return { pages: [{ label: 'الرسالة', text: `الموضوع: ${r.subject ?? ''}\nمن: ${r.senderName ?? ''}\n\n${r.body ?? ''}` }], method: 'msgreader' };
    }
    case 'zip': {
      const list = await listZip(buf);
      return { pages: [{ label: 'محتويات الأرشيف', text: list.filter((e) => !e.dir).map((e) => e.name).join('\n') }], method: 'zip-list', note: 'تم فهرسة أسماء الملفات داخل الأرشيف فقط.' };
    }
    case 'image': case 'tiff': {
      if (!opts.ocr) return { pages: [], method: 'none', note: 'OCR معطل في الإعدادات' };
      const png = kind === 'tiff' ? tiffToPng(buf) : buf;
      return { pages: [{ label: 'نص الصورة (OCR)', text: await ocrImage(png) }], method: 'tesseract' };
    }
    default: throw Object.assign(new Error('unsupported'), { unsupported: true });
  }
}

// ------------------------------------------------------------------------------------------------ previews (kept apart from originals)
export type Preview =
  | { kind: 'raw'; mime: string; as: 'pdf' | 'image' | 'audio' | 'video' | 'pptx' }
  | { kind: 'html'; html: string } | { kind: 'text'; text: string } | { kind: 'png'; cache: string }
  | { kind: 'sheets'; sheets: { name: string; rows: string[][]; truncated: boolean }[] } | { kind: 'slides'; slides: TextPage[] }
  | { kind: 'zip'; entries: { name: string; size: number; dir: boolean; unsafe: boolean }[] } | { kind: 'none'; reason: string };
const SAFE_HTML = (h: string) => h.replace(/<(script|style|iframe|object|embed|link|meta)[\s\S]*?(<\/\1>|\/?>)/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1=$2#$2');
export async function buildPreview(file: string, ext: string, sha: string, mime: string): Promise<Preview> {
  const kind = kindOf(ext);
  if (kind === 'pdf') return { kind: 'raw', mime, as: 'pdf' };
  if (ext === 'pptx') return { kind: 'raw', mime, as: 'pptx' }; // rendered in the browser from the original file (design, images, layout); text fallback if that fails
  if (kind === 'image') return { kind: 'raw', mime, as: 'image' };
  if (kind === 'audio') return { kind: 'raw', mime, as: 'audio' };
  if (kind === 'video') return ['mp4', 'webm', 'mkv'].includes(ext) ? { kind: 'raw', mime: ext === 'mkv' ? 'video/x-matroska' : mime, as: 'video' } : { kind: 'none', reason: 'المتصفح لا يشغّل هذه الصيغة مباشرة. نزّل الملف لتشغيله.' };
  const cache = path.join(previewDir(), `${sha}.${kind === 'tiff' ? 'png' : 'json'}`);
  if (fs.existsSync(cache)) return kind === 'tiff' ? { kind: 'png', cache } : JSON.parse(fs.readFileSync(cache, 'utf8'));
  const buf = fs.readFileSync(file);
  let out: Preview;
  if (kind === 'tiff') { fs.writeFileSync(cache, tiffToPng(buf)); return { kind: 'png', cache }; }
  if (kind === 'docx') {
    const m = require('mammoth');
    out = { kind: 'html', html: SAFE_HTML((await m.convertToHtml({ buffer: buf })).value) };
  } else if (kind === 'sheet') {
    const r = await readSpreadsheetSafe('sheetsRows', buf, { type: 'buffer', sheetRows: 301 }) as { sheets: { name: string; rows: string[][] }[] };
    out = { kind: 'sheets', sheets: r.sheets.map((sh) => ({ name: sh.name, rows: sh.rows.slice(0, 300).map((row) => row.slice(0, 40)), truncated: sh.rows.length > 300 })) };
  } else if (kind === 'slides') {
    out = { kind: 'slides', slides: (await extractText(file, ext, { ocr: false })).pages };
  } else if (kind === 'zip') {
    out = { kind: 'zip', entries: await listZip(buf) };
  } else if (['doc', 'odt', 'text', 'eml', 'msg'].includes(kind)) {
    out = { kind: 'text', text: (await extractText(file, ext, { ocr: false })).pages.map((p) => p.text).join('\n\n').slice(0, 400_000) };
  } else out = { kind: 'none', reason: 'المعاينة غير متاحة لهذه الصيغة. الملف محفوظ ويمكن تنزيله.' };
  fs.writeFileSync(cache, JSON.stringify(out));
  return out;
}
export { normalizeArabic };
