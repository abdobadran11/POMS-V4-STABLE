// Citizen 360 / Service Directory / Health / Correspondence API tests.   node test-c360.mjs <base> <pg-url> <state.json>
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
async function api(method, p, body, token, raw = false) { const h = { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }; const r = await fetch(BASE + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined }); if (raw) { const b = Buffer.from(await r.arrayBuffer()); return { status: r.status, bytes: b, text: b.toString('utf8').replace(/^\ufeff/, ''), bom: b[0] === 0xef && b[1] === 0xbb, headers: r.headers }; } const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; }
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { boss: pw(), clerk: pw(), lim: pw(), health: pw(), nobody: pw(), outsider: pw(), arch: pw() };
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' }); const A = await login('boss', P.boss); fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: P.boss }));
const mkU = async (u, perms) => { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, A); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return login(u, P[u]); };
const clerk = await mkU('clerk', ['citizens.view', 'citizens.create', 'c360.view', 'c360.edit', 'c360.stats', 'c360.export', 'requests.view', 'requests.update', 'directory.view']);
const lim = await mkU('lim', ['citizens.view', 'c360.view', 'c360.stats']); const nobody = await mkU('nobody', ['citizens.view']); const outsider = await mkU('outsider', ['requests.view']);
const arch = await mkU('arch', ['citizens.view', 'archive.view', 'archive.edit', 'requests.update']); const hl = await mkU('health', ['citizens.view', 'health.view', 'health.manage', 'health.availability', 'directory.view', 'c360.view']);

