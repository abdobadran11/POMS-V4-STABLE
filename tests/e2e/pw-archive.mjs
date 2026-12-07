// Smart Archive in REAL Google Chrome (Playwright, channel "chrome"): import of nested/empty folders, search, preview (PDF, PPTX design, media playback),
// printing, responsive layouts, offline operation, JS errors / blank screens.   node pw-archive.mjs <base-url> <screenshots-dir> <state.json> <work-dir>
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core'); const PptxGenJS = require('pptxgenjs');
const [BASE, OUT, STATE, WORK] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = [];
const check = (name, cond, detail = '') => { results.push([name, !!cond]); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail !== '' ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function api(method, p, body, token, raw = false) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest', ...(token ? { Authorization: `Bearer ${token}` } : {}) }; let payload;
  if (Buffer.isBuffer(body)) { headers['Content-Type'] = 'application/octet-stream'; payload = body; } else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers, body: payload }); if (raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
  const t = await res.text(); try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: t }; }
}
const token = (await api('POST', '/api/auth/login', { username: USER, password: PASS })).data.token;
const upload = async (name, buf, folder = 'root') => (await api('POST', `/api/dms/upload?folder=${folder}&name=${encodeURIComponent(name)}`, buf, token)).data?.document;
const waitIdx = async (id, ms = 90000) => { const end = Date.now() + ms; let d; while (Date.now() < end) { d = (await api('GET', `/api/dms/documents/${id}`, undefined, token)).data?.document; if (d && !['pending', 'processing'].includes(d.index_status)) return d; await sleep(400); } return d; };

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true, locale: 'ar-EG' });
const external = []; const errors = []; const consoleErrors = [];
await ctx.route('**/*', (route) => { const u = route.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return route.continue(); external.push(u); return route.abort(); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text().slice(0, 200)); });
const shot = (f) => page.screenshot({ path: path.join(OUT, f) });
const items = () => page.$$eval('[data-testid=dms-item]', (els) => els.map((e) => e.getAttribute('data-name')));
const tab = (name) => page.getByRole('tab', { name, exact: true }).click();

