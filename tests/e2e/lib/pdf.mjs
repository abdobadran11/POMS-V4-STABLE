// Test helper: opens a PDF with pdfjs (as the archive does) and draws a page to PNG, so a test can look at what a person would see: size, blank or not, where ink is, and (through the repo's OCR) what it says.
import { createCanvas } from '@napi-rs/canvas';
export async function openPdf(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise;
  return doc;
}
export async function pagePng(doc, n = 1, scale = 1.5) {
  const page = await doc.getPage(n); const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  return canvas;
}
/** Bounding box (in 0..1 of the page) and amount of dark pixels of a rendered page. */
export function ink(canvas, { x0 = 0, y0 = 0, x1 = 1, y1 = 1 } = {}) {
  const w = canvas.width, h = canvas.height; const ctx = canvas.getContext('2d');
  const sx = Math.floor(w * x0), sy = Math.floor(h * y0), sw = Math.max(1, Math.floor(w * (x1 - x0))), sh = Math.max(1, Math.floor(h * (y1 - y0)));
  const data = ctx.getImageData(sx, sy, sw, sh).data; let n = 0, minX = sw, minY = sh, maxX = -1, maxY = -1;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const i = (y * sw + x) * 4; if (data[i] + data[i + 1] + data[i + 2] < 600) { n++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; } }
  return { dark: n, box: n ? { left: (sx + minX) / w, top: (sy + minY) / h, right: (sx + maxX) / w, bottom: (sy + maxY) / h } : null };
}