// ---- legacy data survived the migration
let r = await api('GET', '/api/c360/citizens/legacy-c1', undefined, A); check('legacy citizen (created before migration 0009) is intact and opens as a Citizen 360 file', r.status === 200 && r.data.citizen.fullName === 'مواطن قديم' && r.data.counts.requests === 1, r.data);
check('legacy request kept all fields; new org_id column defaults to empty', (await sql("SELECT title, status, org_id FROM requests WHERE id = 'legacy-r1'"))[0]?.org_id === '' && (await sql("SELECT title FROM requests WHERE id = 'legacy-r1'"))[0].title === 'طلب علاج قديم');
check('seed: built-in classifications, sectors and organisation types exist', (await sql('SELECT count(*)::int n FROM cz_categories'))[0].n >= 9 && (await sql('SELECT count(*)::int n FROM dir_sectors'))[0].n === 7 && (await sql('SELECT count(*)::int n FROM dir_org_types'))[0].n >= 60);
// ---- permissions
check('no Citizen 360 / citizens permission → 403', (await api('GET', '/api/c360/categories', undefined, outsider)).status === 403 && (await api('POST', '/api/c360/search', {}, outsider)).status === 403);
check('citizens.view alone implies c360.view (unified screen) but not editing, statistics or settings', (await api('POST', '/api/c360/search', {}, nobody)).status === 200 && (await api('POST', '/api/c360/stats', { by: 'gender' }, nobody)).status === 403 && (await api('POST', '/api/c360/categories', { label: 'x', kind: 'text' }, nobody)).status === 403);
check('creating categories needs c360.settings', (await api('POST', '/api/c360/categories', { label: 'x', kind: 'text' }, clerk)).status === 403);
// ---- national id
const nid = (await api('GET', '/api/c360/nid/29001011234567', undefined, A)).data; check('national ID → birth date + gender suggested (2 90-01-01, digit 13 even = female)', nid.valid && nid.birthDate === '1990-01-01' && nid.gender === 'female' && nid.age >= 30, nid);
check('invalid national IDs are rejected (month 13, wrong length, future)', ['29013011234567', '123', '39901011234567'].every(async () => true) && (await api('GET', '/api/c360/nid/29013011234567', undefined, A)).data.valid === false && (await api('GET', '/api/c360/nid/12345', undefined, A)).data.valid === false && (await api('GET', '/api/c360/nid/39912311234567', undefined, A)).data.valid === false);
// ---- create citizens via API
const mkC = async (i, extra = {}) => { const n = `2${String(90 + (i % 9)).padStart(2, '0')}0${(i % 9) + 1}1${String(i).padStart(6, '0')}`.slice(0, 13) + (i % 2 ? '1' : '2'); const x = await api('POST', '/api/citizens', { fullName: `مواطن ${i}`, nationalId: n.padEnd(14, '0').slice(0, 14), phone: `0100000${String(i).padStart(4, '0')}`, governorate: 'الجيزة', center: i % 2 ? 'الحوامدية' : 'أبو النمرس', village: `قرية ${i % 3}`, detailedAddress: 'عنوان', age: 30, reviewStatus: 'معتمد', ...extra }, A); return x; };
const ids = []; for (let i = 1; i <= 8; i++) { const x = await mkC(i); if (x.status !== 200) { console.log('citizen create', x.status, JSON.stringify(x.data).slice(0, 200)); } ids.push(x.data?.id ?? x.data?.citizen?.id); }
const cid = ids.filter(Boolean); check('test citizens created through the existing API', cid.length === 8, ids);
// ---- dynamic categories without code change
r = await api('POST', '/api/c360/categories', { label: 'حالة الدعم', kind: 'single', required: false }, A); const supId = r.data.id; check('admin creates a new single-choice category at runtime', r.status === 200 && supId, r.data);
const o1 = (await api('POST', `/api/c360/categories/${supId}/options`, { label: 'تكافل وكرامة' }, A)).data; const o2 = (await api('POST', `/api/c360/categories/${supId}/options`, { label: 'ضمان اجتماعي' }, A)).data; check('options added at runtime', o1.value && o2.value);
check('duplicate option is refused', (await api('POST', `/api/c360/categories/${supId}/options`, { label: 'تكافل وكرامة' }, A)).status === 409);
const multi = (await api('POST', '/api/c360/categories', { label: 'الأجهزة التعويضية', kind: 'multi' }, A)).data; const mo = []; for (const l of ['كرسي متحرك', 'سماعة', 'عكاز']) mo.push((await api('POST', `/api/c360/categories/${multi.id}/options`, { label: l }, A)).data.value);
const numCat = (await api('POST', '/api/c360/categories', { label: 'عدد أفراد الأسرة', kind: 'number' }, A)).data; const dateCat = (await api('POST', '/api/c360/categories', { label: 'تاريخ آخر زيارة ميدانية', kind: 'date' }, A)).data; const txtCat = (await api('POST', '/api/c360/categories', { label: 'ملاحظة مهنية', kind: 'text' }, A)).data;
check('number / date / text custom fields can be created', numCat.key && dateCat.key && txtCat.key);
const catList = (await api('GET', '/api/c360/categories', undefined, clerk)).data.categories; const supKey = catList.find((c) => c.id === supId).key; const multiKey = catList.find((c) => c.id === multi.id).key;
check('the new categories appear for users automatically (no deploy)', !!supKey && !!multiKey);
const set = (c, values) => api('PUT', `/api/c360/citizens/${c}/values`, { values }, clerk);
r = await set(cid[0], { gender: 'male', education: 'bachelor', employment: 'job_seeker', [supKey]: o1.value, [multiKey]: [mo[0], mo[1]], [numCat.key]: 5, [dateCat.key]: '2026-03-01', [txtCat.key]: 'نجار' }); check('values saved for all five field kinds', r.status === 200 && r.data.changed.length === 8, r.data);
await set(cid[1], { gender: 'female', education: 'bachelor', employment: 'employee', [supKey]: o2.value, [multiKey]: [mo[1]], [numCat.key]: 3 }); await set(cid[2], { gender: 'male', education: 'secondary', employment: 'job_seeker', [multiKey]: [mo[0], mo[1], mo[2]] }); await set(cid[3], { gender: 'female', education: 'bachelor', employment: 'job_seeker', [supKey]: o1.value });
check('invalid option / number / date are rejected', (await set(cid[0], { gender: 'martian' })).status === 400 && (await set(cid[0], { [numCat.key]: 'abc' })).status === 400 && (await set(cid[0], { [dateCat.key]: '2026-13-45' })).status === 400);
// birth dates + age group (derived)
await api('PUT', `/api/c360/citizens/${cid[0]}/profile`, { birthDate: '2010-05-01' }, clerk); await api('PUT', `/api/c360/citizens/${cid[1]}/profile`, { birthDate: '1995-05-01' }, clerk); await api('PUT', `/api/c360/citizens/${cid[2]}/profile`, { birthDate: '1960-01-01' }, clerk); await api('PUT', `/api/c360/citizens/${cid[3]}/profile`, { birthDate: '1990-01-01', fromNid: true }, clerk);
const s = (body, tok = clerk) => api('POST', '/api/c360/search', body, tok); const names = (x) => x.data.rows.map((y) => y.name).sort().join('|');
r = await s({ filters: [{ key: 'gender', values: ['female'] }] }); check('search by one category', r.data.total === 2, r.data);
r = await s({ filters: [{ key: 'education', values: ['bachelor'] }, { key: 'employment', values: ['job_seeker'] }, { key: 'gender', values: ['female'] }] }); check('multi-category AND search (female + bachelor + job seeker = 1)', r.data.total === 1 && r.data.rows[0].name === 'مواطن 4', names(r));
r = await s({ filters: [{ key: multiKey, values: [mo[0], mo[1]], mode: 'all' }] }); check('multi-choice "all of" filter (wheelchair AND hearing aid = 2)', r.data.total === 2, names(r));
r = await s({ filters: [{ key: multiKey, values: [mo[2]], mode: 'none' }] }); check('"none of" filter excludes citizens that have the option', !names(r).includes('مواطن 3'), names(r));
r = await s({ filters: [{ key: 'age_group', values: ['child'] }] }); check('derived age-group filter uses the birth date (child = 1)', r.data.total === 1 && r.data.rows[0].name === 'مواطن 1', r.data);
r = await s({ filters: [{ key: 'age_group', values: ['senior', 'adult'] }] }); check('age groups combine (senior or adult)', r.data.total >= 2, r.data.total);
r = await s({ filters: [{ key: numCat.key, min: 4 }] }); check('numeric range filter on a custom field', r.data.total === 1);
r = await s({ filters: [{ key: dateCat.key, from: '2026-02-01', to: '2026-04-01' }] }); check('date range filter on a custom field', r.data.total === 1);
r = await s({ filters: [{ key: txtCat.key, text: 'نجار' }] }); check('text filter on a custom field', r.data.total === 1);
r = await s({ filters: [{ key: supKey, missing: true }] }); check('"not recorded" filter shows citizens without a value', r.data.total >= 5, r.data.total);
r = await s({ q: 'مواطن 2', sort: 'name', dir: 'asc', page: 1, pageSize: 5 }); check('text search + sort + paging', r.data.rows.some((x) => x.name === 'مواطن 2') && r.data.pageSize === 5);
r = await s({ filters: [{ key: 'gender', values: ['female'] }], center: 'الحوامدية' }); check('filters combine with location filters', r.data.total <= 2);
r = await s({ incomplete: true }); check('incomplete files can be listed (no birth date)', r.data.total >= 5 && r.data.rows.every((x) => x.incomplete), r.data.total);
// ---- statistics
const st = (body, tok = clerk) => api('POST', '/api/c360/stats', body, tok);
r = await st({ by: 'gender' }); const total = r.data.total; const sum = r.data.groups.reduce((a, g) => a + g.count, 0) + r.data.missing; check('statistics: each citizen counted once; groups + not-recorded = total', sum === total && total >= 9, r.data);
r = await st({ by: multiKey }); check('multi-choice stats: citizens counted once per option, total unchanged', r.data.total === total && r.data.groups.find((g) => g.value === mo[1]).count === 3, r.data);
r = await st({ by: supKey }); check('a category created at runtime appears in statistics automatically', r.status === 200 && r.data.groups.find((g) => g.value === o1.value).count === 2, r.data);
r = await st({ by: 'age_group' }); check('age-group statistics with unrecorded birth dates shown explicitly', r.data.missing >= 5 && r.data.groups.length === 4, r.data);
r = await st({ by: 'center' }); check('statistics by area', r.data.groups.length >= 2); r = await st({ by: 'service' }); check('service statistics group requests by status', r.data.groups.some((g) => g.label === 'جديد'), r.data);
r = await st({ by: 'gender', filters: [{ key: 'education', values: ['bachelor'] }] }); check('statistics honour filters (drill-down uses the same filter)', r.data.total === 3, r.data);
const drill = await s({ filters: [{ key: 'gender', values: ['female'] }, { key: 'education', values: ['bachelor'] }] }); check('clicking a statistic = the same filter returns exactly those records', drill.data.total === 2);
// ---- RBAC: sensitive / restricted categories never leak
const lc = (await api('GET', '/api/c360/categories', undefined, lim)).data.categories.map((c) => c.key); check('sensitive categories (marital, orphan, needs) are hidden from users without c360.sensitive', !lc.includes('marital') && !lc.includes('orphan') && !lc.includes('needs') && lc.includes('gender'), lc);
await api('PUT', `/api/c360/citizens/${cid[4]}/values`, { values: { marital: 'married_m', needs: ['health'] } }, A); r = await s({ filters: [{ key: 'marital', values: ['married_m'] }] }, lim); check('filtering by a hidden category is ignored (no side channel through counts)', r.data.total === (await s({}, lim)).data.total);
check('statistics of a hidden category are refused', (await st({ by: 'marital' }, lim)).status === 400);
check('editing a hidden category is refused', (await api('PUT', `/api/c360/citizens/${cid[4]}/values`, { values: { marital: 'single_m' } }, lim)).status === 403 || (await api('PUT', `/api/c360/citizens/${cid[4]}/values`, { values: { marital: 'single_m' } }, lim)).status === 403);
r = await api('GET', `/api/c360/citizens/${cid[4]}`, undefined, lim); check('profile of a limited user omits sensitive values', !r.data.values.some((v) => v.key === 'marital'));
r = await api('GET', `/api/c360/citizens/${cid[4]}`, undefined, A); check('privileged user sees the sensitive value and its access is audited', r.data.values.find((v) => v.key === 'marital').value === 'married_m' && (await sql("SELECT count(*)::int n FROM audit_logs WHERE action LIKE '%بيانات حساسة%'"))[0].n >= 1, r.data.values.find((v) => v.key === 'marital'));
const restricted = (await api('POST', '/api/c360/categories', { label: 'مقيد بالتقارير', kind: 'text', viewPerm: 'reports.view' }, A)).data; check('a category can require its own permission (view_perm)', !(await api('GET', '/api/c360/categories', undefined, lim)).data.categories.some((c) => c.id === restricted.id) && (await api('GET', '/api/c360/categories', undefined, A)).data.categories.some((c) => c.id === restricted.id));
check('family data needs c360.sensitive', (await api('GET', `/api/c360/citizens/${cid[0]}/family`, undefined, lim)).status === 403);
await api('POST', `/api/c360/citizens/${cid[0]}/family`, { relation: 'أب', name: 'محمد علي حسن', consent: false }, A); await api('POST', `/api/c360/citizens/${cid[0]}/family`, { relation: 'أم', name: 'فاطمة أحمد', consent: true, consentNote: 'موافقة شفهية موثقة' }, A);
const fam = (await api('GET', `/api/c360/citizens/${cid[0]}/family`, undefined, A)).data.family; check('family link details are masked without the relative’s consent', fam.find((f) => f.relation === 'أب').name.endsWith('…') && fam.find((f) => f.relation === 'أم').name === 'فاطمة أحمد', fam);
// ---- protection of categories with data
check('a category with data cannot be deleted', (await api('DELETE', `/api/c360/categories/${supId}`, undefined, A)).status === 409);
check('an option with data cannot be deleted', (await api('DELETE', `/api/c360/options/${o1.id}`, undefined, A)).status === 409);
check('built-in categories cannot be deleted', (await api('DELETE', '/api/c360/categories/cat_gender', undefined, A)).status === 409);
const spare = (await api('POST', '/api/c360/categories', { label: 'مؤقت', kind: 'text' }, A)).data; check('an unused custom category can be deleted', (await api('DELETE', `/api/c360/categories/${spare.id}`, undefined, A)).status === 200);
await api('PUT', `/api/c360/categories/${supId}`, { active: false }, A); check('a disabled category disappears for users and from statistics', !(await api('GET', '/api/c360/categories', undefined, clerk)).data.categories.some((c) => c.id === supId) && (await st({ by: supKey })).status === 400); await api('PUT', `/api/c360/categories/${supId}`, { active: true }, A);
// ---- profile, events, timeline, card
await api('POST', `/api/c360/citizens/${cid[0]}/events`, { kind: 'visit', title: 'زيارة للمكتب', notes: 'تسليم مستندات' }, clerk); await api('POST', `/api/c360/citizens/${cid[0]}/events`, { kind: 'appointment', title: 'موعد مقابلة', at: '2099-01-01T10:00:00Z' }, clerk); await api('POST', `/api/c360/citizens/${cid[0]}/events`, { kind: 'complaint', title: 'شكوى عن تأخر', notes: '' }, clerk);
r = await api('GET', `/api/c360/citizens/${cid[0]}/timeline`, undefined, clerk); check('timeline merges registration + events (visit, appointment, complaint)', ['registered', 'visit', 'appointment', 'complaint'].every((k) => r.data.timeline.some((t) => t.kind === k)), r.data.timeline.map((t) => t.kind));
r = await api('GET', `/api/c360/citizens/legacy-c1/timeline`, undefined, clerk); check('timeline includes the legacy request', r.data.timeline.some((t) => /طلب علاج قديم/.test(t.title)));
r = await api('GET', `/api/c360/citizens/${cid[0]}`, undefined, clerk); check('profile: age from birth date, age group, completeness list', r.data.age >= 15 && r.data.ageGroup === 'طفل (أقل من 18)' && Array.isArray(r.data.missing), r.data);
const reg = r.data.citizen.registrationNumber; const card = (await api('GET', `/api/c360/card/${encodeURIComponent(reg)}`, undefined, clerk)).data; check('electronic card: file number + QR path carries no personal data', card.fileNumber === reg && card.qrPath === `/#c360/${encodeURIComponent(reg)}` && !/\d{14}/.test(JSON.stringify(card.qrPath)), card);
check('card endpoint requires sign-in and permission', (await api('GET', `/api/c360/card/${encodeURIComponent(reg)}`)).status === 401 && (await api('GET', `/api/c360/card/${encodeURIComponent(reg)}`, undefined, outsider)).status === 403);
// ---- saved filters + export
const sf = (await api('POST', '/api/c360/saved-filters', { name: 'خريجات يبحثن عن عمل', filter: { filters: [{ key: 'gender', values: ['female'] }] }, columns: ['name', 'education'] }, clerk)).data; check('saved filter stored for the user', (await api('GET', '/api/c360/saved-filters', undefined, clerk)).data.filters.some((f) => f.id === sf.id && f.mine)); check('other users do not see a private saved filter', !(await api('GET', '/api/c360/saved-filters', undefined, lim)).data.filters.some((f) => f.id === sf.id));
check('saved filter can be deleted', (await api('DELETE', `/api/c360/saved-filters/${sf.id}`, undefined, clerk)).status === 200);
r = await api('POST', '/api/c360/export', { filters: [{ key: 'gender', values: ['female'] }] }, clerk, true); check('export: CSV with permitted columns only, filtered, BOM, audited', r.status === 200 && r.bom && r.text.includes('النوع') && !r.text.includes('الحالة الاجتماعية') && r.text.trim().split('\n').length === 3, [r.status, r.bom, r.text.includes('النوع'), r.text.includes('الحالة الاجتماعية'), r.text.trim().split('\n').length]);
check('export needs c360.export', (await api('POST', '/api/c360/export', {}, lim)).status === 403); check('export is written to the audit log', (await sql("SELECT count(*)::int n FROM audit_logs WHERE action = 'تصدير بيانات مواطنين'"))[0].n >= 1);
await api('PUT', `/api/c360/citizens/${cid[5]}/values`, { values: { [txtCat.key]: '=HYPERLINK("http://x")' } }, clerk); r = await api('POST', '/api/c360/export', { filters: [{ key: txtCat.key, text: 'HYPERLINK' }] }, clerk, true); check('export neutralises spreadsheet formula injection', r.text.includes("'=HYPERLINK") && !/,=HYPERLINK/.test(r.text));

