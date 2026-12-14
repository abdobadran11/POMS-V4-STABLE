// Print centre: turns a document (ProseMirror JSON, already sanitised and with its fields replaced) into an A4 PDF.
// Same technique as the official letters and the archive's automatic documents (server/directory/letter-pdf.ts, server/archive/pdfKit.ts): every page is drawn with @napi-rs/canvas, which shapes Arabic
// and mixed-direction text, and embedded as one image in an A4 pdf-lib page; no heavy library is added. The layout is a small flow engine: paragraphs (per-paragraph direction, alignment, bold / italic / underline,
// font and size), lists, tables, images, manual page breaks, a digital or pre-printed letterhead, a footer with the reference number, and a plain-text copy of each page for the archive's index.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { ensureLetterFont } from '../directory/letter-pdf.ts';
import { DEFAULT_FONT, DEFAULT_FONT_SIZE, FONT_FAMILIES, PAGE, fieldLabel, imageData, paragraphDir, visualOrder, wordClass, type PMark, type PNode, type WordClass } from '../../src/lib/printDoc.ts';

const require = createRequire(import.meta.url);
type Canvas = import('@napi-rs/canvas').Canvas;
type Ctx = import('@napi-rs/canvas').SKRSContext2D;
type Img = Awaited<ReturnType<typeof import('@napi-rs/canvas').loadImage>>;

export const PX_W = 1190; export const PX_H = 1684; // A4 at 144 dpi: 1 pt = 2 px
const SCALE = 2; const MM = PX_W / PAGE.widthMm; const LINE = 1.7; const INK = '#111111';
const mm = (v: number) => v * MM;

/** Registers the Arabic-capable fonts once: «PomsCairo» (the app's own font, three subsets) and «PomsLetter» (DejaVu Sans, the letters' font). Bold / italic come from the variable font / are synthesised. */
export function ensurePrintFonts() {
  ensureLetterFont();
  const { GlobalFonts } = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  if (GlobalFonts.families.some((f) => f.family === 'PomsCairo')) return;
  const here = path.dirname(fileURLToPath(import.meta.url));
  let ok = 0;
  for (const dir of [path.join(here, '..', 'dms', 'fonts'), path.join(here, 'fonts')]) {
    for (const f of ['cairo-arabic-wght-normal.woff2', 'cairo-latin-wght-normal.woff2', 'cairo-latin-ext-wght-normal.woff2']) if (GlobalFonts.registerFromPath(path.join(dir, f), 'PomsCairo')) ok++;
    if (ok) break;
  }
  if (!ok) throw new Error('تعذر تحميل خط الطباعة');
}
const CANVAS_FAMILY: Record<string, string> = { Cairo: 'PomsCairo', PomsDejaVu: 'PomsLetter' };

// ------------------------------------------------------------------------------------------------ letterhead
export interface PrintLetterhead {
  kind: 'digital' | 'preprinted';
  config: { officeName?: string; subtitle?: string; contact?: string; color?: string; font?: string; offsetXmm?: number; offsetYmm?: number; topExtraMm?: number; bottomExtraMm?: number; showFooter?: boolean };
  logo?: Buffer | null;
  artwork?: Buffer | null;
}
export interface RenderOptions {
  letterhead?: PrintLetterhead | null;
  reference?: string;
  /** printed copy: its code is stamped in the footer; none = «نسخة المكتب» */
  copyCode?: string;
  /** preview: a light diagonal word over every page */
  watermark?: string;
}
export type PdfOut = Buffer & { pageTexts: string[]; pages: number };

// ------------------------------------------------------------------------------------------------ flow model
type Op =
  | { k: 'text'; x: number; y: number; text: string; font: string; color: string; dir: 'rtl' | 'ltr'; ul: number; mk?: boolean }
  | { k: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; lw?: number }
  | { k: 'img'; x: number; y: number; w: number; h: number; img: Img };
/** The unit of pagination: a line of text, a table row, an image, a gap. Coordinates are relative to the item's top-right/left of the content box. */
interface Item { h: number; ops: Op[]; text: string; pageBreak?: boolean; gap?: boolean }
interface Style { font: string; size: number; bold: boolean; italic: boolean; underline: boolean }
interface Tok { text: string; st: Style }
interface Unit { toks: Tok[]; width: number; cls: WordClass }

