// Print centre unit tests: the document sanitiser (XSS), reference numbers, field replacement, bidi ordering, and the PDF layout engine (pages, page breaks, lists, tables, images, letterheads). No database, no network.
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import {
  FIELD_DEFS, FIELD_KEYS, docFieldKeys, docPlainText, formatReference, paragraphDir, parseReference, replaceFields, sanitizePrintDoc, visualOrder, wordClass, dmy, cairoToday, imageData, LIMITS, type PNode,
} from '../../src/lib/printDoc.ts';
import { BUILT_IN_TEMPLATES } from '../../src/lib/printTemplates.ts';
import { renderPrintPdf, renderTestPage } from '../../server/print/render.ts';

let count = 0; let failed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); count++; console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '—', (e as Error).message); }
};
const p = (...content: PNode[]): PNode => ({ type: 'paragraph', content });
const t = (text: string, marks?: PNode['marks']): PNode => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const doc = (...content: PNode[]): PNode => ({ type: 'doc', content });
const png = (() => { const c = createCanvas(40, 20); const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 40, 20); return `data:image/png;base64,${c.toBuffer('image/png').toString('base64')}`; })();
const bad = (input: unknown, why: string) => { const r = sanitizePrintDoc(input); assert.equal(r.ok, false, why); };

// ------------------------------------------------------------------------------------------------ sanitiser
await test('a normal letter passes and keeps its formatting', () => {
  const r = sanitizePrintDoc(doc({ type: 'heading', attrs: { level: 2, textAlign: 'center' }, content: [t('عنوان', [{ type: 'bold' }])] }, p(t('نص '), t('عريض', [{ type: 'bold' }, { type: 'textStyle', attrs: { fontFamily: 'Cairo', fontSize: '18pt' } }]), { type: 'field', attrs: { key: 'citizen_name' } })));
  assert.ok(r.ok); if (!r.ok) return;
  assert.deepEqual(r.doc.content?.[0].attrs, { level: 2, textAlign: 'center' }); assert.deepEqual(r.fields, ['citizen_name']);
  assert.deepEqual(r.doc.content?.[1].content?.[1].marks, [{ type: 'bold' }, { type: 'textStyle', attrs: { fontFamily: 'Cairo', fontSize: '18pt' } }]);
});
await test('script / iframe / unknown nodes are refused, never stored as HTML', () => {
  for (const type of ['script', 'iframe', 'html', 'rawHtml', 'embed', 'object', 'codeBlock', 'link', 'horizontalRule']) bad(doc({ type, content: [t('x')] }), type);
  bad(doc(p({ type: 'script', attrs: {} } as PNode)), 'inline script');
  bad({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }] }, 'link mark');
  bad({ type: 'paragraph' }, 'not a doc'); bad('<script>alert(1)</script>', 'string'); bad(null, 'null'); bad([], 'array');
});
await test('markup typed as text stays text (it is never parsed)', () => {
  const r = sanitizePrintDoc(doc(p(t('<script>alert(1)</script><img src=x onerror=alert(2)>')))); assert.ok(r.ok);
  if (r.ok) assert.equal(r.doc.content?.[0].content?.[0].text, '<script>alert(1)</script><img src=x onerror=alert(2)>');
});
await test('unknown attributes (style, class, onclick, href) are dropped', () => {
  const r = sanitizePrintDoc(doc({ type: 'paragraph', attrs: { textAlign: 'right', style: 'x', class: 'y', onclick: 'alert(1)', dir: 'auto' }, content: [t('x')] })); assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.doc.content?.[0].attrs, { textAlign: 'right' });
  bad(doc(p(t('x', [{ type: 'textStyle', attrs: { fontFamily: 'Comic Sans; background:url(javascript:1)' } }]))), 'font family injection');
  bad(doc(p(t('x', [{ type: 'textStyle', attrs: { fontSize: '10px; color:red' } }]))), 'font size injection'); bad(doc(p(t('x', [{ type: 'textStyle', attrs: { fontSize: '500pt' } }]))), 'font size range');
  const a = sanitizePrintDoc(doc({ type: 'paragraph', attrs: { textAlign: 'javascript' }, content: [t('x')] })); assert.ok(a.ok); if (a.ok) assert.equal(a.doc.content?.[0].attrs, undefined);
});
await test('images: only real PNG / JPEG data, size and count limited, no svg, no http, no javascript', () => {
  assert.ok(sanitizePrintDoc(doc({ type: 'image', attrs: { src: png, width: 200 } })).ok);
  bad(doc({ type: 'image', attrs: { src: 'https://example.com/a.png' } }), 'http'); bad(doc({ type: 'image', attrs: { src: 'javascript:alert(1)' } }), 'js');
  bad(doc({ type: 'image', attrs: { src: `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)/>').toString('base64')}` } }), 'svg');
  bad(doc({ type: 'image', attrs: { src: `data:image/png;base64,${Buffer.from('<html>not a png</html>').toString('base64')}` } }), 'declared png, real html');
  bad(doc({ type: 'image', attrs: { src: `data:image/jpeg;base64,${png.split(',')[1]}` } }), 'declared jpeg, real png');
  bad(doc({ type: 'image', attrs: { src: `data:image/png;base64,${'A'.repeat(2_200_000)}` } }), 'too large');
  assert.equal(imageData('data:image/png;base64,@@@@'), null);
  bad(doc(...Array.from({ length: LIMITS.maxImages + 1 }, () => ({ type: 'image', attrs: { src: png } }))), 'too many images');
});
await test('limits: depth, node count, text length, table size', () => {
  let nested: PNode = p(t('x')); for (let i = 0; i < 20; i++) nested = { type: 'bulletList', content: [{ type: 'listItem', content: [nested] }] };
  bad(doc(nested), 'depth');
  bad(doc(...Array.from({ length: LIMITS.maxNodes + 5 }, () => p())), 'nodes');
  bad(doc(p(t('a'.repeat(LIMITS.maxChars + 1)))), 'text');
  bad(doc({ type: 'table', content: Array.from({ length: 50 }, () => ({ type: 'tableRow', content: Array.from({ length: 50 }, () => ({ type: 'tableCell', content: [p()] })) })) }), 'cells');
});
await test('structure: a table cell may not hold a table row, a list item may not hold text directly, an unknown field key is refused; blocks nested in items and cells are accepted (the editor makes them)', () => {
  bad(doc({ type: 'table', content: [{ type: 'paragraph' }] }), 'table of paragraphs'); bad(doc({ type: 'bulletList', content: [{ type: 'text', text: 'x' }] }), 'list of text');
  bad(doc(p({ type: 'field', attrs: { key: 'password' } })), 'unknown field'); bad(doc({ type: 'bulletList', content: [] }), 'empty list');
  assert.ok(sanitizePrintDoc(doc({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('x')), { type: 'pageBreak' }, { type: 'image', attrs: { src: png } }, { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('y'))] }] }] }] }] })).ok);
  bad(doc({ type: 'tableCell', content: [p()] }), 'a cell outside a row'); bad(doc({ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'tableRow' }] }] }), 'a row inside a list item');
  assert.ok(sanitizePrintDoc(doc({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('أ'))] }, { type: 'tableCell', attrs: { colwidth: [120] }, content: [p()] }] }] })).ok);
});
await test('control characters and bidi overrides are removed from text', () => {
  const r = sanitizePrintDoc(doc(p(t('a\u0000b‮c⁦d‏e')))); assert.ok(r.ok); if (r.ok) assert.equal(r.doc.content?.[0].content?.[0].text, 'abcde');
  bad(doc(p(t('‮'))), 'only a control character leaves an empty text node');
});
await test('every built-in template is valid and uses only known fields', () => {
  assert.ok(BUILT_IN_TEMPLATES.length >= 4); for (const tpl of BUILT_IN_TEMPLATES) { const r = sanitizePrintDoc(tpl.content); assert.ok(r.ok, `${tpl.name}: ${r.ok ? '' : r.error}`); if (r.ok) for (const k of r.fields) assert.ok(FIELD_KEYS.includes(k), k); }
  assert.deepEqual(BUILT_IN_TEMPLATES.map((x) => x.name).sort(), ['إفادة', 'خطاب رسمي', 'شهادة', 'مذكرة'].sort());
});