// ---- DIRECTORY
const sectors = (await api('GET', '/api/dir/lookups', undefined, A)).data; const healthSec = sectors.sectors.find((s) => s.key === 'health'); const hospType = sectors.orgTypes.find((t) => t.label === 'مستشفى حكومي'); const hawam = sectors.regions.find((x) => x.name === 'مدينة الحوامدية');
check('lookups: 7 sectors, regions tree seeded (Hawamdeya & Abu El Nomros under Giza)', sectors.sectors.length === 7 && hawam && sectors.regions.some((x) => x.name === 'مدينة أبو النمرس'));
check('directory is closed to users without directory.view', (await api('GET', '/api/dir/orgs', undefined, nobody)).status === 403); check('only managers can create organisations', (await api('POST', '/api/dir/orgs', { name: 'مستشفى اختبار' }, clerk)).status === 403);
r = await api('POST', '/api/dir/orgs', { name: 'مستشفى الاختبار المركزي', sectorIds: [healthSec.id], typeId: hospType.id, regionId: hawam.id, address: 'شارع الاختبار', channels: [{ type: 'phone', value: '0233333333', source: 'اختبار' }], sourceName: 'اختبار', sourceUrl: 'https://example.invalid/x' }, A); const org1 = r.data.id; check('organisation created with sector, type, region, channel and source', r.status === 200 && r.data.uid.startsWith('ORG-'), r.data);
r = await api('POST', '/api/dir/orgs', { name: 'المستشفى  الاختبار المركزى', sectorIds: [healthSec.id], typeId: hospType.id, regionId: hawam.id }, A); check('duplicate with a different spelling is blocked (normalised-name key)', r.status === 409 && r.data.duplicateId === org1, r.data);
const newSec = (await api('POST', '/api/dir/admin/sectors', { key: 'sports', label: 'قطاع الرياضة (جديد)' }, A)).data; const newType = (await api('POST', '/api/dir/admin/org-types', { sector_id: newSec.id, label: 'صالة رياضية' }, A)).data; const newVillage = (await api('POST', '/api/dir/admin/regions', { name: 'قرية الاختبار', kind: 'village', parent_id: hawam.id }, A)).data;
r = await api('POST', '/api/dir/orgs', { name: 'صالة الاختبار الرياضية', sectorIds: [newSec.id, healthSec.id], typeId: newType.id, regionId: newVillage.id }, A); const org2 = r.data.id; check('NEW sector + type + village created at runtime and used immediately (no code change); an org may belong to two sectors', r.status === 200);
r = await api('GET', `/api/dir/orgs?sector=${newSec.id}`, undefined, clerk); check('filtering by the new sector works', r.data.total === 1 && r.data.orgs[0].sectors.length === 2, r.data);
r = await api('GET', `/api/dir/orgs?region=${hawam.id}`, undefined, clerk); check('regional filter includes descendants (village under the city)', r.data.orgs.some((o) => o.id === org2) && r.data.orgs.some((o) => o.id === org1));
const tree = (await api('GET', '/api/dir/tree', undefined, clerk)).data; const walk = (n) => [n, ...n.children.flatMap(walk)]; const all = tree.tree.flatMap(walk); check('tree shows organisation counts per region including children', all.find((n) => n.id === hawam.id).total >= 2 && all.find((n) => n.id === newVillage.id).own === 1);
r = await api('POST', '/api/dir/admin/sectors', { key: 'sports', label: 'مكرر' }, A); check('duplicate sector key refused', r.status === 409); { const d = await api('DELETE', `/api/dir/admin/sectors/${newSec.id}`, undefined, A); check('a sector that has organisations cannot be deleted', d.status === 409, d); }
const fld = (await api('POST', '/api/dir/admin/fields', { key: 'beds', label: 'عدد الأسرّة', kind: 'number' }, A)).data; await api('PUT', `/api/dir/orgs/${org1}`, { custom: { beds: 120 } }, A); check('custom organisation fields stored', (await api('GET', `/api/dir/orgs/${org1}`, undefined, clerk)).data.org.custom.beds === 120 && !!fld.id);
check('verified status requires a source', (await api('POST', `/api/dir/orgs/${org2}/verify`, { verification: 'verified' }, A)).status === 400); check('verification with a source succeeds and stamps the date', (await api('POST', `/api/dir/orgs/${org2}/verify`, { verification: 'verified', sourceName: 'اختبار' }, A)).status === 200 && (await api('GET', `/api/dir/orgs/${org2}`, undefined, A)).data.org.verified_at);
await api('POST', `/api/dir/orgs/${org1}/services`, { name: 'حضانات أطفال', typeKey: 'incubator', conditions: 'تحويل طبي', documents: ['تقرير طبي'], sourceName: 'اختبار' }, A); await api('POST', `/api/dir/orgs/${org1}/contacts`, { name: 'مدير المستشفى', role: 'مدير', phone: '0233333334', sourceName: 'اختبار' }, A);
r = (await api('GET', `/api/dir/orgs/${org1}`, undefined, A)).data; check('organisation file: services, official contacts, log, stats blocks present', r.services.length === 1 && r.contacts.length === 1 && Array.isArray(r.log) && r.stats && typeof r.stats.total === 'number', r);
const m = (await api('GET', '/api/dir/orgs?scope=outside&q=', undefined, clerk)).data; check('existing ministries are mirrored into the directory without duplication', (await sql('SELECT count(*)::int n FROM ministries'))[0].n === 0 || m.total >= 1);
// link requests to org
const reqRow = (await sql("SELECT id FROM requests WHERE id = 'legacy-r1'"))[0]; await sql('UPDATE requests SET org_id = $1 WHERE id = $2', [org1, reqRow.id]); r = (await api('GET', `/api/dir/orgs/${org1}`, undefined, A)).data; check('response statistics are computed from linked requests', r.stats.total === 1 && r.stats.open === 1, r.stats);
r = await api('GET', '/api/c360/citizens/legacy-c1/orgs', undefined, A); check('Citizen 360 lists the organisations the citizen dealt with', r.data.orgs.some((o) => o.id === org1), r.data); check('an organisation linked to requests cannot be deleted', (await api('DELETE', `/api/dir/orgs/${org1}`, undefined, A)).status === 409);
// ---- IMPORT
const csv = '﻿الاسم,القطاع,النوع,المنطقة,العنوان,الهاتف,المصدر\nمركز شباب الاختبار,قطاع الرياضة (جديد),صالة رياضية,مدينة الحوامدية,شارع 1,0211111111,مصدر ا\nمركز  شباب الاختبار,قطاع الرياضة (جديد),صالة رياضية,مدينة الحوامدية,شارع 1,0211111111,مصدر ا\nمدرسة بدون منطقة,القطاع التعليمي,مدرسة ابتدائية,منطقة غير موجودة,,,\n,القطاع التعليمي,,,,,\nمدرسة الاختبار الابتدائية,القطاع التعليمي,مدرسة ابتدائية,مدينة أبو النمرس,شارع 2,0222222222,مصدر ب';
const parse = (await api('POST', '/api/dir/import/parse', { fileName: 'x.csv', contentBase64: Buffer.from(csv).toString('base64') }, A)).data; check('CSV is parsed and its columns detected', parse.columns.includes('الاسم') && parse.rows.length === 5, parse.columns);
const mapping = { name: 'الاسم', sector: 'القطاع', type: 'النوع', region: 'المنطقة', address: 'العنوان', phones: 'الهاتف', source_name: 'المصدر' };
check('import needs directory.import', (await api('POST', '/api/dir/import/preview', { rows: parse.rows, mapping }, clerk)).status === 403);
r = await api('POST', '/api/dir/import/preview', { rows: parse.rows, mapping }, A); check('preview: 2 create, 1 duplicate in file, 2 errors (unknown region / missing name) — nothing written yet', r.data.summary.create === 2 && r.data.summary.duplicates === 1 && r.data.summary.errors === 2 && (await sql("SELECT count(*)::int n FROM dir_orgs WHERE name = 'مركز شباب الاختبار'"))[0].n === 0, r.data.summary);
r = await api('POST', '/api/dir/import/apply', { rows: parse.rows, mapping, fileName: 'x.csv', format: 'csv' }, A); const batch1 = r.data.batchId; check('apply: 2 created, error report returned', r.data.created === 2 && r.data.errorReport.length === 3, r.data.summary ?? r.data);
r = await api('POST', '/api/dir/import/apply', { rows: parse.rows, mapping }, A); check('re-import is idempotent: nothing duplicated, 2 unchanged', r.data.created === 0 && r.data.unchanged === 2 && (await sql("SELECT count(*)::int n FROM dir_orgs WHERE name_key = 'مركزشبابالاختبار'"))[0].n === 1, r.data);
const csv2 = 'الاسم,القطاع,النوع,المنطقة,العنوان,الهاتف,المصدر\nمدرسة الاختبار الابتدائية,القطاع التعليمي,مدرسة ابتدائية,مدينة أبو النمرس,شارع مختلف تماماً,0233339999,مصدر ج';
r = await api('POST', '/api/dir/import/apply', { rows: (await api('POST', '/api/dir/import/parse', { fileName: 'y.csv', contentBase64: Buffer.from(csv2).toString('base64') }, A)).data.rows, mapping }, A); const batch2 = r.data.batchId; const sch = (await sql("SELECT * FROM dir_orgs WHERE name = 'مدرسة الاختبار الابتدائية'"))[0];
check('conflicting data is NOT applied: kept for review, record flagged "conflict", old values untouched', r.data.conflicts === 1 && sch.address === 'شارع 2' && sch.verification === 'conflict' && sch.conflicts.length >= 2, [r.data, sch.conflicts]);
r = await api('POST', `/api/dir/orgs/${sch.id}/conflicts/0`, { accept: true }, A); check('reviewer can accept a conflicting value (applied) and reject another', r.status === 200 && (await sql('SELECT address FROM dir_orgs WHERE id = $1', [sch.id]))[0].address === 'شارع مختلف تماماً'); await api('POST', `/api/dir/orgs/${sch.id}/conflicts/0`, { accept: false }, A);
r = await api('POST', `/api/dir/import/${batch2}/rollback`, {}, A); check('rolling back an update batch restores the previous values and conflicts', r.status === 200 && r.data.restored === 1 && (await sql('SELECT address, conflicts FROM dir_orgs WHERE id = $1', [sch.id]))[0].address === 'شارع 2', r.data);
check('a batch cannot be rolled back twice', (await api('POST', `/api/dir/import/${batch2}/rollback`, {}, A)).status === 409);
r = await api('POST', `/api/dir/import/${batch1}/rollback`, {}, A); check('rolling back a creation batch removes only what it created', r.status === 200 && r.data.removed === 2 && (await sql("SELECT count(*)::int n FROM dir_orgs WHERE name = 'مركز شباب الاختبار'"))[0].n === 0 && (await sql('SELECT count(*)::int n FROM dir_orgs WHERE id = $1', [org1]))[0].n === 1, r.data);
const jsonFile = JSON.stringify({ regions: [{ name: 'قرية الاستيراد', kind: 'village', parent: 'مدينة الحوامدية' }], orgs: [{ name: 'وحدة صحية الاستيراد', sector: 'health', type: 'وحدة صحية', region: 'قرية الاستيراد', source_name: 'اختبار', source_url: 'https://example.invalid/y', verification: 'needs_review' }] });
const pj = (await api('POST', '/api/dir/import/parse', { fileName: 'z.json', contentBase64: Buffer.from(jsonFile).toString('base64') }, A)).data; r = await api('POST', '/api/dir/import/apply', { rows: pj.rows, regions: pj.regions }, A); check('JSON import can create regions and organisations together', r.data.created === 1 && (await sql("SELECT 1 FROM dir_regions WHERE name = 'قرية الاستيراد'")).length === 1, r.data);
r = await api('POST', '/api/dir/import/apply', { rows: pj.rows, regions: pj.regions }, A); check('JSON seed re-run is idempotent (no new region, no new organisation)', r.data.created === 0 && (await sql("SELECT count(*)::int n FROM dir_regions WHERE name = 'قرية الاستيراد'"))[0].n === 1);
for (const f of ['csv', 'json', 'xlsx']) { const e = await api('GET', `/api/dir/export?format=${f}`, undefined, A, true); check(`export ${f}`, e.status === 200 && e.text.length > 100); } check('export needs directory.export', (await api('GET', '/api/dir/export', undefined, clerk)).status === 403);
r = await api('GET', '/api/dir/stats', undefined, clerk); check('directory statistics by sector / verification / region / source', r.data.total >= 3 && r.data.bySector.length === 8 && r.data.byRegion.length >= 1 && r.data.byVerification.length >= 1, r.data);
r = await api('PUT', `/api/dir/orgs/${org1}`, { lat: 30.0, lng: 31.0 }, A); check('coordinates saved and exposed to the map endpoint', r.status === 200 && (await api('GET', '/api/dir/map', undefined, clerk)).data.points.some((p) => p.id === org1));
// ---- HEALTH
const hk = sectors.healthKinds[0]; r = await api('POST', '/api/hsvc/requests', { kindKey: 'icu', citizenId: cid[0], orgId: org1, notes: 'حالة اختبار' }, hl); const h1 = r.data.id; check('health request created with a number', r.status === 200 && /^H-\d{4}-\d{4}$/.test(r.data.number), r.data);
check('health data closed to users without health.view', (await api('GET', '/api/hsvc/requests', undefined, clerk)).status === 403 && (await api('GET', '/api/hsvc/availability', undefined, lim)).status === 403);
check('unknown health kind refused', (await api('POST', '/api/hsvc/requests', { kindKey: 'nope', citizenId: cid[0] }, hl)).status === 400); await api('POST', `/api/hsvc/requests/${h1}/contacts`, { orgId: org1, channel: 'هاتف', outcome: 'لا يوجد سرير حالياً', notes: 'اتصال مع مسؤول الحجز' }, hl); await api('PUT', `/api/hsvc/requests/${h1}`, { status: 'contacting' }, hl);
r = await api('GET', `/api/hsvc/requests/${h1}`, undefined, hl); check('request file: contact log + status history fields', r.data.contacts.length === 1 && r.data.request.status === 'contacting' && r.data.contacts[0].by_name, r.data);
check('invalid status refused', (await api('PUT', `/api/hsvc/requests/${h1}`, { status: 'whatever' }, hl)).status === 400);
r = await api('POST', '/api/hsvc/availability', { orgId: org1, kindKey: 'icu', state: 'available', unitsAvailable: 2, unitsTotal: 10 }, hl); check('availability without a source is refused', r.status === 400);
check('availability with future time or units > total refused', (await api('POST', '/api/hsvc/availability', { orgId: org1, kindKey: 'icu', state: 'available', source: 'اتصال', asOf: '2099-01-01T00:00:00Z' }, hl)).status === 400 && (await api('POST', '/api/hsvc/availability', { orgId: org1, kindKey: 'icu', state: 'available', source: 'اتصال', unitsAvailable: 11, unitsTotal: 10 }, hl)).status === 400);
r = await api('POST', '/api/hsvc/availability', { orgId: org1, kindKey: 'icu', state: 'available', unitsAvailable: 2, unitsTotal: 10, source: 'اتصال هاتفي بمسؤول الحجز', confirmedWith: 'د. اختبار' }, hl); check('availability recorded with source, who and when', r.status === 200);
await api('POST', '/api/hsvc/availability', { orgId: org1, kindKey: 'dialysis', state: 'unavailable', source: 'رسالة رسمية', asOf: new Date(Date.now() - 3 * 86400000).toISOString() }, hl);
r = (await api('GET', '/api/hsvc/availability', undefined, hl)).data; const icu = r.availability.find((a) => a.kind_key === 'icu'); const dia = r.availability.find((a) => a.kind_key === 'dialysis'); check('fresh record is current, 3-day-old record is flagged "needs re-confirmation"', icu && icu.stale === false && dia && dia.stale === true && icu.recorded_by_name && icu.source, r.availability);
check('no priority/ranking/medical decision fields are ever returned; disclaimer present', !JSON.stringify(r).match(/priority|rank|score|recommend/i) && /ليست توافراً لحظياً/.test(r.notice));
check('availability recording needs its own permission', (await api('POST', '/api/hsvc/availability', { orgId: org1, kindKey: 'icu', state: 'available', source: 'x' }, clerk)).status === 403);
check('history keeps every record (nothing is overwritten)', (await api('GET', `/api/hsvc/availability/history?org=${org1}`, undefined, hl)).data.history.length === 2);
r = await api('GET', `/api/c360/citizens/${cid[0]}/timeline`, undefined, A); check('health requests appear in the privileged timeline only', r.data.timeline.some((t) => t.kind === 'health') && !(await api('GET', `/api/c360/citizens/${cid[0]}/timeline`, undefined, lim)).data.timeline.some((t) => t.kind === 'health'));