const shift = (ops: Op[], dx: number, dy: number): Op[] => ops.map((o) => ({ ...o, x: o.x + dx, y: o.y + dy }));
const fontCss = (s: Style) => `${s.italic ? 'italic ' : ''}${s.bold ? 700 : 400} ${s.size * SCALE}px ${CANVAS_FAMILY[s.font] ?? 'PomsCairo'}`;

class Measurer {
  private cache = new Map<string, number>();
  constructor(private ctx: Ctx) {}
  width(text: string, st: Style) {
    const key = `${fontCss(st)}|${text}`; const hit = this.cache.get(key); if (hit !== undefined) return hit;
    this.ctx.font = fontCss(st); const w = this.ctx.measureText(text).width; this.cache.set(key, w); return w;
  }
}

const baseStyle = (font: string, size = DEFAULT_FONT_SIZE): Style => ({ font, size, bold: false, italic: false, underline: false });
function styleOf(base: Style, marks: PMark[] | undefined): Style {
  const s = { ...base };
  for (const m of marks ?? []) {
    if (m.type === 'bold') s.bold = true; else if (m.type === 'italic') s.italic = true; else if (m.type === 'underline') s.underline = true;
    else if (m.type === 'textStyle') {
      const f = m.attrs?.fontFamily; if (typeof f === 'string' && FONT_FAMILIES.some((x) => x.id === f)) s.font = f;
      const sz = typeof m.attrs?.fontSize === 'string' ? /^(\d+)pt$/.exec(m.attrs.fontSize) : null; if (sz) s.size = Number(sz[1]);
    }
  }
  return s;
}

interface LayoutEnv { m: Measurer; font: string; loadImage: (b: Buffer) => Promise<Img>; maxImageH: number }

// ------------------------------------------------------------------------------------------------ paragraphs
interface Run { text: string; st: Style; brk?: boolean }
function runsOf(node: PNode, base: Style): Run[] {
  const out: Run[] = [];
  for (const c of node.content ?? []) {
    if (c.type === 'text') out.push({ text: c.text ?? '', st: styleOf(base, c.marks) });
    else if (c.type === 'field') out.push({ text: `‹${fieldLabel(String(c.attrs?.key ?? ''))}›`, st: styleOf(base, c.marks) });
    else if (c.type === 'hardBreak') out.push({ text: '', st: base, brk: true });
  }
  return out;
}

/** Words of a paragraph. Text split by style stays glued into one unit when there is no space between the pieces (a bold half-word is still one word). */
function unitsOf(runs: Run[], env: LayoutEnv): (Unit | 'br')[] {
  const units: (Unit | 'br')[] = []; let cur: Tok[] = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur.map((t) => t.text).join('');
    units.push({ toks: cur, width: cur.reduce((a, t) => a + env.m.width(t.text, t.st), 0), cls: wordClass(text) }); cur = [];
  };
  for (const r of runs) {
    if (r.brk) { flush(); units.push('br'); continue; }
    for (const piece of r.text.split(/(\s+)/)) {
      if (!piece) continue;
      if (/^\s+$/.test(piece)) flush(); else cur.push({ text: piece, st: r.st });
    }
  }
  flush();
  return units;
}

/** Cuts a word that is wider than the line into pieces that fit (the same rule the letters use). */
function splitWide(u: Unit, width: number, env: LayoutEnv): Unit[] {
  if (u.width <= width) return [u];
  const out: Unit[] = []; let toks: Tok[] = []; let w = 0;
  for (const t of u.toks) for (const ch of Array.from(t.text)) {
    const cw = env.m.width(ch, t.st);
    if (toks.length && w + cw > width) { out.push({ toks, width: w, cls: u.cls }); toks = []; w = 0; }
    const last = toks[toks.length - 1];
    if (last && last.st === t.st) last.text += ch; else toks.push({ text: ch, st: t.st });
    w += cw;
  }
  if (toks.length) out.push({ toks, width: w, cls: u.cls });
  return out;
}

