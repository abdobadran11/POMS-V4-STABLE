// UI test with two headless Chrome instances (separate profiles = two logged-in users), driven over CDP.
// node ui-test.mjs <base-url> <screenshots-dir> <chat-state.json>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const WebSocket = require('ws');

const BASE = process.argv[2];
const OUT = process.argv[3];
const st = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));
const results = [];
const check = (name, cond, detail = '') => {
  results.push([name, !!cond]);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// wait for the state a check is about to assert (polls the page; gives up after `ms` and lets the check report the failure) instead of sleeping a fixed time
const until = async (page, expr, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await page.evaluate(expr)) return true; } catch { /* page still navigating */ } await sleep(150); } return false; };

async function launch(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-ui-'));
  const proc = spawn('google-chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1366,900', 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {}
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((r) => ws.on('open', r));
  let id = 0;
  const pending = new Map();
  const external = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Network.requestWillBeSent') {
      const u = m.params.request.url;
      if (!/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) && !/^(data|blob|chrome|about):/.test(u)) external.push(u);
    }
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Network.enable');
  await send('Page.enable');
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result?.result?.value;
  };
  // Always a full load (a hash-only change would keep the logged-out page on screen).
  const go = async (url) => { await send('Page.navigate', { url }); await sleep(500); await send('Page.reload', {}); await sleep(3500); };
  const shot = async (file) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.result.data, 'base64')); };
  return { send, evaluate, go, shot, external, close: () => { ws.close(); proc.kill(); } };
}

const login = (u, p) => `
  const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: '${u}', password: '${p}' }) });
  return r.status;`;