// ------------------------------------------------------------------------------------------------ numbering and dates
await test('reference numbers: format, parse, padding, overflow of the counter', () => {
  assert.equal(formatReference(2026, 1), 'PR-2026-000001'); assert.equal(formatReference(2026, 123456), 'PR-2026-123456'); assert.equal(formatReference(2027, 1234567), 'PR-2027-1234567');
  assert.deepEqual(parseReference('PR-2026-000042'), { year: 2026, n: 42 }); assert.equal(parseReference('PR-26-1'), null); assert.equal(parseReference('XX-2026-000001'), null); assert.equal(parseReference('PR-2026-000001 '), null);
  const seen = new Set(Array.from({ length: 5000 }, (_, i) => formatReference(2026, i + 1))); assert.equal(seen.size, 5000);
});
await test('dates are written dd/mm/yyyy and the day is the Cairo day', () => {
  assert.equal(dmy('2026-12-14'), '14/12/2026'); assert.equal(dmy('2026-12-14T10:00:00Z'), '14/12/2026'); assert.equal(dmy('x'), 'x');
  assert.equal(cairoToday(new Date('2026-12-13T22:30:00Z')), '2026-12-14'); assert.equal(cairoToday(new Date('2026-12-13T21:30:00Z')), '2026-12-13');
});