function paragraphItems(node: PNode, width: number, env: LayoutEnv, opts: { base?: Style; marker?: string; markerSide?: 'rtl' | 'ltr' } = {}): Item[] {
  const base = opts.base ?? baseStyle(env.font);
  const heading = node.type === 'heading' ? Number(node.attrs?.level ?? 1) : 0;
  const start = heading ? { ...base, bold: true, size: heading === 1 ? 24 : heading === 2 ? 18 : 15 } : base;
  const runs = runsOf(node, start);
  const plain = runs.map((r) => r.text).join('');
  const dir = paragraphDir(plain);
  const align = (typeof node.attrs?.textAlign === 'string' ? node.attrs.textAlign : '') || (dir === 'rtl' ? 'right' : 'left');
  const units = unitsOf(runs, env);
  const probe = start; const gap = env.m.width(' ', probe);
  const lines: { units: Unit[]; hard: boolean }[] = []; let line: Unit[] = []; let lw = 0;
  const flushLine = (hard: boolean) => { lines.push({ units: line, hard }); line = []; lw = 0; };
  for (const u of units) {
    if (u === 'br') { flushLine(true); continue; }
    for (const piece of splitWide(u, width, env)) {
      const add = line.length ? gap + piece.width : piece.width;
      if (line.length && lw + add > width) flushLine(false);
      lw += line.length ? gap + piece.width : piece.width; line.push(piece);
    }
  }
  if (line.length || !lines.length || lines[lines.length - 1].hard) flushLine(true);

  const items: Item[] = [];
  for (const [li, l] of lines.entries()) {
    const maxSize = Math.max(probe.size, ...l.units.flatMap((u) => u.toks.map((t) => t.st.size)));
    const h = Math.round(maxSize * SCALE * LINE); const baseline = Math.round(h * 0.5 + maxSize * SCALE * 0.36);
    const natural = l.units.reduce((a, u) => a + u.width, 0) + gap * Math.max(0, l.units.length - 1);
    const justify = align === 'justify' && !l.hard && li < lines.length - 1 && l.units.length > 1;
    const gapPx = justify ? (width - l.units.reduce((a, u) => a + u.width, 0)) / (l.units.length - 1) : gap;
    const total = justify ? width : natural;
    const startX = justify || align === 'left' || (align === 'justify' && dir === 'ltr') ? 0 : align === 'center' ? (width - total) / 2 : (align === 'right' || (align === 'justify' && dir === 'rtl')) ? width - total : 0;
    const ops: Op[] = []; let x = startX; let text = '';
    const ordered = visualOrder(l.units.map((u) => ({ ...u })), dir);
    for (const [ui, u] of ordered.entries()) {
      const toks = u.cls === 'rtl' ? [...u.toks].reverse() : u.toks;
      for (const t of toks) {
        const w = env.m.width(t.text, t.st); const tdir = wordClass(t.text) === 'ltr' ? 'ltr' : u.cls === 'ltr' ? 'ltr' : 'rtl';
        ops.push({ k: 'text', x, y: baseline, text: t.text, font: fontCss(t.st), color: INK, dir: tdir, ul: t.st.underline ? Math.max(1, Math.round(t.st.size * SCALE / 12)) : 0 });
        x += w;
      }
      if (ui < ordered.length - 1) x += gapPx;
    }
    text = l.units.map((u) => u.toks.map((t) => t.text).join('')).join(' ');
    if (li === 0 && opts.marker) {
      const mw = env.m.width(opts.marker, start);
      ops.push({ k: 'text', x: opts.markerSide === 'ltr' ? 0 : width - mw, y: baseline, text: opts.marker, font: fontCss(start), color: INK, dir: opts.markerSide === 'ltr' ? 'ltr' : 'rtl', ul: 0, mk: true });
    }
    items.push({ h, ops, text });
  }
  items.push({ h: Math.round(DEFAULT_FONT_SIZE * SCALE * 0.55), ops: [], text: '', gap: true });
  return items;
}