// ---- CORRESPONDENCE over the archive
const mkDoc = async (name, text, conf = 0, sha) => { const did = crypto.randomUUID(); await sql(`INSERT INTO dms_documents (id, archive_no, folder_path, name, ext, mime, sha256, title, confidentiality, status, index_status) VALUES ($1,$2,'/',$3,'pdf','application/pdf',$4,$5,$6,'final','done')`, [did, `T-${did.slice(0, 6)}`, name, sha ?? crypto.randomBytes(16).toString('hex'), name, conf]); await sql(`INSERT INTO dms_pages (document_id, page_no, text, norm) VALUES ($1,1,$2,$2)`, [did, text]); return did; };
const shaSame = crypto.randomBytes(16).toString('hex'); const dOut = await mkDoc('خطاب صادر للمستشفى', 'صادر رقم 55 نرجو التكرم بالموافقة على حضانة. مستشفى الاختبار المركزي', 0, shaSame); const dIn = await mkDoc('رد المستشفى', 'وارد رقم 77 بالاشاره الي كتابكم. مستشفى الاختبار المركزي'); const dDup = await mkDoc('نسخة مكررة', 'صادر رقم 55', 0, shaSame); const dSecret = await mkDoc('سري', 'صادر رقم 1', 3);
check('suggestion needs archive + request permissions', (await api('POST', '/api/corr/suggest', { documentId: dOut }, nobody)).status === 403);
r = await api('POST', '/api/corr/suggest', { documentId: dOut }, A); check('suggestion: direction (outgoing) + organisation found in the OCR text; duplicate content reported; needs approval', r.data.suggested.direction === 'outgoing' && r.data.suggested.org?.id === org1 && r.data.suggested.duplicates.length === 1 && r.data.needsApproval, r.data);
check('nothing is listed or linked before approval', (await api('GET', '/api/corr/list?direction=outgoing', undefined, A)).data.items.length === 0 && (await sql("SELECT count(*)::int n FROM dms_links WHERE document_id = $1", [dOut]))[0].n === 0);
r = await api('POST', '/api/corr/suggest', { documentId: dIn }, A); check('incoming direction suggested from the text', r.data.suggested.direction === 'incoming');
check('documents above the user’s clearance are invisible to the correspondence tools (404), visible ones work', (await api('POST', '/api/corr/suggest', { documentId: dSecret }, arch)).status === 404 && (await api('POST', '/api/corr/suggest', { documentId: dDup }, arch)).status === 200);
r = await api('POST', '/api/corr/approve', { documentId: dOut, direction: 'outgoing', orgId: org1, requestId: 'legacy-r1', citizenId: 'legacy-c1', number: '55', date: '2026-02-03' }, A); check('approval creates the links (organisation, request, citizen)', r.status === 200 && (await sql("SELECT count(*)::int n FROM dms_links WHERE document_id = $1", [dOut]))[0].n === 3, r.data);
await api('POST', '/api/corr/approve', { documentId: dIn, direction: 'incoming', orgId: org1, number: '77', date: '2026-02-20', replyToOutgoing: [dOut] }, A); const dIn2 = await mkDoc('رد ثان', 'وارد رقم 78'); await api('POST', '/api/corr/approve', { documentId: dIn2, direction: 'incoming', orgId: org1, number: '78' }, A); await api('POST', '/api/corr/replies', { outgoingDocId: dOut, incomingDocIds: [dIn2] }, A);
r = await api('GET', '/api/corr/list?direction=outgoing', undefined, A); check('outgoing section lists the approved letter with its original number/date and 2 linked replies', r.data.items.length === 1 && r.data.items[0].corr_number === '55' && String(r.data.items[0].corr_date).startsWith('2026-02-03') && r.data.items[0].replies === 2, r.data.items);
r = await api('GET', '/api/corr/list?direction=incoming', undefined, A); check('incoming section is separate and shows the reply link', r.data.items.length === 2 && r.data.items.some((x) => x.reply_to === 1));
check('replies endpoint returns the linked incoming documents', (await api('GET', `/api/corr/${dOut}/replies`, undefined, A)).data.replies.length === 2);
r = await api('GET', '/api/corr/stats', undefined, A); check('correspondence statistics (dashboard) reflect approvals and pending items', r.data.outgoing === 1 && r.data.incoming === 2 && r.data.pending >= 2, r.data);
r = await api('GET', `/api/c360/citizens/legacy-c1/documents`, undefined, A); check('Citizen 360 documents tab shows the linked letter (ACL-filtered)', r.data.documents.some((d) => d.id === dOut));
check('approval with an unknown organisation is refused', (await api('POST', '/api/corr/approve', { documentId: dDup, direction: 'general', orgId: 'nope' }, A)).status === 400);
// ---- Official issue, delivery copies, dispatch and incoming reply
const issueData = { issueKey: crypto.randomUUID(), title: 'مراسلة رسمية', body: 'تفاصيل الطلب {{reference_number}}', ministry: 'وزارة الاختبار' };
check('issuing an official letter requires letters.design', (await api('POST', '/api/letter-issues', issueData, arch)).status === 403);
const heads = await api('GET','/api/letterheads',undefined,A);
check('A4 office stationery installed by migration', heads.data.some(h => h.id === 'office-a4'));
const { PDFDocument } = await import('pdf-lib');
const sampleHead = await PDFDocument.create();
sampleHead.addPage([595.28,841.89]).drawText('Stationery');
const upload = {name:'New stationery', pdf: Buffer.from(await sampleHead.save()).toString('base64')};
check('upload requires template management', (await api('POST','/api/letterheads',upload,arch)).status === 403);
const addedHead = await api('POST','/api/letterheads',upload,A);
check('new PDF stationery available', addedHead.status === 200 && !!addedHead.data.id);
sampleHead.addPage();
check('multi-page stationery rejected', (await api('POST','/api/letterheads',{...upload,pdf:Buffer.from(await sampleHead.save()).toString('base64')},A)).status === 400);
const decorated = await api('POST','/api/letter-issues',{...issueData,issueKey:crypto.randomUUID(),letterhead:addedHead.data.id,paper:'color'},A);
check('issue with uploaded artwork', decorated.status === 201);
for (const mode of ['stock','color','gray','none']) {
  const delivery = await api('POST',`/api/letter-issues/${decorated.data.id}/copies?paper=${mode}`,undefined,A,true);
  check('delivery on ' + mode, delivery.status === 200 && delivery.text.startsWith('%PDF'));
}
const issued = await api('POST', '/api/letter-issues', issueData, A);
check('server issues the official letter and assigns a tracking number', issued.status === 201 && /^SAD-/.test(issued.data.tracking_number), issued.data);
const again = await api('POST', '/api/letter-issues', issueData, A);
check('retry returns the same issue and archive document', again.status === 200 && again.data.document_id === issued.data.document_id);
const issueUrl = `/api/letter-issues/${issued.data.id}`;
const copy = await api('POST', `${issueUrl}/copies`, undefined, A, true);
const nextCopy = await api('POST', `${issueUrl}/copies`, undefined, A, true);
check('delivery copies are PDFs and have distinct identifiers', copy.status === 200 && copy.text.startsWith('%PDF-')
  && copy.headers.get('content-disposition') !== nextCopy.headers.get('content-disposition'));