// ------------------------------------------------------------------------------------------------ fields
await test('fields are replaced by their values, keep the badge formatting, and missing ones are reported', () => {
  const d = doc(p(t('السيد '), { type: 'field', attrs: { key: 'citizen_name' }, marks: [{ type: 'bold' }] }, t(' رقم '), { type: 'field', attrs: { key: 'request_number' } }));
  const a = replaceFields(d, { citizen_name: 'منى علي' }); assert.deepEqual(a.missing, ['request_number']);
  assert.deepEqual(a.doc.content?.[0].content?.[1], { type: 'text', text: 'منى علي', marks: [{ type: 'bold' }] });
  assert.equal(a.doc.content?.[0].content?.[3].type, 'field', 'a missing field stays a badge unless a blank is given');
  const b = replaceFields(d, { citizen_name: ' x ', request_number: 'REQ-1' }); assert.deepEqual(b.missing, []); assert.equal(docPlainText(b.doc), 'السيد x رقم REQ-1');
  const c = replaceFields(d, {}, '........'); assert.deepEqual(c.missing, ['citizen_name', 'request_number']); assert.equal(docPlainText(c.doc), 'السيد ........ رقم ........');
  assert.equal(JSON.stringify(d).includes('منى'), false, 'the source document is not changed');
  const e = replaceFields(doc(p({ type: 'field', attrs: { key: 'date' } })), { date: '<b>x</b>‮' }); assert.equal(docPlainText(e.doc), '<b>x</b>');
});
await test('field keys of a document, and every field has an Arabic label and a group', () => {
  assert.deepEqual(docFieldKeys(doc(p({ type: 'field', attrs: { key: 'date' } }, { type: 'field', attrs: { key: 'date' } }, { type: 'field', attrs: { key: 'reference' } }))), ['date', 'reference']);
  for (const f of FIELD_DEFS) { assert.ok(/[؀-ۿ]/.test(f.label) && f.group, f.key); }
  for (const must of ['citizen_name', 'national_id', 'ministry_name', 'file_number', 'date', 'employee_name']) assert.ok(FIELD_KEYS.includes(must), must);
});