// ------------------------------------------------------------------------------------------------ blocks
const INDENT = 44;
async function blockItems(nodes: PNode[], width: number, env: LayoutEnv): Promise<Item[]> {
  const out: Item[] = [];
  for (const n of nodes) {
    if (n.type === 'paragraph' || n.type === 'heading') out.push(...paragraphItems(n, width, env));
    else if (n.type === 'pageBreak') out.push({ h: 0, ops: [], text: '', pageBreak: true });
    else if (n.type === 'bulletList' || n.type === 'orderedList') out.push(...(await listItems(n, width, env, 0)));
    else if (n.type === 'table') out.push(...(await tableItems(n, width, env)));
    else if (n.type === 'image') out.push(...(await imageItems(n, width, env)));
  }
  return out;
}

async function listItems(list: PNode, width: number, env: LayoutEnv, _depth: number): Promise<Item[]> {
  const out: Item[] = []; let n = typeof list.attrs?.start === 'number' ? list.attrs.start : 1;
  for (const li of list.content ?? []) {
    const marker = list.type === 'bulletList' ? '•' : `${n++}.`;
    const first = (li.content ?? []).find((c) => c.type === 'paragraph');
    const dir = paragraphDir(runsOf(first ?? { type: 'paragraph' }, baseStyle(env.font)).map((r) => r.text).join(''));
    const inner = width - INDENT;
    const kids = li.content ?? [];
    const items: Item[] = []; let placedMarker = false;
    for (const k of kids) {
      if (k.type === 'paragraph' && !placedMarker) { items.push(...paragraphItems(k, inner, env, { marker, markerSide: dir })); placedMarker = true; }
      else items.push(...(await blockItems([k], inner, env)));
    }
    // the content sits in a box `inner` wide: on the left-to-right side it moves right by the indent, the marker of a right-to-left item moves to the real right edge
    for (const it of items) out.push({ ...it, ops: it.ops.map((o) => ({ ...o, x: o.x + (o.k === 'text' && o.mk ? (dir === 'rtl' ? INDENT : 0) : (dir === 'ltr' ? INDENT : 0)) })) });
  }
  return out;
}

async function imageItems(node: PNode, width: number, env: LayoutEnv): Promise<Item[]> {
  const data = imageData(node.attrs?.src); if (!data) return [];
  let img: Img; try { img = await env.loadImage(data.bytes); } catch { return []; }
  const wanted = typeof node.attrs?.width === 'number' ? node.attrs.width * 1.5 : img.width * 1.5;
  let w = Math.min(width, wanted); let h = w * (img.height / img.width);
  if (h > env.maxImageH) { h = env.maxImageH; w = h * (img.width / img.height); }
  return [{ h: Math.round(h) + 12, ops: [{ k: 'img', x: Math.round((width - w) / 2), y: 0, w: Math.round(w), h: Math.round(h), img }], text: '' }];
}

async function tableItems(table: PNode, width: number, env: LayoutEnv): Promise<Item[]> {
  const rows = table.content ?? [];
  const cols = Math.max(1, ...rows.map((r) => (r.content ?? []).reduce((a, c) => a + (Number(c.attrs?.colspan) || 1), 0)));
  const first = (rows[0]?.content ?? []);
  const fixed: number[] = []; let known = 0;
  for (const c of first) { const cw = c.attrs?.colwidth as number[] | undefined; const span = Number(c.attrs?.colspan) || 1; for (let i = 0; i < span; i++) { const v = cw?.[i]; fixed.push(v ?? 0); if (v) known++; } }
  const widthsRaw = Array.from({ length: cols }, (_, i) => fixed[i] || 0);
  const sum = widthsRaw.reduce((a, b) => a + b, 0);
  const colW = known === cols && sum > 0 ? widthsRaw.map((v) => (v / sum) * width) : Array.from({ length: cols }, () => width / cols);
  const PAD = 12; const out: Item[] = [];
  for (const r of rows) {
    let col = 0; const cells: { x: number; w: number; items: Item[]; header: boolean }[] = []; let rowH = 44;
    for (const c of r.content ?? []) {
      const span = Math.min(Number(c.attrs?.colspan) || 1, cols - col); if (span < 1) break;
      const w = colW.slice(col, col + span).reduce((a, b) => a + b, 0);
      const x = width - colW.slice(0, col).reduce((a, b) => a + b, 0) - w; // the first column is the right-hand one (the document is right-to-left)
      const items = await blockItems(c.content ?? [], w - 2 * PAD, env);
      const h = items.reduce((a, i) => a + i.h, 0) + 2 * PAD; rowH = Math.max(rowH, h);
      cells.push({ x, w, items, header: c.type === 'tableHeader' }); col += span;
    }
    const ops: Op[] = []; let text = '';
    for (const c of cells) {
      ops.push({ k: 'rect', x: c.x, y: 0, w: c.w, h: rowH, ...(c.header ? { fill: '#EEF1F6' } : {}), stroke: '#8A94A6', lw: 2 });
      let y = PAD;
      for (const it of c.items) { ops.push(...shift(it.ops.map((o) => (o.k === 'text' && c.header ? { ...o, font: o.font.includes('700') ? o.font : o.font.replace(/^(italic )?400/, '$1700') } : o)), c.x + PAD, y)); y += it.h; if (it.text) text += `${it.text} `; }
      text += '\t';
    }
    out.push({ h: rowH, ops, text: text.trim() });
  }
  out.push({ h: 16, ops: [], text: '', gap: true });
  return out;
}

