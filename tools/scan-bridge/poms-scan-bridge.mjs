#!/usr/bin/env node
// POMS Scan Bridge: a tiny local service that runs on the EMPLOYEE's computer and lets the POMS web page scan with the scanner plugged into that computer.
// Security model
//  - listens on 127.0.0.1 only; refuses any Host header that is not localhost/127.0.0.1 (DNS-rebinding protection)
//  - only origins listed in POMS_BRIDGE_ORIGINS (default: the POMS server you pair with) get CORS access: other websites cannot call it
//  - every call except /hello and /pair needs a bearer token, which exists only after the user types the 6-digit pairing code shown in THIS console
//  - every scan additionally needs a one-time consent token, created only when the user confirms in the POMS page (POST /consent) and valid for one scan
// Drivers: Windows WIA (PowerShell, built in), Linux SANE (scanimage). TWAIN needs a vendor driver: use the scanner's own software + "add images" or the watch folder.
// Usage: node poms-scan-bridge.mjs [--port 8765] [--origin http://192.168.1.10:3000]
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
export function createBridge({ port = Number(arg('port', process.env.POMS_BRIDGE_PORT || 8765)), origins = (arg('origin', process.env.POMS_BRIDGE_ORIGINS || '')).split(',').filter(Boolean), fake = process.env.POMS_BRIDGE_FAKE === '1', pairingCode } = {}) {
  const code = pairingCode ?? String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const tokens = new Map(); const consents = new Map(); const fails = new Map(); const isWin = process.platform === 'win32';
  const run = (cmd, args, timeout = 120000) => new Promise((resolve) => execFile(cmd, args, { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout, windowsHide: true }, (e, out, err) => resolve({ code: e ? (e.code === 'ENOENT' ? 127 : 1) : 0, out, err: String(err ?? '') })));
  const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

  async function devices() {
    if (fake) return { driver: 'fake', devices: [{ id: 'fake:0', name: 'Fake scanner (test)' }] };
    if (isWin) {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$m = New-Object -ComObject WIA.DeviceManager; $m.DeviceInfos | Where-Object { $_.Type -eq 1 } | ForEach-Object { $_.DeviceID + '|' + $_.Properties.Item('Name').Value }`], 30000);
      return { driver: 'wia', devices: r.out.toString('utf8').split(/\r?\n/).filter(Boolean).map((l) => ({ id: l.split('|')[0], name: l.split('|')[1] ?? l })) };
    }
    const r = await run('scanimage', ['-L'], 30000);
    if (r.code === 127) return { driver: 'sane', devices: [], error: 'SANE (scanimage) غير مثبت' };
    return { driver: 'sane', devices: [...r.out.toString('utf8').matchAll(/device `([^']+)' is a (.+)/g)].map((m) => ({ id: m[1], name: m[2] })) };
  }
  async function scan(o) {
    if (fake) return PNG1;
    const dpi = [75, 100, 150, 200, 300, 400, 600].includes(o.dpi) ? o.dpi : 200;
    if (isWin) {
      const out = path.join(os.tmpdir(), `poms-wia-${crypto.randomUUID()}.png`); const intent = o.mode === 'color' ? 1 : o.mode === 'gray' ? 2 : 4;
      const ps = `$d=(New-Object -ComObject WIA.DeviceManager).DeviceInfos | Where-Object {$_.DeviceID -eq '${String(o.device).replace(/'/g, "''")}'} | Select-Object -First 1; $dev=$d.Connect(); $it=$dev.Items.Item(1); foreach($n in @(@(6146,${intent}),@(6147,${dpi}),@(6148,${dpi}))){ try{$it.Properties.Item($n[0]).Value=$n[1]}catch{} }; $img=$it.Transfer('{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}'); $img.SaveFile('${out.replace(/'/g, "''")}')`;
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
      if (r.code || !fs.existsSync(out)) throw new Error('فشل المسح (WIA)'); const b = fs.readFileSync(out); fs.rmSync(out, { force: true }); return b;
    }
    const r = await run('scanimage', ['-d', String(o.device), '--format=png', `--resolution=${dpi}`, `--mode=${o.mode === 'color' ? 'Color' : o.mode === 'gray' ? 'Gray' : 'Lineart'}`, `--source=${o.source === 'adf' ? 'ADF' : 'Flatbed'}`]);
    if (r.code || !r.out.length) throw new Error('فشل المسح (SANE)'); return r.out;
  }

  const hostOk = (h = '') => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h);
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin || '';
    const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(origins.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Private-Network': 'true' } : {}) }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
    if (!hostOk(req.headers.host)) return send(421, { error: 'host not allowed' });
    if (origin && !origins.includes(origin)) return send(403, { error: 'origin not allowed' }); // other websites cannot reach the scanner
    if (req.method === 'OPTIONS') return send(204, '');
    const url = new URL(req.url, 'http://localhost'); const body = await new Promise((r) => { const c = []; req.on('data', (d) => { if (Buffer.concat(c).length < 65536) c.push(d); }); req.on('end', () => { try { r(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { r({}); } }); });
    if (url.pathname === '/hello') return send(200, { name: 'POMS Scan Bridge', version: 1, paired: tokens.size > 0 });
    if (url.pathname === '/pair' && req.method === 'POST') {
      const key = origin || 'none'; const f = fails.get(key) ?? { n: 0, until: 0 };
      if (Date.now() < f.until) return send(429, { error: 'محاولات كثيرة، انتظر قليلاً' });
      if (typeof body.code !== 'string' || body.code.length !== 6 || !crypto.timingSafeEqual(Buffer.from(body.code.padEnd(6)), Buffer.from(code))) { f.n++; if (f.n >= 5) { f.until = Date.now() + 60000; f.n = 0; } fails.set(key, f); return send(401, { error: 'رمز الاقتران غير صحيح' }); }
      const t = crypto.randomBytes(24).toString('hex'); tokens.set(t, { origin, at: Date.now() }); return send(200, { token: t });
    }
    const tok = (req.headers.authorization || '').replace(/^Bearer /, ''); const sess = tokens.get(tok);
    if (!sess || sess.origin !== origin) return send(401, { error: 'غير مقترن. أدخل رمز الاقتران' });
    if (url.pathname === '/devices') return send(200, await devices());
    if (url.pathname === '/consent' && req.method === 'POST') { const c = crypto.randomBytes(16).toString('hex'); consents.set(c, Date.now() + 60000); return send(200, { consent: c }); } // the page calls this only after the user pressed "Start scan"
    if (url.pathname === '/scan' && req.method === 'POST') {
      const exp = consents.get(body.consent); consents.delete(body.consent);
      if (!exp || exp < Date.now()) return send(403, { error: 'مطلوب موافقة المستخدم قبل بدء المسح' });
      try { return send(200, await scan(body), 'image/png'); } catch (e) { return send(502, { error: e.message }); }
    }
    return send(404, { error: 'not found' });
  });
  return { server, code, start: () => new Promise((r) => server.listen(port, '127.0.0.1', () => r(server.address().port))), stop: () => new Promise((r) => server.close(r)) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const b = createBridge(); const p = await b.start();
  console.log(`POMS Scan Bridge يعمل على http://127.0.0.1:${p}\nرمز الاقتران (أدخله في صفحة الاسكنر مرة واحدة): ${b.code}\nالمصادر المسموح لها: ${arg('origin', process.env.POMS_BRIDGE_ORIGINS || '(لا يوجد: استخدم --origin)') }`);
}