// ------------------------------------------------------------------------------------------------ bidi
await test('paragraph direction follows the first strong letter; numbers and punctuation alone are right-to-left by default', () => {
  assert.equal(paragraphDir('مرحبا Hello'), 'rtl'); assert.equal(paragraphDir('Hello مرحبا'), 'ltr'); assert.equal(paragraphDir('١٢٣ ... مرحبا'), 'rtl'); assert.equal(paragraphDir('123 - 456'), 'rtl'); assert.equal(paragraphDir(''), 'rtl');
});
await test('visual order of a line: Arabic runs right-to-left, a Latin / number run keeps its own order', () => {
  const w = (s: string) => ({ s, cls: wordClass(s) });
  const rtl = visualOrder(['السيد', 'John', 'Smith', 'المحترم'].map(w), 'rtl').map((x) => x.s); assert.deepEqual(rtl, ['المحترم', 'John', 'Smith', 'السيد']);
  assert.deepEqual(visualOrder(['Dear', 'السيد', 'المحترم', 'Sir'].map(w), 'ltr').map((x) => x.s), ['Dear', 'المحترم', 'السيد', 'Sir']);
  assert.deepEqual(visualOrder(['رقم', '123', '456', 'بتاريخ'].map(w), 'rtl').map((x) => x.s), ['بتاريخ', '123', '456', 'رقم']);
  assert.deepEqual(visualOrder([], 'rtl'), []); assert.deepEqual(visualOrder([w('واحد')], 'rtl').map((x) => x.s), ['واحد']);
});