// ------------------------------------------------------------------------------------------------ pages
interface Page { ops: Op[]; texts: string[] }

function drawOps(ctx: Ctx, ops: Op[], dx: number, dy: number) {
  for (const o of ops) {
    if (o.k === 'text') {
      ctx.font = o.font; ctx.direction = o.dir; ctx.textAlign = 'left'; ctx.fillStyle = o.color;
      ctx.fillText(o.text, o.x + dx, o.y + dy);
      if (o.ul) { const w = ctx.measureText(o.text).width; ctx.fillRect(o.x + dx, o.y + dy + 5, w, o.ul); }
    } else if (o.k === 'rect') {
      if (o.fill) { ctx.fillStyle = o.fill; ctx.fillRect(o.x + dx, o.y + dy, o.w, o.h); }
      if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = o.lw ?? 2; ctx.strokeRect(o.x + dx, o.y + dy, o.w, o.h); }
    } else ctx.drawImage(o.img as never, o.x + dx, o.y + dy, o.w, o.h);
  }
}

const safeColor = (c: unknown, fallback: string) => (typeof c === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c) ? c : fallback);

export async function renderPrintPdf(doc: PNode, opts: RenderOptions = {}): Promise<PdfOut> {
  const { createCanvas, loadImage } = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  ensurePrintFonts();
  const canvas: Canvas = createCanvas(PX_W, PX_H); const ctx = canvas.getContext('2d');
  const lh = opts.letterhead ?? null; const cfg = lh?.config ?? {};
  const pre = lh?.kind === 'preprinted';
  const font = FONT_FAMILIES.some((f) => f.id === cfg.font) ? String(cfg.font) : DEFAULT_FONT;
  const offX = pre ? mm(Math.max(-30, Math.min(30, Number(cfg.offsetXmm) || 0))) : 0; const offY = pre ? mm(Math.max(-30, Math.min(30, Number(cfg.offsetYmm) || 0))) : 0;
  const left = mm(PAGE.marginSideMm); const right = PX_W - mm(PAGE.marginSideMm); const width = right - left;
  const bottomExtra = pre ? mm(Math.max(0, Math.min(60, Number(cfg.bottomExtraMm ?? 15)))) : 0;
  const bottom = PX_H - mm(PAGE.marginBottomMm) - bottomExtra - 30; // 30 px: the footer line
  let headerH = 0;
  if (lh && !pre) headerH = Math.round(mm(18));
  const topFirst = mm(PAGE.marginTopMm) + (pre ? mm(Math.max(0, Math.min(120, Number(cfg.topExtraMm ?? 40)))) : headerH);
  const topNext = mm(PAGE.marginTopMm) - mm(8);
  const env: LayoutEnv = { m: new Measurer(ctx), font, loadImage: (b) => loadImage(b), maxImageH: bottom - topNext - 20 };

  const items = await blockItems(doc.content ?? [], width, env);
  const pages: Page[] = [{ ops: [], texts: [] }]; let y = topFirst;
  const newPage = () => { pages.push({ ops: [], texts: [] }); y = topNext; };
  for (const it of items) {
    if (it.pageBreak) { if (pages[pages.length - 1].ops.length || pages.length > 1 || y > topFirst) newPage(); continue; }
    if (it.gap) { if (y > (pages.length === 1 ? topFirst : topNext)) y += it.h; continue; }
    if (y + it.h > bottom && y > (pages.length === 1 ? topFirst : topNext)) newPage();
    const pg = pages[pages.length - 1];
    pg.ops.push(...shift(it.ops, left, y)); if (it.text) pg.texts.push(it.text); y += it.h;
  }
  // a trailing page break must not leave an empty last page
  while (pages.length > 1 && !pages[pages.length - 1].ops.length) pages.pop();

  let background: Img | null = null;
  if (lh?.artwork && !pre) { try { background = await loadImage(lh.artwork); } catch { background = null; } }
  let logo: Img | null = null;
  if (lh?.logo && !pre) { try { logo = await loadImage(lh.logo); } catch { logo = null; } }

  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setCreationDate(new Date(0)); pdf.setModificationDate(new Date(0));
  for (const [i, pg] of pages.entries()) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, PX_W, PX_H);
    if (background) ctx.drawImage(background as never, 0, 0, PX_W, PX_H);
    if (lh && !pre && i === 0) drawDigitalHeader(ctx, lh, logo, font);
    drawOps(ctx, pg.ops, offX, offY);
    // footer: reference and page on the line, copy code under it
    const showFooter = !pre || cfg.showFooter !== false;
    if (showFooter) {
      ctx.fillStyle = '#555555'; ctx.direction = 'rtl'; ctx.textAlign = 'center';
      ctx.font = `20px ${CANVAS_FAMILY[font] ?? 'PomsCairo'}`;
      const refLine = [opts.reference, pages.length > 1 || opts.reference ? `صفحة ${i + 1} من ${pages.length}` : ''].filter(Boolean).join('  ·  ');
      if (refLine) ctx.fillText(refLine, PX_W / 2 + offX, PX_H - mm(PAGE.marginBottomMm) + 4 + offY);
      ctx.font = `17px ${CANVAS_FAMILY[font] ?? 'PomsCairo'}`;
      ctx.fillText(opts.copyCode ? `كود النسخة: ${opts.copyCode}` : opts.reference ? 'نسخة المكتب' : '', PX_W / 2 + offX, PX_H - mm(PAGE.marginBottomMm) + 30 + offY);
    }
    if (opts.watermark) {
      ctx.save(); ctx.translate(PX_W / 2, PX_H / 2); ctx.rotate(-Math.PI / 6); ctx.fillStyle = 'rgba(120,130,150,0.16)'; ctx.textAlign = 'center'; ctx.direction = 'rtl';
      ctx.font = `bold 190px ${CANVAS_FAMILY[font] ?? 'PomsCairo'}`; ctx.fillText(opts.watermark, 0, 60); ctx.restore();
    }
    const image = await pdf.embedJpg(canvas.toBuffer('image/jpeg', 90));
    pdf.addPage([595.28, 841.89]).drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  const bytes = Buffer.from(await pdf.save({ useObjectStreams: false }));
  return Object.assign(bytes, { pageTexts: pages.map((p) => p.texts.join('\n')), pages: pages.length });
}