try {
  const ver = browser.version(); const ua = await page.evaluate(() => navigator.userAgent);
  check(`tests run on real Google Chrome (${ver})`, /Chrome/.test(ua) && !/Edg\//.test(ua) && browser.browserType().name() === 'chromium', ua);
  await page.goto(BASE + '/'); await page.evaluate(async ([u, p]) => { await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); }, [USER, PASS]);
  await page.goto(BASE + '/#archive'); await page.reload(); await page.getByRole('tab', { name: 'المستكشف', exact: true }).waitFor({ timeout: 15000 });
  check('archive page renders (no blank screen, tabs visible)', (await page.innerText('body')).length > 100 && (await page.getByRole('tab').count()) >= 5);

  // ---- import a nested tree with empty folders through the real upload engine (the native folder picker cannot be automated: it is replaced by a handle-compatible fake)
  await page.evaluate(() => {
    const file = (name, size, text, mtime) => ({ kind: 'file', name, async getFile() { const parts = []; if (text) parts.push(text); if (size) { const b = new Uint8Array(size); for (let i = 0; i < size; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(size, i + 65536))); parts.push(b); } return new File(parts, name, { lastModified: mtime }); } });
    const dir = (name, kids) => ({ kind: 'directory', name, async *values() { for (const k of kids) yield k; } });
    const m = Date.parse('2023-05-17T08:00:00Z');
    window.showDirectoryPicker = async () => dir('اختبار كروم', [file('ملف عربي.txt', 0, 'نص عربي للاختبار', m), dir('مستوى أول', [dir('مستوى ثان', [dir('مستوى ثالث', [file('عميق.txt', 0, 'عميق جداً', m)])]), file('كبير.bin', 6 * 1024 * 1024 + 7, '', m)]), dir('مجلد فارغ', [dir('فارغ داخل فارغ', [])]), file('Thumbs.db', 0, 'junk', m)]);
  });
  await page.getByRole('button', { name: 'استيراد مجلد' }).first().click(); await page.getByRole('button', { name: 'اختيار مجلد' }).click();
  await page.getByRole('button', { name: 'بدء الاستيراد' }).waitFor({ timeout: 15000 });
  const sum = await page.innerText('dialog[open]'); check('import preview counts files and folders (system file ignored)', /3\s*ملف|٣\s*ملف/.test(sum) && /تم تجاهل 1 ملف/.test(sum) && /(6|٦)\s*مجلد/.test(sum) && /اختبار كروم/.test(sum), sum.slice(0, 160));
  await page.getByRole('button', { name: 'بدء الاستيراد' }).click(); await page.getByRole('button', { name: 'تم', exact: true }).waitFor({ timeout: 90000 });
  const done = await page.innerText('dialog[open]'); check('import finished with 100% and no failures', /100%/.test(done) || /١٠٠%/.test(done));
  await page.getByRole('button', { name: 'تم', exact: true }).click();
  const tree = (await api('GET', '/api/dms/tree', undefined, token)).data.folders; const names = tree.map((f) => f.name);
  check('nested + empty folders created in Chrome import', ['اختبار كروم', 'مستوى أول', 'مستوى ثان', 'مستوى ثالث', 'مجلد فارغ', 'فارغ داخل فارغ'].every((n) => names.includes(n)), names);
  const deepF = tree.find((f) => f.name === 'مستوى ثالث'); const deepDocs = (await api('GET', `/api/dms/browse?folder=${deepF.id}`, undefined, token)).data.documents;
  check('file names and original modified dates preserved', deepDocs[0]?.name === 'عميق.txt' && new Date(deepDocs[0].source_modified_at).toISOString().startsWith('2023-05-17'), deepDocs[0]);
  const bigF = tree.find((f) => f.name === 'مستوى أول'); const bigDoc = (await api('GET', `/api/dms/browse?folder=${bigF.id}`, undefined, token)).data.documents.find((d) => d.name === 'كبير.bin');
  check('6 MB file arrived intact through chunked upload', bigDoc?.size === 6 * 1024 * 1024 + 7 && sha((await api('GET', `/api/dms/documents/${bigDoc.id}/content`, undefined, token, true)).buf) === bigDoc.sha256);

  // ---- search + PDF preview + searchable copy + print (watermark on sensitive document)
  const scanned = (await api('GET', `/api/dms/search?q=${encodeURIComponent('ملف مختلط')}`, undefined, token)).data.results[0];
  await api('PATCH', `/api/dms/documents/${scanned.id}`, { confidentiality: 2 }, token);
  await page.getByRole('tab', { name: 'المستكشف', exact: true }).click(); await settle(page);
  await page.getByLabel('بحث', { exact: true }).fill('Electricity Contract'); await page.waitForFunction(() => document.querySelectorAll('[data-testid=dms-item]').length > 0, null, { timeout: 15000 });
  check('content search in Chrome finds the scanned PDF by its OCR text', (await items()).includes('ملف مختلط.pdf'), await items());
  await page.locator('[data-testid=dms-item][data-name="ملف مختلط.pdf"]').dblclick(); await page.locator('aside[aria-label="معاينة المستند"] iframe').waitFor({ timeout: 15000 });
  check('PDF preview opens inside the app (iframe)', true); await settle(page); await shot('pw-pdf-preview.png');
  check('sensitive document shows a watermark in the viewer', await page.locator('[data-testid=dms-watermark]').count() > 0);
  const pane = page.locator('aside[aria-label="معاينة المستند"]');
  await pane.getByRole('button', { name: 'البيانات' }).click(); check('searchable-PDF download offered for the OCR-ed scan', await pane.getByRole('button', { name: /قابلة للبحث|قابل للبحث/ }).count() > 0);
  await pane.getByRole('button', { name: 'معاينة', exact: true }).click();
  await page.evaluate(() => { window.__html = ''; window.__printed = false; window.open = () => ({ document: { write: (x) => { window.__html += x; }, close() {} }, print() { window.__printed = true; } }); });
  await pane.getByRole('button', { name: 'طباعة' }).click(); await page.waitForFunction(() => window.__printed === true, null, { timeout: 8000 });
  const printed = await page.evaluate(() => window.__html);
  check('printing opens the print view with the document and a watermark', /<iframe/.test(printed) && /موظف|المدير/.test(printed), printed.slice(0, 120));
  const audit = JSON.stringify((await api('GET', '/api/audit-logs?limit=200', undefined, token)).data); check('print is written to the audit log', /print/.test(audit));
  await page.getByRole('button', { name: 'إغلاق المعاينة' }).click(); await page.getByLabel('بحث', { exact: true }).fill('');

  // ---- PowerPoint: real design rendering (shapes + image + text) from the original file
  const px = new PptxGenJS(); px.layout = 'LAYOUT_16x9'; const s1 = px.addSlide(); s1.background = { color: '1F3A6B' }; s1.addText('عرض مشروع الطرق', { x: 0.7, y: 0.6, w: 8, h: 1, fontSize: 36, color: 'FFFFFF', bold: true, rtlMode: true });
  s1.addShape(px.ShapeType.rect, { x: 0.7, y: 2, w: 3, h: 1.4, fill: { color: 'C5A253' } }); s1.addImage({ path: path.join(WORK, 'scan.png'), x: 4.2, y: 2, w: 5, h: 1.9 });
  const pptxBuf = Buffer.from(await px.write({ outputType: 'nodebuffer' }));
  const pd = await upload('عرض تصميم.pptx', pptxBuf); await waitIdx(pd.id);
  await page.getByLabel('بحث', { exact: true }).fill('عرض تصميم'); await page.locator('[data-testid=dms-item][data-name="عرض تصميم.pptx"]').dblclick();
  await page.locator('[data-testid=pptx-render] .pptx-preview-slide-wrapper').first().waitFor({ timeout: 20000 }); await settle(page);
  const pr = await page.evaluate(() => { const r = document.querySelector('[data-testid=pptx-render]'); return { children: r.children.length, text: r.innerText, imgs: r.querySelectorAll('img,canvas,svg').length, html: r.innerHTML.length }; });
  check('PowerPoint design rendered locally (layout, shapes, image, text)', pr.children > 0 && pr.html > 500 && /الطرق/.test(pr.text) && pr.imgs > 0, { ...pr, text: pr.text.slice(0, 50) }); await shot('pw-pptx.png');
  await page.getByRole('button', { name: 'إغلاق المعاينة' }).click(); await page.getByLabel('بحث', { exact: true }).fill('');
  // a multi-slide deck that the design renderer cannot draw must fall back to readable slide text, honestly
  const px2 = new PptxGenJS(); px2.addSlide().addText('Roadmap first slide', { x: 1, y: 1, w: 8, h: 1 }); px2.addSlide().addText('Roadmap second slide', { x: 1, y: 1, w: 8, h: 1 });
  const pd2 = await upload('عرض شرائح متعددة.pptx', Buffer.from(await px2.write({ outputType: 'nodebuffer' }))); await waitIdx(pd2.id);
  await page.getByLabel('بحث', { exact: true }).fill('عرض شرائح'); await page.locator('[data-testid=dms-item][data-name="عرض شرائح متعددة.pptx"]').dblclick();
  check('multi-slide deck: renderer limitation handled with a readable text fallback (slide labels + text)', await page.waitForFunction(() => /شريحة 2/.test(document.querySelector('aside[aria-label="معاينة المستند"]').innerText) && /Roadmap second slide/.test(document.querySelector('aside[aria-label="معاينة المستند"]').innerText), null, { timeout: 15000 }).then(() => true, () => false));
  await page.getByRole('button', { name: 'إغلاق المعاينة' }).click(); await page.getByLabel('بحث', { exact: true }).fill('');

  // ---- formats: real media recorded by Chrome itself + files made with local tools; playback inside the preview
  const rec = await page.evaluate(async () => {
    const out = {}; const ac = new AudioContext(); const mk = (video) => { const dest = ac.createMediaStreamDestination(); const osc = ac.createOscillator(); osc.frequency.value = 440; osc.connect(dest); osc.start(); let tracks = [...dest.stream.getAudioTracks()]; let stop = () => osc.stop();
      if (video) { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const x = c.getContext('2d'); let n = 0; const t = setInterval(() => { x.fillStyle = `hsl(${(n++ * 15) % 360},70%,50%)`; x.fillRect(0, 0, 320, 180); x.fillStyle = '#fff'; x.fillText('POMS ' + n, 20, 90); }, 40); tracks = [...c.captureStream(25).getVideoTracks(), ...tracks]; stop = () => { clearInterval(t); osc.stop(); }; } return { stream: new MediaStream(tracks), stop }; };
    for (const [key, video, type] of [['m4a', false, 'audio/mp4;codecs=mp4a.40.2'], ['mp4', true, 'video/mp4;codecs=avc1.42E01E,mp4a.40.2'], ['mkv', true, 'video/x-matroska;codecs=avc1,opus'], ['webm', true, 'video/webm;codecs=vp8,opus']]) {
      if (!MediaRecorder.isTypeSupported(type)) { out[key] = null; continue; }
      const { stream, stop } = mk(video); const chunks = []; const mr = new MediaRecorder(stream, { mimeType: type }); mr.ondataavailable = (e) => chunks.push(e.data); mr.start(100); await new Promise((r) => setTimeout(r, 1400)); await new Promise((r) => { mr.onstop = r; mr.stop(); }); stop();
      const buf = new Uint8Array(await new Blob(chunks).arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); out[key] = btoa(s);
    } return out; });
  const wav = (() => { const n = 8000 * 2; const b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8000 * 2 * Math.PI * 440) * 12000), 44 + i * 2); return b; })();
  const avi = (() => { const w = 16; const h = 16; const frame = Buffer.alloc(w * h * 3, 0x80); const hdr = (id, size) => { const b = Buffer.alloc(8); b.write(id, 0); b.writeUInt32LE(size, 4); return b; }; const list = (type, ...c) => { const body = Buffer.concat([Buffer.from(type), ...c]); return Buffer.concat([hdr('LIST', body.length), body]); };
    const avih = Buffer.alloc(56); avih.writeUInt32LE(66667, 0); avih.writeUInt32LE(1, 16); avih.writeUInt32LE(1, 24); avih.writeUInt32LE(w, 32); avih.writeUInt32LE(h, 36); const strh = Buffer.alloc(56); strh.write('vids', 0); strh.write('DIB ', 4); strh.writeUInt32LE(1, 20); strh.writeUInt32LE(15, 24); strh.writeUInt32LE(1, 32); const strf = Buffer.alloc(40); strf.writeUInt32LE(40, 0); strf.writeInt32LE(w, 4); strf.writeInt32LE(h, 8); strf.writeUInt16LE(1, 12); strf.writeUInt16LE(24, 14); strf.writeUInt32LE(frame.length, 20);
    const hdrl = list('hdrl', hdr('avih', 56), avih, list('strl', hdr('strh', 56), strh, hdr('strf', 40), strf)); const movi = list('movi', hdr('00db', frame.length), frame); const body = Buffer.concat([Buffer.from('AVI '), hdrl, movi]); return Buffer.concat([hdr('RIFF', body.length), body]); })();
  fs.writeFileSync(path.join(WORK, 'a.txt'), 'seven zip content ' + crypto.randomUUID()); execFileSync('7z', ['a', '-bd', '-bso0', path.join(WORK, 'مستند.7z'), path.join(WORK, 'a.txt')]);
  const rar = Buffer.from('526172211a0701003392b5e50a010506000501018080000cf2b6c1', 'hex'); fs.writeFileSync(path.join(WORK, 'x.rar'), rar); let rarReal = false; try { execFileSync('unrar', ['t', path.join(WORK, 'x.rar')], { stdio: 'ignore' }); rarReal = true; } catch { /* no real RAR sample can be produced here (no rar encoder) */ }
  const md = Buffer.from('# عنوان\n\nفقرة **عريضة** عن مشروع الصرف الصحي\n');
  const files = { 'صوت.wav': wav, 'ملاحظة.md': md, 'قديم.avi': avi, 'مستند.7z': fs.readFileSync(path.join(WORK, 'مستند.7z')) }; if (rarReal) files['أرشيف.rar'] = rar;
  for (const k of ['m4a', 'mp4', 'mkv']) if (rec[k]) files[`مسجل.${k}`] = Buffer.from(rec[k], 'base64');
  const media = await upload.call(null, 'x', Buffer.from('x')); void media; const docs = {};
  for (const [n, b] of Object.entries(files)) { const d = await upload(n, b); docs[n] = await waitIdx(d.id); }
  const idxOf = (n) => docs[n]?.index_status;
  check('MD: text extracted and previewed', idxOf('ملاحظة.md') === 'done' && (await api('GET', `/api/dms/documents/${docs['ملاحظة.md'].id}/pages`, undefined, token)).data.pages[0].text.includes('الصرف الصحي'));
  check('WAV / MKV / AVI / 7Z (and M4A/MP4/RAR when samples exist) are stored with "text extraction unavailable"', Object.entries(docs).filter(([n]) => !n.endsWith('.md')).every(([, d]) => d.index_status === 'unsupported'), Object.entries(docs).map(([n, d]) => [n, d.index_status]));
  for (const [n, b] of Object.entries(files)) check(`download of ${n.split('.').pop().toUpperCase()} is byte-identical`, sha((await api('GET', `/api/dms/documents/${docs[n].id}/content`, undefined, token, true)).buf) === sha(b));
  console.log(`INFO recorded by Chrome: ${Object.entries(rec).map(([k, v]) => `${k}=${v ? 'yes' : 'unsupported'}`).join(' ')} · rar crafted sample valid=${rarReal}`);
  const play = async (n, sel) => { await page.getByLabel('بحث', { exact: true }).fill(n.replace(/\.[^.]+$/, '')); await page.locator(`[data-testid=dms-item][data-name="${n}"]`).dblclick(); await page.locator(`aside[aria-label="معاينة المستند"] ${sel}`).waitFor({ timeout: 15000 });
    const r = await page.evaluate(async (s) => { const el = document.querySelector(`aside[aria-label="معاينة المستند"] ${s}`); await new Promise((res) => { if (el.readyState >= 3) res(); else el.addEventListener('canplay', res, { once: true }); setTimeout(res, 5000); }); await el.play(); await new Promise((r2) => setTimeout(r2, 700)); const out = { t: el.currentTime, d: el.duration, w: el.videoWidth || 0, err: el.error?.code ?? 0 }; el.pause(); return out; }, sel);
    await page.getByRole('button', { name: 'إغلاق المعاينة' }).click(); return r; };
  const w1 = await play('صوت.wav', 'audio'); check('WAV plays inside the browser (currentTime advances)', w1.t > 0.2 && w1.d > 1 && !w1.err, w1);
  if (files['مسجل.m4a']) { const r = await play('مسجل.m4a', 'audio'); check('M4A plays inside the browser', r.t > 0.2 && !r.err, r); }
  if (files['مسجل.mp4']) { const r = await play('مسجل.mp4', 'video'); check('MP4 video plays inside the browser (frames decoded)', r.t > 0.2 && r.w > 0 && !r.err, r); }
  if (files['مسجل.mkv']) { const r = await play('مسجل.mkv', 'video'); check('MKV (recorded by Chrome) plays inside the browser', r.t > 0.2 && r.w > 0 && !r.err, r); }
  for (const n of Object.keys(files).filter((k) => /\.(avi|7z|rar)$/.test(k))) { await page.getByLabel('بحث', { exact: true }).fill(n.replace(/\.[^.]+$/, '')); await page.locator(`[data-testid=dms-item][data-name="${n}"]`).dblclick(); await page.locator('aside[aria-label="معاينة المستند"]').waitFor();
    check(`${n.split('.').pop().toUpperCase()}: honest message + download offered (no fake preview)`, await page.waitForFunction(() => /غير متاحة|لا يشغّل|تنزيل الملف/.test(document.querySelector('aside[aria-label="معاينة المستند"]').innerText), null, { timeout: 8000 }).then(() => true, () => false)); await page.getByRole('button', { name: 'إغلاق المعاينة' }).click(); }
  await page.getByLabel('بحث', { exact: true }).fill('');

  // ---- responsive layouts
  for (const [label, w, h] of [['desktop', 1366, 900], ['tablet', 820, 1180], ['phone', 375, 812]]) {
    await page.setViewportSize({ width: w, height: h }); await page.goto(BASE + '/#archive'); await page.reload(); await page.getByRole('tab', { name: 'المستكشف', exact: true }).waitFor({ timeout: 15000 }); await settle(page);
    const m = await page.evaluate(() => ({ overflow: (() => { window.scrollTo(-9999, 0); const a = Math.abs(window.scrollX); window.scrollTo(9999, 0); const b = Math.abs(window.scrollX); window.scrollTo(0, 0); return Math.max(a, b); })(), items: document.querySelectorAll('[data-testid=dms-item]').length, text: document.body.innerText.length }));
    if (m.overflow > 0) m.culprits = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)} ${Math.round(e.getBoundingClientRect().width)}`));
    check(`${label} ${w}x${h}: no blank screen, no horizontal scroll`, m.overflow <= 0 && m.items > 0 && m.text > 100, m); await shot(`pw-${label}.png`);
    for (const t of ['لوحة الأرشيف', 'الاسكنر', 'الإدارة']) { await tab(t); await settle(page); }
    check(`${label}: dashboard, scanner and admin tabs open without errors`, (await page.evaluate(() => { window.scrollTo(-9999, 0); const a = Math.abs(window.scrollX); window.scrollTo(9999, 0); const b = Math.abs(window.scrollX); return Math.max(a, b); })) === 0);
  }
  check('no JavaScript errors during the whole Chrome session', errors.length === 0 && consoleErrors.length === 0, [...errors, ...consoleErrors].slice(0, 3));
  check('works offline: not a single external request was attempted', external.length === 0, external.slice(0, 4));
} catch (e) { check('chrome script ran without exceptions', false, String(e.stack ?? e)); await shot('pw-failure.png').catch(() => undefined); } finally { await browser.close(); }
const failed = results.filter(([, ok]) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
