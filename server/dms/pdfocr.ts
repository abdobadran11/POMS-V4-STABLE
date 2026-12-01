// OCR for scanned PDFs: pages without a text layer are rendered to images (pdf.js + @napi-rs/canvas), recognised in Arabic + English one page at a time
// (bounded CPU/memory), and a "searchable" copy of the PDF is produced with an invisible, correctly positioned text layer. The original file is never modified.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PDFDocument, setTextRenderingMode, TextRenderingMode, setCharacterSqueeze, beginText, endText, setFontAndSize, setTextMatrix, showText, PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { ocrPage } from './extract.ts';
import { normalizeArabic } from './store.ts';

const require = createRequire(import.meta.url);
export const MAX_OCR_PAGES = Number(process.env.POMS_OCR_MAX_PAGES || 500);
const MAX_RSS = Number(process.env.POMS_DMS_MAX_RSS_MB || 1500) * 1048576;
const RENDER_SCALE = 2; // about 150 dpi for an A4 page: readable by Tesseract, small enough for memory
const FONT_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts', 'DejaVuSans.ttf');

export interface OcrWord { text: string; x0: number; y0: number; x1: number; y1: number }
export interface PageResult { pageNo: number; text: string; words: OcrWord[]; width: number; height: number; scanned: boolean; ocr: boolean }
export interface PdfOcrResult { pages: PageResult[]; scannedPages: number; ocrPages: number; truncated: boolean }

async function openPdf(buf: Buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
}
const pageText = async (page: any) => (await page.getTextContent()).items.map((i: any) => i.str ?? '').join(' ').replace(/\s+/g, ' ').trim();

/** Reads every page: the text layer when it has one, OCR otherwise (pages in the same PDF can be a mix). */
export async function readPdfPages(buf: Buffer, opts: { ocr: boolean; pauseMs?: number; onPage?: (n: number, total: number) => void }): Promise<PdfOcrResult> {
  const { createCanvas } = require('@napi-rs/canvas');
  const doc = await openPdf(buf); const out: PageResult[] = []; let scanned = 0; let ocrDone = 0;
  const total = Math.min(doc.numPages, MAX_OCR_PAGES);
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i); const vp = page.getViewport({ scale: 1 }); const text = await pageText(page);
    const isScanned = text.length < 20;
    let words: OcrWord[] = []; let finalText = text; let ocr = false;
    if (isScanned) scanned++;
    if (isScanned && opts.ocr && ocrDone < MAX_OCR_PAGES) {
      // memory guard: wait (and let the GC run) while the process is above the configured ceiling
      for (let k = 0; k < 20 && process.memoryUsage().rss > MAX_RSS; k++) { (global as any).gc?.(); await new Promise((res) => setTimeout(res, 500)); }
      const v2 = page.getViewport({ scale: RENDER_SCALE }); const canvas = createCanvas(Math.ceil(v2.width), Math.ceil(v2.height)); const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: v2, canvas } as any).promise;
      const r = await ocrPage(canvas.toBuffer('image/png'));
      finalText = r.text.trim(); ocr = true; ocrDone++;
      words = r.words.map((w) => ({ text: w.text, x0: w.x0 / RENDER_SCALE, y0: w.y0 / RENDER_SCALE, x1: w.x1 / RENDER_SCALE, y1: w.y1 / RENDER_SCALE }));
      page.cleanup(); canvas.width = 1; canvas.height = 1; // release the bitmap right away
      if (opts.pauseMs) await new Promise((res) => setTimeout(res, opts.pauseMs));
    }
    out.push({ pageNo: i, text: finalText, words, width: vp.width, height: vp.height, scanned: isScanned, ocr });
    opts.onPage?.(i, total);
  }
  await (doc as any).destroy?.();
  return { pages: out, scannedPages: scanned, ocrPages: ocrDone, truncated: doc.numPages > MAX_OCR_PAGES };
}

/** Copy of the PDF with an invisible text layer (render mode 3) laid over each OCR'd word, so it can be searched and selected in any viewer. */
export async function makeSearchablePdf(original: Buffer, pages: PageResult[]): Promise<Buffer> {
  const pdf = await PDFDocument.load(original, { ignoreEncryption: true }); pdf.registerFontkit(fontkit);
  const font: PDFFont = await pdf.embedFont(fs.readFileSync(FONT_FILE), { subset: true });
  const list = pdf.getPages();
  for (const p of pages) {
    if (!p.ocr || !p.words.length) continue;
    const page = list[p.pageNo - 1]; if (!page) continue;
    const { width: pw, height: ph } = page.getSize(); const sx = pw / p.width; const sy = ph / p.height;
    page.setFont(font); const key: string = (page as any).fontKey; // registers the font in the page resources
    const ops: any[] = [beginText(), setTextRenderingMode(TextRenderingMode.Invisible), setFontAndSize(key, 10)];
    for (const w of p.words) {
      const txt = w.text.replace(/[\u0000-\u001f]/g, '').trim(); if (!txt) continue;
      let glyphWidth = 0; try { glyphWidth = font.widthOfTextAtSize(txt, 10); } catch { continue; } // character the font cannot encode
      const boxW = (w.x1 - w.x0) * sx; const boxH = (w.y1 - w.y0) * sy; if (boxW <= 0 || boxH <= 0 || glyphWidth <= 0) continue;
      const size = Math.max(4, Math.min(boxH * 0.85, 60)); const squeeze = Math.max(10, Math.min(400, (boxW / (glyphWidth * (size / 10))) * 100));
      ops.push(setFontAndSize(key, size), setCharacterSqueeze(squeeze), setTextMatrix(1, 0, 0, 1, w.x0 * sx, ph - w.y1 * sy + boxH * 0.15), showText(font.encodeText(txt)));
    }
    ops.push(endText());
    page.pushOperators(...ops);
  }
  return Buffer.from(await pdf.save());
}
export { normalizeArabic };
