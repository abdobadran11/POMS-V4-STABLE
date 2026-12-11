import { createCanvas } from '@napi-rs/canvas';

export async function importLetterhead(bytes: Buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, maxImageSize: 24000000, verbosity: 0 });
  try {
    const doc = await task.promise;
    if (doc.numPages !== 1) throw new Error('page count');
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    if (Math.abs(viewport.width - 595.28) > 2 || Math.abs(viewport.height - 841.89) > 2) throw new Error('page size');
    const scaled = page.getViewport({ scale: 2.5 });
    const canvas = createCanvas(Math.ceil(scaled.width), Math.ceil(scaled.height));
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D, viewport: scaled }).promise;
    return canvas.toBuffer('image/jpeg', 92);
  } finally {
    await task.destroy();
  }
}