const admin = await launch(9341);
const emp = await launch(9342);
try {
  await admin.go(BASE + '/');
  const brand = await admin.evaluate(`return { title: document.title, icon: !!document.querySelector('link[href="/app-icon.ico"]') };`);
  check('window title shows the program name', brand.title === 'نظام إدارة مكتب النائب محمد كليب — POMS V4 Enterprise', brand);
  check('page uses the MP photo icon', brand.icon);
  check('developer credit kept', await admin.evaluate(`return document.body.innerText.includes('© ٢٠٢٦ عبده بدران — جميع الحقوق محفوظة');`));
  check('admin login', (await admin.evaluate(login('boss', st.admin))) === 200);
  await (await import('./lib/legacy.mjs')).enableLegacyUi(BASE, 'boss', st.admin); // the KPI tiles / charts checked below are the previous dashboard, hidden behind the office switch since phase D
  await emp.go(BASE + '/');
  check('employee login', (await emp.evaluate(login('emp_a', st.a))) === 200);

  await admin.go(BASE + '/#dashboard');
  await until(admin, `const t = document.body.innerText; return ['الطلبات', 'منجزة', 'متأخرة', 'عاجلة', 'متوسط المعالجة', 'التزكيات', 'غير مقروء'].every((k) => t.includes(k)) && document.querySelectorAll('.recharts-surface').length >= 2 && ['طلبات تحتاج تدخل المدير', 'أداء الموظفين والاتصال', 'السجل المباشر لتحركات المكتب', 'حالة النظام'].every((k) => t.includes(k));`);
  const dash = await admin.evaluate(`
    const text = document.body.innerText;
    return { kpis: ['الطلبات', 'منجزة', 'متأخرة', 'عاجلة', 'متوسط المعالجة', 'التزكيات', 'غير مقروء'].filter((t) => text.includes(t)).length,
      charts: document.querySelectorAll('.recharts-surface').length,
      sections: ['طلبات تحتاج تدخل المدير', 'أداء الموظفين والاتصال', 'السجل المباشر لتحركات المكتب', 'حالة النظام', 'المهام والموافقات المعلقة'].filter((t) => text.includes(t)).length,
      chatButtons: document.querySelectorAll('button[aria-label^="دردشة مع"]').length,
      topbarChat: !!document.querySelector('button[aria-label="الدردشة الداخلية"]') };`);
  check('dashboard shows all KPI tiles', dash.kpis === 7, dash);
  check('dashboard renders Recharts charts', dash.charts >= 2, dash);
  check('dashboard shows manager / employees / activity / system / pending cards', dash.sections === 5, dash);
  check('chat button next to each employee', dash.chatButtons >= 2, dash);
  check('fixed chat icon in the top bar', dash.topbarChat);
  await admin.shot(path.join(OUT, 'dashboard-desktop.png'));

  await emp.go(BASE + '/#messenger');
  await until(emp, `return !!document.querySelector('[data-testid=info-hint]')`);
  await emp.evaluate(`document.querySelector('[data-testid=info-hint]').click(); await new Promise((r) => setTimeout(r, 400)); return true;`);
  await until(emp, `return (document.querySelector('dialog[open]')?.textContent || '').includes('مخصصة للعمل')`);
  check('employees see the work-use / review notice (behind the ⓘ beside the chat)', await emp.evaluate(`return (document.querySelector('dialog[open]')?.textContent || '').includes('مخصصة للعمل')`));
  const unreadBefore = await admin.evaluate(`const b = document.querySelector('button[aria-label="الدردشة الداخلية"] span'); return b ? Number(b.textContent) : 0;`);
  await emp.evaluate(`
    document.querySelector('button[aria-label="محادثة جديدة"]').click();
    await new Promise((r) => setTimeout(r, 400));
    const modal = document.querySelector('dialog[open][data-testid="new-conversation-dialog"]');   // the new-conversation window is a native <dialog> since phase 6
    Array.from(modal.querySelectorAll('button')).find((b) => b.innerText.includes('المدير العام')).click();
    await new Promise((r) => setTimeout(r, 1500));
    const ta = document.querySelector('textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'تقرير المتابعة جاهز <img src=x onerror="window.__xss=1">');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    document.querySelector('button[aria-label="إرسال"]').click();
    return true;`);
  await until(admin, `const b = document.querySelector('button[aria-label="الدردشة الداخلية"] span'); return (b ? Number(b.textContent) : 0) > ${unreadBefore};`);
  const unreadAfter = await admin.evaluate(`const b = document.querySelector('button[aria-label="الدردشة الداخلية"] span'); return b ? Number(b.textContent) : 0;`);
  check('admin unread badge updates live (no page reload)', unreadAfter === unreadBefore + 1, { unreadBefore, unreadAfter });
  const opened = await admin.evaluate(`
    document.querySelector('button[aria-label="الدردشة الداخلية"]').click();
    await new Promise((r) => setTimeout(r, 600));
    Array.from(document.querySelectorAll('button')).find((b) => b.innerText.includes('موظف emp_a')).click();
    await new Promise((r) => setTimeout(r, 1500));
    const bubble = Array.from(document.querySelectorAll('p')).find((p) => p.textContent.includes('تقرير المتابعة جاهز'));
    return { text: bubble?.textContent, injectedImg: !!bubble?.querySelector('img'), xss: !!window.__xss };`);
  check('message received in the quick chat window', opened.text && opened.text.includes('<img'), opened);
  check('HTML in messages is shown as text (no XSS)', !opened.injectedImg && !opened.xss, opened);
  await until(emp, `return !!document.querySelector('[aria-label="تمت القراءة"]');`);
  check('sender sees the read receipt live', await emp.evaluate(`return !!document.querySelector('[aria-label="تمت القراءة"]');`));
  await admin.evaluate(`
    const ta = Array.from(document.querySelectorAll('textarea')).pop();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'تمام، شكراً');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    Array.from(document.querySelectorAll('button[aria-label="إرسال"]')).pop().click();
    return true;`);
  await until(emp, `return document.body.innerText.includes('تمام، شكراً');`);
  check('reply arrives in the other browser in real time', await emp.evaluate(`return document.body.innerText.includes('تمام، شكراً');`));
  await admin.shot(path.join(OUT, 'quick-chat.png'));

  await emp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await emp.go(BASE + '/#messenger');
  const mobile = await emp.evaluate(`return { overflow: document.documentElement.scrollWidth - window.innerWidth, list: document.body.innerText.includes('المدير العام') };`);
  check('messenger fits a phone screen (no horizontal scroll)', mobile.overflow <= 0 && mobile.list, mobile);
  await admin.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await admin.go(BASE + '/#requests');
  check('requests screen fits a phone screen', (await admin.evaluate(`return document.documentElement.scrollWidth - window.innerWidth;`)) <= 0);
  await admin.go(BASE + '/#dashboard');
  await until(admin, `return document.querySelectorAll('.recharts-surface').length >= 2;`);
  check('dashboard fits a phone screen (no horizontal scroll)', (await admin.evaluate(`return document.documentElement.scrollWidth - window.innerWidth;`)) <= 0);
  await admin.shot(path.join(OUT, 'dashboard-phone.png'));

  check('no external network requests (works offline on the LAN)', admin.external.length === 0 && emp.external.length === 0, [...admin.external, ...emp.external].slice(0, 5));
} catch (err) {
  check('ui script ran without errors', false, String(err));
} finally {
  admin.close();
  emp.close();
}
const failed = results.filter(([, ok]) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
