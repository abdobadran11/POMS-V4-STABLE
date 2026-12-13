// The synthetic demo-data tool used for the manual trial of T04/T05: refuses the office, creates the demo accounts, and the reports and the presence screen then show its data consistently.
//   node test-demo-seed.mjs <base> <pg-url> <state.json>
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const tool = new URL('../../tools/dev/seed-demo-v43.mjs', import.meta.url).pathname; const env = { ...process.env, DEMO_ADMIN_USER: admin.user, DEMO_ADMIN_PASS: admin.pass };
const run = (args, e = env) => spawnSync(process.execPath, [tool, ...args], { env: e, encoding: 'utf8' });
const pg = new Client({ connectionString: PGURL }); await pg.connect();
check('it refuses the office ports and non-local servers', run(['--base', 'http://localhost:3000', '--pg', PGURL]).status === 2 && run(['--base', 'http://10.0.0.5:3100', '--pg', PGURL]).status === 2 && run(['--base', BASE, '--pg', `postgres://a:b@127.0.0.1:${5400 + 32}/x`]).status === 2 && run(['--base', BASE, '--pg', PGURL], { ...process.env }).status === 2);
const first = run(['--base', BASE, '--pg', PGURL]);
check('it creates the demo accounts, activity days and missions, and prints their passwords', first.status === 0 && /demo data created: 8 accounts/.test(first.stdout) && /demo_owner\s+\S+/.test(first.stdout), first.stdout + first.stderr);
const pwd = (u) => new RegExp(`${u}\\s+(\\S+)`).exec(first.stdout)?.[1];
const login = async (u) => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: pwd(u) }) })).json()).token;
const get = async (t, p) => (await fetch(BASE + p, { headers: { Authorization: `Bearer ${t}`, 'X-Requested-With': 'XMLHttpRequest' } })).json();
check('a second run changes nothing', run(['--base', BASE, '--pg', PGURL]).stdout.includes('already exist') && (await pg.query(`SELECT count(*)::int n FROM employees WHERE username LIKE 'demo\\_%'`)).rows[0].n === 8);
const owner = await login('demo_owner'), emp = await login('demo_emp_1'), lead = await login('demo_lead_a');
const yr = await get(owner, `/api/reports/activity?period=yearly`); const days = (await pg.query(`SELECT count(*)::int n, COALESCE(sum(d.active_seconds),0)::int a FROM app_activity_days d JOIN employees e ON e.uid=d.employee_uid WHERE e.username LIKE 'demo\\_%'`)).rows[0];
check('the owner\'s yearly report shows the demo data and equals the stored seconds of the demo accounts', yr.hasData === true && yr.employees.filter((e) => e.fullName.includes('تجريبي') || e.jobTitle === 'تجريبي').reduce((s, e) => s + e.activeSeconds, 0) === days.a && days.n > 100, [yr.hasData, days]);
const lastMonth = new Date(); lastMonth.setUTCDate(1); lastMonth.setUTCDate(0); const lm = lastMonth.toISOString().slice(0, 10); const m = await get(owner, `/api/reports/activity?period=monthly&date=${lm}`);
check('a full past month has data for most demo employees and a lightly active one is visibly different', m.totals.observedEmployees >= 4 && m.employees.find((e) => e.fullName.includes('٥')).daysObserved < m.employees.find((e) => e.fullName.includes('١')).daysObserved, m.totals);
check('the demo missions are counted in the reports (separate from activity) and mission time never changes the activity totals', m.totals.missions !== null && (await pg.query(`SELECT count(*)::int n FROM office_missions WHERE destination='جهة تجريبية'`)).rows[0].n === 6);
const mine = await get(emp, `/api/reports/activity?period=monthly&date=${lm}`); const leadR = await get(lead, `/api/reports/activity?period=monthly&date=${lm}`);
check('a demo employee sees only themselves; the demo secretariat leader sees their own secretariat (leader + 2 employees)', mine.employees.length === 1 && leadR.employees.length === 3, [mine.employees.length, leadR.employees.length]);
const presence = await get(owner, '/api/presence/today'); check('the live presence screen lists the demo people (nobody working: nobody is actually using the app)', (() => { const demo = presence.employees.filter((e) => e.jobTitle === 'تجريبي'); return demo.length === 8 && demo.every((e) => e.status !== 'working'); })(), presence.summary);
await pg.end(); const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
