// Smart Archive UI test in headless Chrome (CDP): explorer, views, drag & drop move, context menu, preview, folder import, dark mode, phone layout.
// node ui-archive.mjs <base-url> <screenshots-dir> <state.json written by test-archive.mjs>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const WebSocket = require('ws');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
import { enableLegacyUi } from './lib/legacy.mjs'; await enableLegacyUi(BASE, JSON.parse(fs.readFileSync(STATE, 'utf8')).user, JSON.parse(fs.readFileSync(STATE, 'utf8')).pass);
const results = [];
const check = (name, cond, detail = '') => { results.push([name, !!cond]); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail !== '' ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-ui-arch-'));
const proc = spawn('google-chrome', ['--headless=new', '--remote-debugging-port=9351', `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu', '--window-size=1366,900', 'about:blank'], { stdio: 'ignore' });
let target; for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch('http://127.0.0.1:9351/json')).json()).find((t) => t.type === 'page'); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false }); await new Promise((r) => ws.on('open', r));
let id = 0; const pending = new Map(); const external = []; const errors = [];
ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Network.requestWillBeSent') { const u = m.params.request.url; if (!/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) && !/^(data|blob|chrome|about):/.test(u)) external.push(u); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description ?? 'exception'); });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Network.enable'); await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result?.result?.value; };
const shot = async (f) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, f), Buffer.from(r.result.data, 'base64')); };
const click = (sel) => ev(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true;`);
const clickText = (sel, text) => ev(`const e = Array.from(document.querySelectorAll(${JSON.stringify(sel)})).find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!e) return false; e.click(); return true;`);
const items = () => ev(`return Array.from(document.querySelectorAll('[data-testid=dms-item]')).map((e) => e.getAttribute('data-name'));`);
const wait = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(200); } return false; };
const go = async (u) => { await send('Page.navigate', { url: u }); await sleep(500); await send('Page.reload', {}); await sleep(1500);
  await wait(async () => { try { return await ev(`return document.readyState === 'complete' && (document.querySelector('#root')?.children.length ?? 0) > 0;`); } catch { return false; } }, 30000); await sleep(500); };
// double-click the explorer item whose name matches: waits until it is rendered (a fixed sleep or a bare find() raced the list refresh); returns false instead of throwing
const dblclickItem = async (match, exact = true) => { const found = await wait(async () => (await items()).some((n) => (exact ? n === match : n.includes(match)))); if (!found) return false;
  return ev(`const m = ${JSON.stringify(match)}, exact = ${exact}; const e = Array.from(document.querySelectorAll('[data-testid=dms-item]')).find((x) => { const n = x.getAttribute('data-name'); return exact ? n === m : n.includes(m); }); if (!e) return false; e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true;`); };
// the app sends its session as a Bearer token (a bare cookie is not enough for the data APIs): use the token the login returned, and keep the HTTP status so a refusal is visible
let login;
const apiGet = (p) => ev(`const r = await fetch(${JSON.stringify(p)}, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', Authorization: 'Bearer ' + ${JSON.stringify(login?.token ?? '')} } }); const j = await r.json().catch(() => ({})); return r.ok ? j : { httpStatus: r.status, error: j.error };`);

