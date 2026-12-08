// A rejected background promise must not kill the server process (about forty `void task()` calls exist). Child processes: without the guard Node ends; with it the process lives and logs.
//   npx tsx test-crash-guards.mts
import { spawnSync } from 'node:child_process';
const results: boolean[] = []; const check = (n: string, c: boolean, d: unknown = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const root = new URL('../../', import.meta.url).pathname;
const run = (guard: boolean) => spawnSync('npx', ['tsx', '-e', `${guard ? "import { installCrashGuards } from './server/crashGuards.ts'; installCrashGuards();" : ''}\nvoid Promise.reject(new Error('background task failed: secret-looking detail'));\nsetTimeout(() => { console.log('STILL-ALIVE'); process.exit(0); }, 400);`], { cwd: root, encoding: 'utf8', timeout: 60000 });
const bare = run(false); check('control: WITHOUT the guard an unhandled rejection ends the process (the defect)', bare.status !== 0 && !/STILL-ALIVE/.test(bare.stdout), [bare.status, bare.stdout]);
const guarded = run(true); check('with the guard the process keeps running', guarded.status === 0 && /STILL-ALIVE/.test(guarded.stdout), [guarded.status, guarded.stdout, guarded.stderr.slice(0, 200)]);
check('and the failure is logged, naming the task error', /background task failed/.test(guarded.stderr), guarded.stderr.slice(0, 300));
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