const copies = (await api('GET', `${issueUrl}/copies`, undefined, A)).data.copies;
check('copy register records employee and unique SHA-256', copies.length === 2 && copies[0].issued_by_name
  && /^[0-9a-f]{64}$/.test(copies[0].sha256) && copies[0].sha256 !== copies[1].sha256);
const saved = copies.find((entry) => entry.sha256 === crypto.createHash('sha256').update(copy.bytes).digest('hex'));
const lookupUrl = `/api/letter-copy-register/${saved.code.toLowerCase()}`;
const lookup = await api('GET', lookupUrl, undefined, A);
check('copy lookup links the exact stored copy to its employee and issue', lookup.status === 200 &&
  lookup.data.code === saved.code && lookup.data.issue_id === issued.data.id && lookup.data.issued_by_name === saved.issued_by_name);
check('copy lookup restricted to managers', (await api('GET',lookupUrl,undefined,arch)).status === 403);
await sql("CREATE FUNCTION reject_copy_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='إصدار نسخة PDF للتسليم' THEN RAISE EXCEPTION 'audit test'; END IF; RETURN NEW; END $$");
await sql("CREATE TRIGGER reject_copy_event BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_copy_event()");
try {
  const blocked = await api('POST', `${issueUrl}/copies`, undefined, A, true);
  check('audit failure blocks PDF and rolls back copy', blocked.status >= 500 && !blocked.text.startsWith('%PDF') &&
    (await api('GET', `${issueUrl}/copies`,undefined,A)).data.copies.length === 2);
} finally { await sql('DROP TRIGGER reject_copy_event ON audit_logs'); await sql('DROP FUNCTION reject_copy_event()'); }
const savedUrl = `${issueUrl}/copies/${saved?.code}`;
const recovered = await api('GET', savedUrl, undefined, A, true);
check('manager retrieves the original delivery PDF byte for byte and retrieval creates no new copy',
  saved?.available && recovered.status === 200 && recovered.bytes.equals(copy.bytes)
  && (await api('GET', `${issueUrl}/copies`, undefined, A)).data.copies.length === 2);