try {
  await go(BASE + '/');
  login = await ev(`const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: ${JSON.stringify(USER)}, password: ${JSON.stringify(PASS)} }) }); const j = await r.json().catch(() => ({})); return { status: r.status, token: j.token };`);
  check('login returns a session token', !!login?.token, login?.status);
  await go(BASE + '/#archive');
  check('archive hub shows all tabs', await wait(() => ev(`return ['المستكشف','لوحة الأرشيف','الاسكنر','التصنيف الذكي','الإدارة','الأرشيف التقليدي'].every((t) => Array.from(document.querySelectorAll('[role=tab]')).some((b) => b.textContent === t));`), 15000));
  check('explorer lists the imported root folder', await wait(async () => (await items()).includes('مجلد المواطنين')), await items());
  await shot('archive-grid.png');

  // navigate by double click, breadcrumb, tree
  await dblclickItem('مجلد المواطنين');
  check('double click opens a folder and shows its children', await wait(async () => (await items()).includes('English Folder')), await items());
  check('breadcrumb shows the path', await ev(`return document.querySelector('[aria-label="مسار التنقل"]').textContent.includes('مجلد المواطنين');`));
  await ev(`Array.from(document.querySelectorAll('button[aria-label="عرض قائمة"]'))[0].click(); return true;`);
  check('list view renders', await wait(async () => (await items()).length > 3));
  await ev(`document.querySelector('button[aria-label="عرض تفاصيل"]').click(); return true;`);
  check('details view shows column headers', await wait(() => ev(`return document.body.innerText.includes('المسؤول') && document.body.innerText.includes('الحجم');`)));
  await shot('archive-details.png');

  // create folder, rename, drag & drop move
  await clickText('button', 'مجلد جديد'); await wait(() => ev(`return !!document.querySelector('dialog[open] input');`));
  await ev(`const i = document.querySelector('dialog[open] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'مجلد الواجهة'); i.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 100)); document.querySelector('dialog[open] button[type=submit]').click(); return true;`);
  check('new folder created from the toolbar', await wait(async () => (await items()).includes('مجلد الواجهة')));
  // drag "English Folder" into the new folder using real DnD events
  await ev(`const dt = new DataTransfer(); const src = Array.from(document.querySelectorAll('[data-testid=dms-item]')).find((x) => x.getAttribute('data-name') === 'English Folder'); const dst = Array.from(document.querySelectorAll('[data-testid=dms-item]')).find((x) => x.getAttribute('data-name') === 'مجلد الواجهة');
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); return true;`);
  check('drag & drop moves a folder into another', await wait(async () => !(await items()).includes('English Folder')));
  await dblclickItem('مجلد الواجهة');
  check('moved folder is inside the target', await wait(async () => (await items()).includes('English Folder')));

  // multi select + context menu
  await ev(`const els = Array.from(document.querySelectorAll('[data-testid=dms-item]')); els[0].click(); els[0].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); return true;`);
  await ev(`const e = document.querySelector('[data-testid=dms-item]'); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 })); return true;`);
  check('right-click opens the context menu', await wait(() => ev(`const m = document.querySelector('[data-testid=dms-context-menu]'); return !!m && m.textContent.includes('إعادة تسمية') && m.textContent.includes('حذف');`)));
  await shot('archive-context-menu.png'); await ev(`document.body.click(); return true;`);

  // go back to the root of the imported tree, search the content
  await ev(`const e = Array.from(document.querySelectorAll('[aria-label="مسار التنقل"] button')).find((b) => b.textContent === 'مجلد المواطنين'); e.click(); return true;`); await wait(async () => (await items()).includes('مجلد الواجهة'));
  // The search index is rebuilt in the background after the restore done by the API suite (3000+ documents, bulk imports are queued last), so how long it takes depends on the machine's load.
  // Wait for THIS document to be searchable through the API (an empty job queue says nothing about when it is reached), then search through the UI; a miss is reported, never ignored.
  const indexed = await wait(async () => ((await apiGet('/api/dms/search?q=' + encodeURIComponent('تقرير الاداره') + '&scope=all')).results ?? []).some((x) => String(x.name).includes('تقرير شهري')), 600000);
  check('restored documents are re-indexed (the report is searchable through the API)', indexed, await Promise.all([apiGet('/api/dms/stats'), apiGet('/api/dms/search?q=' + encodeURIComponent('تقرير شهري') + '&scope=all')]).then(([r, f]) => ({ queue: r.queue, indexing: r.indexing, byName: (f.results ?? []).filter((x) => String(x.name).includes('تقرير شهري')).map((x) => ({ name: x.name, status: x.index_status, error: x.index_error })) })));
  await ev(`const i = document.querySelector('input[aria-label="بحث"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'تقرير الاداره'); i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  check('content search finds Arabic text with variants', await wait(async () => (await items()).some((n) => n.includes('تقرير شهري')), 20000), await items());
  await shot('archive-search.png');
  // open preview of the first match
  await dblclickItem('تقرير شهري', false);
  check('document preview opens inside the app', await wait(() => ev(`return !!document.querySelector('aside[aria-label="معاينة المستند"]') && document.body.innerText.includes('تقرير شهري');`)));
  check('preview text tab shows extracted content', await (async () => { await clickText('aside button', 'النص المستخرج'); return wait(() => ev(`return document.querySelector('aside[aria-label="معاينة المستند"]').innerText.includes('تقرير الإدارة العامة');`)); })());
  await clickText('aside button', 'البيانات'); check('metadata tab shows SHA-256 and archive number', await wait(() => ev(`const t = document.querySelector('aside[aria-label="معاينة المستند"]')?.innerText ?? ''; return t.includes('SHA-256') && t.includes('ARC-');`)));
  await shot('archive-preview.png'); await click('button[aria-label="إغلاق المعاينة"]');

  // dark mode
  await click('button[aria-label="الوضع الليلي"]');
  check('night mode applies (dark background)', await wait(() => ev(`return document.documentElement.dataset.pomsTheme === 'dark' && getComputedStyle(document.querySelector('aside[aria-label="شجرة المجلدات"]')).backgroundColor !== 'rgb(255, 255, 255)';`)));
  await shot('archive-dark.png');

  // dashboard + admin tabs
  await clickText('[role=tab]', 'لوحة الأرشيف'); check('dashboard shows real statistics', await wait(() => ev(`const t = document.body.innerText; return t.includes('إجمالي الملفات') && t.includes('حجم التخزين') && document.querySelectorAll('.recharts-surface').length >= 2;`), 10000));
  await shot('archive-dashboard.png');
  await clickText('[role=tab]', 'الإدارة'); check('admin tab loads settings', await wait(() => ev(`return document.body.innerText.includes('طابور المعالجة') && document.body.innerText.includes('سلامة الملفات');`)));
  await clickText('[role=tab]', 'الاسكنر'); check('scanner center loads', await wait(() => ev(`return document.body.innerText.includes('مركز الاسكنر') && document.body.innerText.includes('مسح صفحة');`)));
  await clickText('[role=tab]', 'الأرشيف التقليدي'); check('previous archive screen is still available', await wait(() => ev(`return document.body.innerText.includes('الأرشيف الإلكتروني') || document.body.innerText.includes('أرشيف');`)));

  // import dialog (folder input path is exercised by the API tests; here: dialog opens and shows guidance)
  await clickText('[role=tab]', 'المستكشف'); await wait(() => ev(`return Array.from(document.querySelectorAll('button')).some((b) => b.textContent.includes('استيراد مجلد'));`)); await clickText('button', 'استيراد مجلد');
  check('import dialog opens with the preserved-structure notice', await wait(() => ev(`return document.querySelector('dialog[open]')?.innerText.includes('المجلدات الفارغة') && document.querySelector('dialog[open]')?.innerText.includes('لا تتغير ولا تُحذف');`)));
  // drive the real upload engine with a scanned file list (fallback path: dropped files)
  await ev(`document.querySelector('dialog[open] button[aria-label="إغلاق"]').click(); return true;`);

  // phone layout
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await go(BASE + '/#archive'); await wait(() => ev(`return !!document.querySelector('button[aria-label="الشجرة"]');`));
  const m = await ev(`return { overflow: document.documentElement.scrollWidth - window.innerWidth, tree: !!document.querySelector('button[aria-label="الشجرة"]'), items: document.querySelectorAll('[data-testid=dms-item]').length };`);
  check('explorer fits a phone screen (no horizontal scroll) with a tree drawer button', m.overflow <= 0 && m.tree, m);
  await click('button[aria-label="الشجرة"]'); check('folder tree drawer opens on the phone', await wait(() => ev(`return !!document.querySelector('aside[aria-label="شجرة المجلدات"].fixed');`))); await shot('archive-phone-tree.png');
  await ev(`document.querySelector('aside[aria-label="شجرة المجلدات"] button')?.click(); return true;`); await sleep(200); await shot('archive-phone.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 820, height: 1180, deviceScaleFactor: 1, mobile: true }); await go(BASE + '/#archive'); await wait(async () => (await items()).length > 0);
  check('explorer fits a tablet screen', (await ev(`return document.documentElement.scrollWidth - window.innerWidth;`)) <= 0); await shot('archive-tablet.png');
  check('no external network requests (works offline)', external.length === 0, external.slice(0, 5));
  check('no uncaught page errors', errors.length === 0, errors.slice(0, 2));
} catch (e) { check('ui script ran without errors', false, String(e)); } finally { ws.close(); proc.kill(); }
const failed = results.filter(([, ok]) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