function drawDigitalHeader(ctx: Ctx, lh: PrintLetterhead, logo: Img | null, font: string) {
  const color = safeColor(lh.config.color, '#142841'); const fam = CANVAS_FAMILY[font] ?? 'PomsCairo';
  const top = mm(12); const right = PX_W - mm(PAGE.marginSideMm); const leftX = mm(PAGE.marginSideMm);
  let textRight = right;
  if (logo) {
    const h = mm(22); const w = Math.min(mm(40), h * (logo.width / logo.height)); const hh = w / (logo.width / logo.height);
    ctx.drawImage(logo as never, right - w, top + (mm(22) - hh) / 2, w, hh); textRight = right - w - mm(4);
  }
  const mid = (leftX + textRight) / 2;
  ctx.fillStyle = color; ctx.direction = 'rtl'; ctx.textAlign = 'center';
  ctx.font = `bold 40px ${fam}`; ctx.fillText(lh.config.officeName ?? '', mid, top + 44);
  if (lh.config.subtitle) { ctx.font = `24px ${fam}`; ctx.fillText(lh.config.subtitle, mid, top + 82); }
  if (lh.config.contact) { ctx.font = `19px ${fam}`; ctx.fillStyle = '#444444'; ctx.fillText(lh.config.contact, mid, top + 112); }
  ctx.fillStyle = color; ctx.fillRect(leftX, top + mm(25), right - leftX, 3);
}