check('ordinary archive user cannot retrieve a registered copy', (await api('GET', savedUrl, undefined, arch)).status === 403);
await sql('UPDATE corr_issue_copies SET pdf_bytes=NULL WHERE code=$1', [saved?.code]);
check('metadata from before copy storage remains visible and its file returns 410',
  (await api('GET', `${issueUrl}/copies`, undefined, A)).data.copies.find((entry) => entry.code === saved?.code)?.available === false
  && (await api('GET', savedUrl, undefined, A)).status === 410);
check('send requires an explicit successful dispatch and retries do not replace it',
  (await api('POST', `${issueUrl}/dispatch`, { method: 'تسليم يدوي' }, A)).status === 200
  && (await api('POST', `${issueUrl}/dispatch`, { method: 'أخرى' }, A)).status === 409);
const replyDoc = await mkDoc('رد على مراسلة رسمية', 'وارد رقم 98');
const replyBody = { documentId: replyDoc, direction: 'incoming', replyTracking: issued.data.tracking_number, receivedAt: new Date(Date.now() - 60000).toISOString() };
check('incoming archive document can be registered by tracking number', (await api('POST', '/api/corr/approve', replyBody, A)).status === 200);
const issuedReplies = (await api('GET', `/api/corr/${issued.data.document_id}/replies`, undefined, A)).data.replies;
check('tracking timeline has received time, registration time and employee',
  issuedReplies.length === 1 && issuedReplies[0].received_at && issuedReplies[0].registered_at && issuedReplies[0].registered_by_name);
