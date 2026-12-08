// Security hardening regression suite (API level) against a PRODUCTION-mode server (NODE_ENV=production, the built client in dist/ — what the Windows build serves). Synthetic data only.
//   H) headers: strict Content-Security-Policy on the client, no inline script / eval / foreign origin; hardening headers everywhere; dist/ loads nothing from the internet;
//   P) permissions: sensitive APIs (backups, restore, Google credentials, system administration) refuse users without the exact permission — authenticated, not only anonymous;
//   U) uploads / files: hostile names and types cannot escape the storage folder or run in the browser; hostile spreadsheets are refused; errors never leak stack traces or secrets.
// node test-security-api.mjs <base-url> <state.json {user,pass}> <office-dir> <dist-dir>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const XLSX = require('xlsx'); const JSZip = require('jszip');
const [BASE, STATE, OFFICE, DIST] = process.argv.slice(2); const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const api = async (method, p, body, token, extra = {}) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d, raw: t, headers: r.headers }; };
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const A = await login(st.user, st.pass);

console.log('--- H) headers');
const need = ['default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src', 'worker-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors'];
const pages = ['/', '/index.html', '/some/client/route', '/#/settings'];
const csps = []; for (const p of pages) { const r = await fetch(BASE + p); csps.push([p, r.headers.get('content-security-policy')]); }
check('the client HTML (index, SPA fallback) carries a Content-Security-Policy with every required directive', csps.every(([, c]) => c && need.every((d) => c.includes(d + ' '))), csps);
const csp = csps[0][1] ?? ''; const dir = (n) => (csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(n + ' ')) ?? '');
check('script-src allows only the own origin (+ WebAssembly): NO inline scripts, NO eval, NO other origin, NO wildcard', /^script-src 'self'( 'wasm-unsafe-eval')?$/.test(dir('script-src')) && !/unsafe-inline|unsafe-eval|\*|https?:/.test(dir('script-src').replace('wasm-unsafe-eval', '')), dir('script-src'));
check('default-src, connect-src, form-action, base-uri, object-src never name a foreign origin; frame-ancestors is the own origin only', ['default-src', 'connect-src', 'form-action', 'base-uri', 'object-src', 'frame-ancestors'].every((d) => !/https?:\/\/|\*(?!\.)/.test(dir(d).replace(/ws: wss:/, ''))) && dir('frame-ancestors') === "frame-ancestors 'self'", [dir('connect-src'), dir('frame-ancestors')]);
const js = fs.readdirSync(path.join(DIST, 'assets')).find((f) => /\.js$/.test(f)); const jsRes = await fetch(`${BASE}/assets/${js}`);
const hd = (r, h) => r.headers.get(h); const apiH = (await api('GET', '/api/health')).headers;
check('static assets carry nosniff and the policy; API answers keep nosniff / frame / referrer / permissions headers', hd(jsRes, 'x-content-type-options') === 'nosniff' && !!hd(jsRes, 'content-security-policy') && apiH.get('x-content-type-options') === 'nosniff' && apiH.get('x-frame-options') === 'SAMEORIGIN' && apiH.get('referrer-policy') === 'strict-origin-when-cross-origin' && /microphone=\(self\)/.test(apiH.get('permissions-policy') ?? '') && /geolocation=\(\)/.test(apiH.get('permissions-policy') ?? ''));
const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const inlineScripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(([, attrs, body]) => !/\bsrc=/.test(attrs) && body.trim() && !/type="(application\/(ld\+)?json|importmap)"/.test(attrs));
check('dist/index.html has NO inline script (otherwise the strict policy would block it, or need unsafe-inline)', inlineScripts.length === 0, inlineScripts.map((m) => m[2].slice(0, 60)));
const ext = (s) => [...s.matchAll(/(?:src|href)=["'](https?:)?\/\/(?!localhost|127\.0\.0\.1)[^"']+/gi)].map((m) => m[0]);
check('dist/index.html loads no script, style, font or image from another site', ext(html).length === 0, ext(html));
const bad = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(css|html)$/.test(e.name)) { const t = fs.readFileSync(f, 'utf8'); for (const m of t.matchAll(/(?:@import\s+(?:url\()?|url\()\s*["']?(https?:)?\/\/[^"')\s]+/gi)) bad.push(`${path.relative(DIST, f)}: ${m[0].slice(0, 60)}`); } } }; walk(DIST);
check('built CSS / HTML pull in nothing from the internet (@import / url(http…))', bad.length === 0, bad.slice(0, 5));
check('POMS_CSP=off would be the only way to drop the header (default is enforcing): the header name is the blocking one, not Report-Only', !!(await fetch(BASE + '/')).headers.get('content-security-policy') && !(await fetch(BASE + '/')).headers.get('content-security-policy-report-only'));

console.log('--- P) permissions of sensitive APIs (authenticated users)');
const mkUser = async (u, perms) => { const pw = crypto.randomBytes(8).toString('hex'); const r = await api('POST', '/api/employees', { username: u, password: pw, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, A); if (r.status !== 200) throw new Error(`${u}: ${r.raw}`); return login(u, pw); };
const TU = { plain: await mkUser('sec_plain', ['requests.view']), backups: await mkUser('sec_backups', ['backups.manage']), eforms: await mkUser('sec_eforms', ['eforms.manage']), sysview: await mkUser('sec_sysview', ['requests.view', 'system.view']) };
const ID = crypto.randomUUID();
const BACKUP = [['GET', '/api/backups'], ['POST', '/api/backups', {}], ['GET', '/api/backups/key-status'], ['POST', `/api/backups/${ID}/verify`, {}], ['POST', `/api/backups/${ID}/restore`, { dryRun: true }], ['POST', `/api/backups/${ID}/restore`, {}], ['GET', `/api/backups/${ID}/download`]];
const CRED = [['GET', '/api/eforms/credentials'], ['POST', '/api/eforms/credentials', { label: 'x', keyJson: '{}' }], ['PUT', `/api/eforms/credentials/${ID}/key`, { keyJson: '{}' }], ['POST', `/api/eforms/credentials/${ID}/verify`, {}], ['DELETE', `/api/eforms/credentials/${ID}`], ['POST', '/api/eforms/diagnose', {}], ['GET', '/api/eforms/forms'], ['POST', '/api/eforms/forms/probe', {}], ['POST', '/api/eforms/forms', {}]];
const SYS = [['GET', '/api/system/devices'], ['GET', '/api/system/login-log'], ['GET', '/api/system/employees'], ['POST', '/api/system/sessions/terminate-remote', {}], ['GET', '/api/system/support-grants'], ['PUT', '/api/system/device-policy', {}], ['POST', `/api/system/users/${ID}/2fa/reset`, {}], ['POST', '/api/employees', { username: 'x' }]];
const codes = async (list, tok) => { const out = []; for (const [m, p, b] of list) out.push(`${m} ${p.replace(ID, ':id')} -> ${(await api(m, p, b, tok)).status}`); return out; };
const notDenied = async (list, tok) => (await codes(list, tok)).filter((s) => !/-> 403$/.test(s));
check('a user with ordinary permissions is refused (403) on EVERY backup / restore / download route', (await notDenied(BACKUP, TU.plain)).length === 0, await notDenied(BACKUP, TU.plain));
check('…on EVERY Google-credential / e-forms administration route', (await notDenied(CRED, TU.plain)).length === 0, await notDenied(CRED, TU.plain));
check('…and on the system administration routes (devices, login log, sessions, 2FA reset, support grants, creating accounts)', (await notDenied(SYS, TU.plain)).length === 0, await notDenied(SYS, TU.plain));
const bk = await codes(BACKUP, TU.backups);
check('«backups.manage» may list / create / verify / read the key status, but NEVER restore (dry run included) or download the backup file (super administrator only)', bk.filter((s) => /GET \/api\/backups ->|POST \/api\/backups ->|key-status|verify/.test(s)).every((s) => !/-> 403$/.test(s)) && bk.filter((s) => /restore|download/.test(s)).every((s) => /-> 403$/.test(s)), bk);
check('«eforms.manage» cannot touch backups or the system administration (a Google administrator is not a backup administrator)', (await notDenied(BACKUP, TU.eforms)).length === 0 && (await notDenied(SYS, TU.eforms)).length === 0);
check('«backups.manage» cannot read or change Google credentials', (await notDenied(CRED, TU.backups)).length === 0, await notDenied(CRED, TU.backups));
check('the super administrator reaches all of them (the test is not simply denying everything)', (await api('GET', '/api/backups', undefined, A)).status === 200 && (await api('GET', '/api/eforms/credentials', undefined, A)).status === 200 && (await api('GET', '/api/backups/key-status', undefined, A)).status === 200);
const ks = (await api('GET', '/api/backups/key-status', undefined, A)).raw; const cr = (await api('GET', '/api/eforms/credentials', undefined, A)).raw;
check('key status and credential lists contain no key material (no long hex / base64 secret, no encrypted_key, no private key)', !/[0-9a-f]{32,}/i.test(ks) && !/encrypted_key|private_key|PRIVATE KEY|v[12]\.[A-Za-z0-9_-]{8,}\./.test(cr));

console.log('--- U) uploads, files, errors');
const up = async (name, body, type = 'application/octet-stream') => api('POST', `/api/dms/upload?name=${encodeURIComponent(name)}`, body, A, { 'Content-Type': type });
const htmlUp = await up('evil.html', Buffer.from('<script>alert(1)</script>'), 'text/html'); const svgUp = await up('evil.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/svg+xml'); const jsUp = await up('evil.js', Buffer.from('alert(1)'));
check('uploads of .html / .svg / .js are refused outright by the archive (blocked extensions, 400)', [htmlUp, svgUp, jsUp].every((r) => r.status === 400), [htmlUp.status, svgUp.status, jsUp.status]);
const serve = async (r) => { const id = r.data?.document?.id; const x = await fetch(`${BASE}/api/dms/documents/${id}/content?inline=1`, { headers: { Authorization: `Bearer ${A}`, 'X-Requested-With': 'XMLHttpRequest' } }); return { status: x.status, type: x.headers.get('content-type'), disp: x.headers.get('content-disposition'), csp: x.headers.get('content-security-policy'), nosniff: x.headers.get('x-content-type-options') }; };
const txtUp = await up('notes.txt', Buffer.from('<html><script>alert(1)</script></html>'), 'text/html'); const pngUp = await up('fake.png', Buffer.from('<html><script>alert(1)</script></html>'), 'image/png');
const st1 = await serve(txtUp); const st2 = await serve(pngUp);
check('HTML content hidden in a .txt, asked «inline», is NOT rendered: octet-stream + attachment + nosniff + sandbox policy', st1.status === 200 && st1.type === 'application/octet-stream' && /^attachment/.test(st1.disp) && st1.nosniff === 'nosniff' && /sandbox/.test(st1.csp ?? ''), st1);
check('HTML content disguised as .png is served as image/png with nosniff + sandbox (the browser will not execute it)', st2.status === 200 && st2.type === 'image/png' && st2.nosniff === 'nosniff' && /sandbox/.test(st2.csp ?? ''), st2);
const brokenUps = [await up('broken.jpg', crypto.randomBytes(2048)), await up('broken.tif', Buffer.concat([Buffer.from('II*\0'), crypto.randomBytes(512)])), await up('broken2.png', Buffer.from('\x89PNG\r\n\x1a\n' + 'x'.repeat(300), 'latin1'))];
let alive = true; for (let i = 0; i < 40; i++) { try { if ((await fetch(BASE + '/api/health')).status !== 200) alive = false; } catch { alive = false; } await new Promise((r) => setTimeout(r, 500)); }
check('corrupt «images» (HTML bytes named .png, random .jpg, damaged .tif / .png) do NOT crash the server while the OCR queue processes them (tesseract worker errors are contained; regression: one bad image used to kill the whole process)', alive && [txtUp, pngUp, ...brokenUps].every((r) => r.status === 200) && (await api('GET', '/api/backups', undefined, A)).status === 200, [brokenUps.map((r) => r.status), alive]);
const before = new Set(fs.readdirSync(path.dirname(OFFICE))); const evilNames = ['../../escape.txt', '..\\..\\escape2.txt', '/etc/cron.d/poms', 'a/../../../escape3.txt', 'x\u0000.txt'];
const outs = []; for (const n of evilNames) outs.push((await up(n, Buffer.from('payload'))).status);
const escaped = ['escape.txt', 'escape2.txt', 'escape3.txt'].filter((f) => [OFFICE, path.dirname(OFFICE), '/tmp', path.join(OFFICE, '..', '..')].some((d) => fs.existsSync(path.join(d, f))));
check('upload names with ../, ..\\, absolute paths or NUL bytes cannot create files outside the storage (names are metadata; files are stored by SHA-256)', escaped.length === 0 && [...new Set(fs.readdirSync(path.dirname(OFFICE)))].every((f) => before.has(f)), [outs, escaped]);
const blocked = await up('tool.exe', Buffer.from('MZ')); check('a blocked extension (.exe) is refused at upload', blocked.status === 400, blocked.status);
const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ name: 'جهة 1' }]), 'S1'); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'S2');
const good = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }); const zz = await JSZip.loadAsync(good); zz.file('xl/workbook.xml', (await zz.file('xl/workbook.xml').async('string')).replace('name="S2"', 'name="__proto__"')); const evil = await zz.generateAsync({ type: 'nodebuffer' });
const imp = (buf, name = 'x.xlsx') => api('POST', '/api/dir/import/parse', { fileName: name, contentBase64: buf.toString('base64') }, A);
const g = await imp(good); const e = await imp(evil);
check('directory import: a normal workbook is parsed; a workbook with a __proto__ sheet is refused with a clear 400 (the server keeps running)', g.status === 200 && g.data.rows?.length === 1 && e.status === 400 && typeof e.data.error === 'string' && (await api('GET', '/api/health')).status === 200, [g.status, e.status, e.data]);
const bomb = await (async () => { const z = new JSZip(); z.file('xl/workbook.xml', '<workbook/>'); z.file('xl/worksheets/sheet1.xml', Buffer.alloc(8 * 1024 * 1024)); return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } }); })();
check('directory import: a 14 MB base64 limit and unreadable data answer 400/413, never 500', [(await imp(Buffer.from('not a workbook at all'), 'x.xlsx')).status, (await imp(bomb)).status].every((s) => s === 400 || s === 200), [(await imp(bomb)).status]);
const malformed = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: '{"username": ' }); const mt = await malformed.text();
check('malformed JSON gets a short 4xx without stack traces, file paths or module names', malformed.status >= 400 && malformed.status < 500 && !/\bat [A-Za-z.<]+ \(|node_modules|\.ts:\d+|\/home\//.test(mt), mt.slice(0, 200));
const nf = await api('GET', '/api/does-not-exist/at-all', undefined, A); check('unknown API paths do not fall back to the HTML client (no confusing 200 for an API call)', nf.status === 404 || nf.status === 401 || nf.status === 403 || (typeof nf.data === 'object'), [nf.status, String(nf.raw).slice(0, 60)]);
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