/** A sheet to print on the pre-printed paper: a ruler in millimetres, the box where the text will go and the current offsets, to compare with the printed letterhead. */
export async function renderTestPage(lh: PrintLetterhead): Promise<PdfOut> {
  const { createCanvas } = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  ensurePrintFonts();
  const canvas = createCanvas(PX_W, PX_H); const ctx = canvas.getContext('2d');
  const cfg = lh.config; const ox = Number(cfg.offsetXmm) || 0; const oy = Number(cfg.offsetYmm) || 0;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PX_W, PX_H);
  ctx.strokeStyle = '#999'; ctx.fillStyle = '#555'; ctx.lineWidth = 1; ctx.font = '16px PomsCairo'; ctx.direction = 'ltr'; ctx.textAlign = 'center';
  for (let v = 0; v <= 210; v += 10) { const x = v * MM; const len = v % 50 === 0 ? 30 : 16; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, len); ctx.stroke(); if (v % 50 === 0 && v) ctx.fillText(String(v), x, len + 18); }
  for (let v = 0; v <= 297; v += 10) { const y = v * MM; const len = v % 50 === 0 ? 30 : 16; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(len, y); ctx.stroke(); if (v % 50 === 0 && v) { ctx.textAlign = 'left'; ctx.fillText(String(v), len + 4, y + 5); ctx.textAlign = 'center'; } }
  const top = mm(PAGE.marginTopMm) + mm(Math.max(0, Number(cfg.topExtraMm ?? 40))) + mm(oy); const lx = mm(PAGE.marginSideMm) + mm(ox);
  const bot = PX_H - mm(PAGE.marginBottomMm) - mm(Math.max(0, Number(cfg.bottomExtraMm ?? 15))) + mm(oy);
  ctx.strokeStyle = '#1F6FB2'; ctx.lineWidth = 3; ctx.setLineDash([14, 8]); ctx.strokeRect(lx, top, PX_W - 2 * mm(PAGE.marginSideMm), bot - top); ctx.setLineDash([]);
  ctx.beginPath(); ctx.moveTo(lx - 20, top); ctx.lineTo(lx + 20, top); ctx.moveTo(lx, top - 20); ctx.lineTo(lx, top + 20); ctx.stroke();
  ctx.fillStyle = '#111'; ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.font = 'bold 44px PomsCairo';
  ctx.fillText('صفحة اختبار الورق المطبوع مسبقًا', PX_W / 2, mm(50));
  ctx.font = '28px PomsCairo';
  const lines = [`الإزاحة الأفقية: ${ox} مم · الإزاحة الرأسية: ${oy} مم`, `مسافة بداية النص من أعلى الورقة الأولى: ${Number(cfg.topExtraMm ?? 40)} مم · من أسفل الصفحة: ${Number(cfg.bottomExtraMm ?? 15)} مم`, 'اطبع هذه الصفحة على الورق المطبوع نفسه (من غير تكبير أو تصغير: «الحجم الفعلي»).', 'المستطيل المنقّط الأزرق هو المكان الذي سيُكتب فيه الخطاب. إن لمس الشعار أو الحاشية المطبوعة فغيّر الأرقام ثم أعد الطباعة.', 'الأرقام على الحافة بالمليمتر: تأكد أن مسطرة الورقة المطبوعة تطابقها.'];
  lines.forEach((t, i) => ctx.fillText(t.length > 70 ? t : t, PX_W / 2, mm(64) + i * 46));
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setCreationDate(new Date(0)); pdf.setModificationDate(new Date(0));
  const image = await pdf.embedJpg(canvas.toBuffer('image/jpeg', 90));
  pdf.addPage([595.28, 841.89]).drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 });
  return Object.assign(Buffer.from(await pdf.save({ useObjectStreams: false })), { pageTexts: ['صفحة اختبار الورق المطبوع مسبقًا'], pages: 1 });
}