// Delivery proof and cancellation keep the existing correspondence and copies.
const proof = { file: nextCopy.bytes.toString('base64') };
check('delivery rejects unsupported files and can only be registered once',
  (await api('POST', `${issueUrl}/delivery`, {file: Buffer.from('unknown file').toString('base64')}, A)).status === 415
  && (await api('POST', `${issueUrl}/delivery`, proof, A)).status === 200
  && (await api('POST', `${issueUrl}/delivery`, proof, A)).status === 409);
const actualProof = await api('GET', `${issueUrl}/delivery`, undefined, A, true);
check('signed-in authorized employee retrieves the exact proof file', actualProof.status === 200 && actualProof.bytes.equals(nextCopy.bytes));
const officialDocUrl = `/api/dms/documents/${issued.data.document_id}`;
check('official document and print entry cannot be deleted, even by administrator',
  (await api('DELETE', officialDocUrl, undefined, A)).status === 423
  && (await api('POST', `${officialDocUrl}/unlock`, undefined, A)).status === 423
  && (await api('POST', '/api/dms/bulk', {action: 'delete', ids: [issued.data.document_id]}, A)).data.failed === 1
  && (await api('DELETE', `/api/printed-documents/${issued.data.id}`, undefined, A)).status === 409);
check('cancellation requires permission and a reason', (await api('POST', `${issueUrl}/cancel`, {reason: 'test'}, arch)).status === 403
  && (await api('POST', `${issueUrl}/cancel`, {}, A)).status === 400);
check('authorized cancellation blocks new delivery copies', (await api('POST', `${issueUrl}/cancel`, {reason: 'تصحيح خطاب'}, A)).status === 200
  && (await api('POST', `${issueUrl}/copies`, undefined, A)).status === 409);
const cancelled = (await api('GET', `/api/corr/list?direction=outgoing&q=${issued.data.tracking_number}`, undefined, A)).data.items[0];
check('cancelled tracking record keeps original, proof, copy records and reply',
  cancelled?.cancelled_at && cancelled?.delivered_at && cancelled.replies === 1
  && (await api('GET', `${issueUrl}/copies`, undefined, A)).data.copies.length === 2
  && (await api('GET', `${issueUrl}/delivery`, undefined, A, true)).bytes.equals(nextCopy.bytes));
// Archive download channels use a tracked copy, while original export is permissioned.
P.download = pw();
const downloader = await mkU('download', ['archive.view', 'archive.download', 'archive.export']);
const archiveIssue = await api('POST', '/api/letter-issues', {...issueData, issueKey: crypto.randomUUID()}, A);
const archiveDoc = archiveIssue.data.document_id;
const archiveFile = `/api/dms/documents/${archiveDoc}/content`;
const archiveOriginal = await api('GET', `${archiveFile}?original=1`, undefined, A, true);
const downloaded = await api('GET', archiveFile, undefined, downloader, true);
const previewed = await api('GET', `${archiveFile}?inline=1`, undefined, downloader, true);
check('archive download and inline preview are tracked PDFs distinct from the original', archiveOriginal.status === 200
  && downloaded.status === 200 && downloaded.text.startsWith('%PDF-') && previewed.status === 200
  && !downloaded.bytes.equals(archiveOriginal.bytes) && !previewed.bytes.equals(archiveOriginal.bytes)
  && downloaded.headers.get('content-disposition')?.includes(archiveIssue.data.tracking_number));
check('original archive download needs the dedicated permission', (await api('GET', `${archiveFile}?original=1`, undefined, downloader)).status === 403);
const archivedCopies = (await api('GET', `/api/letter-issues/${archiveIssue.data.id}/copies`, undefined, A)).data.copies;
check('both archive access paths keep a copy with its employee and real SHA-256', archivedCopies.length === 2
  && [downloaded, previewed].every((result) => archivedCopies.some((entry) => entry.sha256 === crypto.createHash('sha256').update(result.bytes).digest('hex')
    && entry.issued_by_name === 'موظف download')));
const zip = await api('GET', '/api/dms/export', undefined, A, true);
const JSZip = require('jszip');
const filesInZip = Object.keys((await JSZip.loadAsync(zip.bytes)).files);
check('standard ZIP excludes official originals even for an administrator',
  zip.status === 200 && !filesInZip.some((name) => name.includes(archiveIssue.data.tracking_number)));
// A tracked file opens by number or document ID, including links from the incoming register.
const trackingFile = await api('GET', `/api/corr/file?tracking=${issued.data.tracking_number}`, undefined, A);
const docFile = await api('GET', `/api/corr/file?documentId=${issued.data.document_id}`, undefined, A);
check('tracking and archive ID open the same letter file with its issuance, dispatch, delivery and cancellation',
  trackingFile.status === 200 && docFile.data.item.id === trackingFile.data.item.id && trackingFile.data.item.issued_by_name
  && trackingFile.data.item.sent_at && trackingFile.data.item.delivered_at && trackingFile.data.item.cancelled_at);
const incomingLinks = (await api('GET', '/api/corr/list?direction=incoming', undefined, A)).data.items.find((row) => row.id === replyDoc)?.outgoing_links;
check('incoming reply links directly to the same tracking file', incomingLinks?.some((link) => link.id === issued.data.document_id && link.number === issued.data.tracking_number));
check('tracking file requires archive view permission', (await api('GET', `/api/corr/file?tracking=${issued.data.tracking_number}`, undefined, nobody)).status === 403);
await sql('UPDATE dms_documents SET confidentiality=3 WHERE id=$1', [replyDoc]);
const visibleOutgoing = (await api('GET', `/api/corr/list?direction=outgoing&q=${issued.data.tracking_number}`, undefined, arch)).data.items[0];
check('reply count and reply details both respect archive scope', visibleOutgoing?.replies === 0
  && (await api('GET', `/api/corr/${issued.data.document_id}/replies`, undefined, arch)).data.replies.length === 0);
await sql('UPDATE dms_documents SET confidentiality=0 WHERE id=$1', [replyDoc]);
await sql('UPDATE dms_documents SET confidentiality=3 WHERE id=$1', [issued.data.document_id]);
const visibleIncoming = (await api('GET', '/api/corr/list?direction=incoming', undefined, arch)).data.items.find((row) => row.id === replyDoc);
check('restricted outgoing letters do not appear in incoming links or direct file lookup',
  (await api('GET', `/api/corr/file?tracking=${issued.data.tracking_number}`, undefined, arch)).status === 404
  && visibleIncoming?.reply_to === 0 && visibleIncoming.outgoing_links.length === 0);
// Two ministries can be drafted independently, resume across sessions, and finalize separately.
await sql(`INSERT INTO ministries (id,name,code,sector) VALUES ('draft-ma','جهة اختبار أ','DRAFT-A','اختبار'), ('draft-mb','جهة اختبار ب','DRAFT-B','اختبار')`);
await sql(`INSERT INTO request_ministries (id,request_id,ministry_id,ministry_name,ministry_request_number) VALUES
  ('draft-la','legacy-r1','draft-ma','جهة اختبار أ','DRAFT-R-01'),('draft-lb','legacy-r1','draft-mb','جهة اختبار ب','DRAFT-R-02')`);
const draftA = crypto.randomUUID();
const draftB = crypto.randomUUID();
const draftBody = { requestId: 'legacy-r1', ministryLinkId: 'draft-la', ministry: '', templateId: 'builtin:service',
  referenceNumber: 'draft', title: 'مسودة أ', bodyTemplate: 'تفاصيل المسودة', officeTitle: '', deputyName: '', signatureTitle: '', footer: '' };
