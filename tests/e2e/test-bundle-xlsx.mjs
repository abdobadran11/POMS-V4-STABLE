// The single-file production bundle (the Windows build) reads spreadsheets through the isolated worker (server/xlsxSafe.ts): the worker must find the runtime `xlsx` package next to the bundle.
// node test-bundle-xlsx.mjs <base-url> <state.json from test-completion>
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const XLSX = require('xlsx'); const JSZip = require('jszip');
const [BASE, STATE] = process.argv.slice(2); const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const T = (await api('POST', '/api/auth/login', { username: st.user, password: st.pass })).data.token;
const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ name: 'جهة اختبار 1', phone: '0100' }, { name: 'جهة اختبار 2', phone: '0200' }]), 'S1'); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'S2');
const good = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
const z = await JSZip.loadAsync(good); z.file('xl/workbook.xml', (await z.file('xl/workbook.xml').async('string')).replace('name="S2"', 'name="__proto__"')); const evil = await z.generateAsync({ type: 'nodebuffer' });
const imp = (buf) => api('POST', '/api/dir/import/parse', { fileName: 'x.xlsx', contentBase64: buf.toString('base64') }, T);
const g = await imp(good); check('bundled server: a normal xlsx import is parsed (worker found the runtime xlsx package)', g.status === 200 && g.data.format === 'xlsx' && g.data.rows.length === 2 && g.data.rows[0].name === 'جهة اختبار 1', g.data);
const e = await imp(evil); check('bundled server: a workbook with a __proto__ sheet is refused with a clear 400 message', e.status === 400 && typeof e.data.error === 'string', [e.status, e.data]);
check('bundled server: still healthy afterwards', (await fetch(BASE + '/api/health')).status === 200);
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