// ------------------------------------------------------------------------------------------------ PDF layout
const pages = async (pdf: Buffer) => (await PDFDocument.load(pdf)).getPageCount();
const long = (n: number) => doc(...Array.from({ length: n }, (_, i) => p(t(`الفقرة رقم ${i + 1}: نتشرف بإحالة طلب المواطن إلى سيادتكم للتفضل بالنظر واتخاذ اللازم نحو دراسة الطلب وإفادتنا بما تم في هذا الشأن مع وافر الاحترام والتقدير.`))));
await test('a short letter is one A4 page; a long one flows over several; the text of every page is kept for the archive index', async () => {
  const one = await renderPrintPdf(doc(p(t('Hello مرحبا 123'))), { reference: 'PR-2026-000001' });
  assert.equal(one.pages, 1); assert.equal(await pages(one), 1); assert.ok(one.subarray(0, 5).toString() === '%PDF-'); assert.deepEqual(one.pageTexts, ['Hello مرحبا 123']);
  const many = await renderPrintPdf(long(80), {}); assert.ok(many.pages >= 3, `pages ${many.pages}`); assert.equal(await pages(many), many.pages); assert.equal(many.pageTexts.length, many.pages);
  assert.ok(many.pageTexts[0].includes('الفقرة رقم 1:')); assert.ok(many.pageTexts[many.pages - 1].includes('الفقرة رقم 80:'));
  const all = many.pageTexts.join('\n'); for (let i = 1; i <= 80; i++) assert.ok(all.includes(`الفقرة رقم ${i}:`), `paragraph ${i} lost`);
  const pg = (await PDFDocument.load(many)).getPage(0).getSize(); assert.ok(Math.abs(pg.width - 595.28) < 0.1 && Math.abs(pg.height - 841.89) < 0.1);
});
await test('a manual page break starts a new page; a trailing one adds no empty page', async () => {
  const a = await renderPrintPdf(doc(p(t('أول')), { type: 'pageBreak' }, p(t('ثاني'))), {}); assert.equal(a.pages, 2); assert.deepEqual(a.pageTexts, ['أول', 'ثاني']);
  const b = await renderPrintPdf(doc(p(t('أول')), { type: 'pageBreak' }), {}); assert.equal(b.pages, 1);
});
await test('lists, tables, images, headings, alignments, fonts and sizes all render', async () => {
  const d = doc(
    { type: 'heading', attrs: { level: 1 }, content: [t('عنوان رئيسي')] },
    p(t('نص '), t('عريض', [{ type: 'bold' }]), t(' و'), t('مائل', [{ type: 'italic' }]), t(' و'), t('تحته خط', [{ type: 'underline' }]), t(' و'), t('خط آخر', [{ type: 'textStyle', attrs: { fontFamily: 'PomsDejaVu', fontSize: '20pt' } }])),
    { type: 'paragraph', attrs: { textAlign: 'center' }, content: [t('وسط')] }, { type: 'paragraph', attrs: { textAlign: 'justify' }, content: [t('ضبط '.repeat(120))] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('بند أول')), { type: 'orderedList', content: [{ type: 'listItem', content: [p(t('فرعي'))] }] }] }, { type: 'listItem', content: [p(t('English item'))] }] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [p(t('واحد'))] }, { type: 'listItem', content: [p(t('اثنان'))] }] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('الاسم'))] }, { type: 'tableHeader', content: [p(t('Value'))] }] }, { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('منى'))] }, { type: 'tableCell', content: [p(t('١٢٣ and 456'))] }] }] },
    { type: 'image', attrs: { src: png, width: 160 } }, p(t('خاتمة')), p(),
  );
  const s = sanitizePrintDoc(d); assert.ok(s.ok);
  const out = await renderPrintPdf(s.ok ? s.doc : d, { reference: 'PR-2026-000002' }); assert.ok(out.pages >= 1);
  const text = out.pageTexts.join('\n'); for (const piece of ['عنوان رئيسي', 'بند أول', 'English item', 'الاسم', 'منى', 'خاتمة']) assert.ok(text.includes(piece), piece);
});
await test('blocks nested in a list item or a table cell (image, table, page break, list) are laid out and never crash', async () => {
  const d = doc({ type: 'orderedList', content: [{ type: 'listItem', content: [p(t('بند')), { type: 'image', attrs: { src: png, width: 100 } }, { type: 'pageBreak' }, { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('داخل')), { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('نقطة'))] }] }, { type: 'pageBreak' }] }] }] }] }] });
  const s = sanitizePrintDoc(d); assert.ok(s.ok); const out = await renderPrintPdf(s.ok ? s.doc : d, {}); assert.equal(out.pages, 2); assert.ok(out.pageTexts.join('\n').includes('داخل') && out.pageTexts.join('\n').includes('نقطة'));
});
await test('output depends on the input only (same document, same bytes) and differs when the text differs', async () => {
  const a = await renderPrintPdf(doc(p(t('ثابت'))), { reference: 'PR-2026-000003' }); const b = await renderPrintPdf(doc(p(t('ثابت'))), { reference: 'PR-2026-000003' }); const c = await renderPrintPdf(doc(p(t('مختلف'))), { reference: 'PR-2026-000003' });
  assert.ok(a.equals(b)); assert.ok(!a.equals(c));
});
await test('letterheads: digital header, pre-printed offsets and test page; copy code and preview watermark change the page', async () => {
  const base = doc(p(t('نص الخطاب')));
  const plain = await renderPrintPdf(base, { reference: 'PR-2026-000004' });
  const digital = await renderPrintPdf(base, { reference: 'PR-2026-000004', letterhead: { kind: 'digital', config: { officeName: 'مكتب النائب', subtitle: 'عضو مجلس النواب', color: '#142841' } } });
  const pre0 = await renderPrintPdf(base, { letterhead: { kind: 'preprinted', config: { offsetXmm: 0, offsetYmm: 0 } } }); const pre1 = await renderPrintPdf(base, { letterhead: { kind: 'preprinted', config: { offsetXmm: 8, offsetYmm: 5 } } });
  const copy = await renderPrintPdf(base, { reference: 'PR-2026-000004', copyCode: 'ABCDEF0123456789' }); const prev = await renderPrintPdf(base, { reference: 'PR-2026-000004', watermark: 'معاينة' });
  const set = new Set([plain, digital, pre0, pre1, copy, prev].map((x) => x.toString('base64'))); assert.equal(set.size, 6, 'every variation changes the output');
  const test1 = await renderTestPage({ kind: 'preprinted', config: { offsetXmm: 3, offsetYmm: -2 } }); assert.equal(test1.pages, 1); assert.equal(await pages(test1), 1);
  const test2 = await renderTestPage({ kind: 'preprinted', config: { offsetXmm: 4, offsetYmm: -2 } }); assert.ok(!test1.equals(test2), 'the test page follows the offset');
});
await test('a very long word and thousands of characters do not crash or hang the layout', async () => {
  const t0 = Date.now(); const out = await renderPrintPdf(doc(p(t('ا'.repeat(3000))), p(t('x'.repeat(2000))), long(30)), {}); assert.ok(out.pages >= 2); assert.ok(Date.now() - t0 < 30000, 'too slow');
});

console.log(`\n${count}/${count + failed} passed${failed ? `, ${failed} FAILED` : ''}`);
process.exit(failed ? 1 : 0);