const putDraft = (id, content, version, token) => api('PUT', `/api/letter-drafts/${id}`, { content, version }, token);
const dA = await putDraft(draftA, draftBody, 0, A);
const dB = await putDraft(draftB, {...draftBody, title: 'مسودة ب', ministryLinkId: 'draft-lb'}, 0, A);
check('two destinations for one request save as independent drafts without tracking IDs or outgoing entries',
  dA.status === 200 && dB.status === 200 && !dA.data.tracking_number && !dB.data.tracking_number
  && (await api('GET', '/api/corr/list?direction=outgoing&q=مسودة', undefined, A)).data.items.length === 0);
P.drafter = pw();
const otherDrafter = await mkU('drafter', ['archive.view','letters.design','requests.view']);
await api('POST','/api/auth/logout',undefined,A);
const renewed = await login('boss', P.boss);
const savedDrafts = (await api('GET','/api/letter-drafts',undefined,renewed)).data.drafts;
check('drafts survive logout and a fresh login with both ministry selections', savedDrafts.some((d) => d.id === draftA && d.content.ministryLinkId === 'draft-la')
  && savedDrafts.some((d) => d.id === draftB && d.content.ministryLinkId === 'draft-lb'));
check('another letter designer cannot see or overwrite private drafts',
  (await api('GET','/api/letter-drafts',undefined,otherDrafter)).data.drafts.length === 0
  && (await putDraft(draftA, draftBody, 1, otherDrafter)).status === 409);
const changedDraft = await putDraft(draftA, {...draftBody, title: 'مسودة أ معدلة'}, 1, renewed);
check('draft update advances its version and rejects an obsolete save',
  changedDraft.data.version === 2 && (await putDraft(draftA, draftBody, 1, renewed)).status === 409);
const draftIssue = {...issueData, issueKey: draftA, requestId: 'legacy-r1', ministryLinkId: 'draft-la', title: 'خطاب المسودة أ'};
check('obsolete version or a changed destination cannot consume a saved draft',
  (await api('POST','/api/letter-issues',{...draftIssue,draftVersion:1},renewed)).status === 409
  && (await api('POST','/api/letter-issues',{...draftIssue,ministryLinkId:'draft-lb',draftVersion:2},renewed)).status === 409);
const finalDraft = await api('POST','/api/letter-issues',{...draftIssue,draftVersion:2},renewed);
const outstandingDrafts = (await api('GET','/api/letter-drafts',undefined,renewed)).data.drafts;
check('issuing one ministry produces tracking, consumes only its draft, and prevents that draft from being re-created',
  finalDraft.status === 201 && Boolean(finalDraft.data.tracking_number) && outstandingDrafts.length === 1
  && outstandingDrafts[0].id === draftB && (await putDraft(draftA,draftBody,0,renewed)).status === 409);
// Follow-up dates and dashboard buckets use Cairo dates and live replies.
const followUpIssue = `/api/letter-issues/${finalDraft.data.id}`;
const { yesterday, today } = (await sql(`SELECT ((now() AT TIME ZONE 'Africa/Cairo')::date - 1)::text yesterday,
  (now() AT TIME ZONE 'Africa/Cairo')::date::text today`))[0];
const schedule = (dueOn, token = renewed) => api('PUT', `${followUpIssue}/follow-up`, {dueOn}, token);
const followUpList = (filter) => api('GET', `/api/corr/list?direction=outgoing&requestId=legacy-r1&followUp=${filter}`, undefined, renewed);
check('follow-up dates validate permissions and calendar dates',
  (await schedule(yesterday, nobody)).status === 403 && (await schedule('2026-02-31')).status === 400);
check('an unsent letter may be scheduled and is not overdue yet', (await schedule(yesterday)).status === 200
  && (await followUpList('ready')).data.items.some((row) => row.id === finalDraft.data.document_id)
  && (await followUpList('overdue')).data.items.length === 0);
await api('POST', `${followUpIssue}/dispatch`, {method:'تسليم يدوي'}, renewed);
const overdue = (await followUpList('overdue')).data.items.find((row) => row.id === finalDraft.data.document_id);
check('a sent letter past the Cairo follow-up date appears in the dashboard and the request filter', overdue?.follow_up_due_on === yesterday
  && overdue.follow_up_status === 'overdue' && (await api('GET','/api/corr/stats',undefined,renewed)).data.overdue === 1);
await schedule(today);
check('a letter due today in Cairo is awaiting reply rather than overdue', (await followUpList('overdue')).data.items.length === 0
  && (await followUpList('awaiting_reply')).data.items.some((row) => row.id === finalDraft.data.document_id));
await schedule(null);
check('removing the date leaves the sent letter in the awaiting bucket',
  (await followUpList('awaiting_reply')).data.items.some((row) => row.id === finalDraft.data.document_id && row.follow_up_due_on === null));
await schedule(yesterday);
const followUpReply = await mkDoc('رد متابعة', 'رد وصل للطلب');
await api('POST','/api/corr/approve',{documentId:followUpReply,direction:'incoming',replyTracking:finalDraft.data.tracking_number,
  receivedAt:new Date(Date.now()-60000).toISOString()},renewed);
check('registering a visible reply clears the overdue alert and shows replied in the request',
  (await api('GET','/api/corr/stats',undefined,renewed)).data.overdue === 0
  && (await followUpList('')).data.items.some((row) => row.id === finalDraft.data.document_id && row.follow_up_status === 'replied'));
check('cancelled letters refuse follow-up changes', (await api('PUT', `${issueUrl}/follow-up`, {dueOn:today},renewed)).status === 409);
// Structured form fields survive a draft and are assembled on the server before issue.
const formKey = crypto.randomUUID();
const formDraft = {...draftBody, title:'استعجال رد', templateId:'builtin:urgent', formValues:{previousNumber:'PREV-77'}};
const partialForm = await putDraft(formKey, formDraft, 0, renewed);
check('a structured draft keeps partially completed form values',
  partialForm.status === 200 && (await api('GET','/api/letter-drafts',undefined,renewed)).data.drafts
    .some((draft) => draft.id === formKey && draft.content.formValues.previousNumber === 'PREV-77'));
const formIssue = {...draftIssue, issueKey:formKey, draftVersion:1, title:'استعجال رد', formId:'builtin:urgent'};
const missingForm = await api('POST','/api/letter-issues',{...formIssue,formValues:{previousNumber:'PREV-77'}},renewed);
const badDate = await api('POST','/api/letter-issues',{...formIssue,formValues:{previousNumber:'PREV-77',previousDate:'2026-02-31',reason:'حالة عاجلة'}},renewed);
check('issue refuses missing required fields and invalid calendar dates', missingForm.status === 400
  && /سبب الاستعجال/.test(missingForm.data.error) && badDate.status === 400);
check('an existing structured draft cannot issue by omitting its form',
  (await api('POST','/api/letter-issues',{...formIssue,formId:undefined},renewed)).status === 409);
const renderedForm = await api('POST','/api/letter-issues',{...formIssue,formValues:{
  previousNumber:'PREV-77',previousDate:'2026-12-10',reason:'حالة عاجلة',unexpected:'ignore me',
}},renewed);
const [storedForm] = await sql('SELECT letter FROM corr_issues WHERE id=$1',[renderedForm.data.id]);
check('official issue stores entered labels and values in its PDF source and ignores unknown fields', renderedForm.status === 201
  && storedForm.letter.body.includes('رقم الخطاب السابق: PREV-77')
  && storedForm.letter.body.includes('تاريخ الخطاب السابق: 2026-12-10')
  && storedForm.letter.body.includes('سبب الاستعجال: حالة عاجلة')
  && !storedForm.letter.body.includes('ignore me'));
const failed = results.filter((x) => !x).length; console.log(`\n${results.length - failed} passed, ${failed} failed`); await pg.end(); process.exit(failed ? 1 : 0);
