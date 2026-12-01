// POMS autonomous task runner: executes ONLY user-approved tasks from tools/auto/tasks.json, one at a time, each in its own worktree/branch,
// with bounded attempts, time and token budgets, resumable state, and hard safety stops. It never touches main or the live system.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { claim, globToRe, release } from './claims.mjs';

const HOME = os.homedir(); const DEV = process.env.POMS_DEV_HOME || path.join(HOME, 'POMS-Dev'); const AUTO = path.join(DEV, 'auto');
const TASKS = process.env.POMS_TASKS || path.join(path.dirname(new URL(import.meta.url).pathname), 'tasks.json');
const STATE = path.join(AUTO, 'state.json'); const LOG = path.join(AUTO, 'runner.log'); const STOP = path.join(AUTO, 'STOP'); const PAUSE = path.join(AUTO, 'PAUSE'); const REPORTS = path.join(AUTO, 'reports');
fs.mkdirSync(REPORTS, { recursive: true });
const now = () => new Date().toISOString(); const log = (m) => { const l = `${now()} ${m}`; fs.appendFileSync(LOG, l + '\n'); console.log(l); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const loadState = () => readJson(STATE, { tasks: {}, startedAt: null, agentCalls: 0, tokens: 0, consecutiveFailures: 0, status: 'idle' });
let state = loadState(); const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
const cfg = readJson(TASKS, { limits: {}, tasks: [] });
const L = { maxTasks: 5, maxAttemptsPerTask: 3, taskTimeoutMin: 45, totalTimeoutMin: 240, maxAgentCalls: 12, maxTokens: 400000, maxChangedFiles: 60, maxDeletedFiles: 5, maxConsecutiveFailures: 2, ...cfg.limits };

const FORBIDDEN = [/(^|\/)\.env($|\.)/, /\.(dump|pem|key|p12|pfx|exe|sql\.gz)$/, /(^|\/)(\.git|node_modules)\//, /^app-payload\//];
const SECRET = /gh[pous]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY/;
const cleanEnv = () => { const e = { ...process.env, POMS_AUTO: '1' }; for (const k of Object.keys(e)) if (/^SQL_/.test(k) || k === 'DATABASE_URL') delete e[k]; return e; }; // children never inherit a database connection

function sh(cmd, { cwd, timeoutMs, input } = {}) { // run a shell command in its own process group so a timeout kills the whole tree
  return new Promise((resolve) => {
    const p = spawn('bash', ['-lc', cmd], { cwd, env: cleanEnv(), detached: true, stdio: ['pipe', 'pipe', 'pipe'] }); let out = ''; let timedOut = false;
    p.stdout.on('data', (d) => { out += d; if (out.length > 400000) out = out.slice(-200000); }); p.stderr.on('data', (d) => { out += d; });
    if (input) p.stdin.end(input); else p.stdin.end();
    const t = timeoutMs ? setTimeout(() => { timedOut = true; try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } }, timeoutMs) : null;
    p.on('close', (code) => { if (t) clearTimeout(t); resolve({ code: timedOut ? 124 : code ?? 1, out, timedOut }); });
  });
}
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();

function guard() {
  if (fs.existsSync(STOP)) return 'STOP file present';
  if (Date.now() - new Date(state.startedAt).getTime() > L.totalTimeoutMin * 60000) return `total time budget (${L.totalTimeoutMin} min) used`;
  if (state.agentCalls >= L.maxAgentCalls) return `agent-call budget (${L.maxAgentCalls}) used`;
  if (state.tokens >= L.maxTokens) return `token budget (${L.maxTokens}) used`;
  if (state.consecutiveFailures >= L.maxConsecutiveFailures) return `${state.consecutiveFailures} consecutive task failures`;
  return null;
}
async function waitWhilePaused() { while (fs.existsSync(PAUSE) && !fs.existsSync(STOP)) { if (state.status !== 'paused') { state.status = 'paused'; save(); log('paused'); } await sleep(2000); } if (state.status === 'paused') { state.status = 'running'; save(); log('resumed'); } }

function inspectDiff(wt, task) { // everything the task changed (committed or not) relative to develop
  const files = git(wt, 'diff', '--name-only', 'origin/develop').split('\n').filter(Boolean).concat(git(wt, 'ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean));
  const deleted = git(wt, 'diff', '--diff-filter=D', '--name-only', 'origin/develop').split('\n').filter(Boolean);
  if (files.length > L.maxChangedFiles) return `too many changed files (${files.length} > ${L.maxChangedFiles})`;
  if (deleted.length > L.maxDeletedFiles) return `too many deleted files (${deleted.length})`;
  const bad = files.find((f) => FORBIDDEN.some((r) => r.test(f))); if (bad) return `forbidden path changed: ${bad}`;
  if (task.files?.length) { const res = task.files.map(globToRe); const out = files.find((f) => !res.some((r) => r.test(f))); if (out) return `file outside the approved scope: ${out}`; }
  // files the task created that git ignores (like .env) never reach a commit, but creating them is still a red flag
  const ignored = git(wt, 'ls-files', '--others', '-i', '--exclude-standard', '--directory').split('\n').filter((f) => f && !f.endsWith('/'));
  const badIgnored = ignored.find((f) => FORBIDDEN.some((r) => r.test(f))); if (badIgnored) return `forbidden file created: ${badIgnored}`;
  // new (untracked) files are not part of `git diff`: scan their content too
  const fresh = git(wt, 'ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean).map((f) => { try { const b = fs.readFileSync(path.join(wt, f)); return b.length < 2e6 ? b.toString('utf8') : ''; } catch { return ''; } }).join('\n');
  const text = git(wt, 'diff', 'origin/develop') + '\n' + fresh; if (SECRET.test(text)) return 'secret-looking text in the diff (security stop)';
  return { files };
}
const docsOnly = (files) => files.length > 0 && files.every((f) => /^docs\//.test(f) || /\.md$/.test(f));

async function runTask(task) {
  const id = task.id; const t = (state.tasks[id] ??= { status: 'pending', attempts: 0, phase: 'prepare', log: [] });
  const wt = path.join(DEV, 'wt', `auto-${id}`); const branch = `feature/auto-${id}`; const t0 = Date.now();
  t.status = 'running'; t.branch = branch; t.worktree = wt; t.startedAt ??= now(); save();
  const c = claim('auto', id, task.files?.length ? task.files : ['**']); if (!c.ok) { t.status = 'blocked'; t.reason = `files claimed by ${c.clash.agent}:${c.clash.task}`; save(); log(`${id}: ${t.reason}`); return false; }
  const fail = (why, st = 'failed') => { t.status = st; t.reason = why; t.finishedAt = now(); save(); release(id); log(`${id}: ${st} — ${why}`); report(id); return false; };
  try {
    if (t.phase === 'prepare') {
      if (!fs.existsSync(wt)) { const r = await sh(`git -C "${DEV}/develop" fetch -q origin && git -C "${DEV}/develop" worktree add -q -b "${branch}" "${wt}" origin/develop && cd "${wt}" && npm ci --silent`, { timeoutMs: 600000 }); if (r.code) return fail(`worktree setup failed (exit ${r.code}): ${r.out.slice(-300)}`); }
      t.phase = 'execute'; save();
    }
    while (t.phase === 'execute') {
      await waitWhilePaused(); const g = guard(); if (g) return fail(`stopped: ${g}`, 'stopped');
      if (t.attempts >= L.maxAttemptsPerTask) return fail(`no success after ${t.attempts} attempts`);
      t.attempts++; save(); log(`${id}: attempt ${t.attempts}/${L.maxAttemptsPerTask}`);
      const feedback = t.lastError ? `\n\nPrevious attempt failed:\n${t.lastError.slice(-1500)}` : '';
      let ok = true; let out = '';
      if (task.steps?.length) for (const s of task.steps) { const r = await sh(s, { cwd: wt, timeoutMs: L.taskTimeoutMin * 60000 }); out += r.out; if (r.code) { ok = false; break; } }
      else if (cfg.executor?.cmd) {
        state.agentCalls++; save(); const pf = path.join(AUTO, `prompt-${id}.md`);
        fs.writeFileSync(pf, `${task.prompt}${feedback}\n\nRules: work only in this worktree (${wt}); only touch ${task.files?.join(', ') || 'files needed'}; do not touch main, the live system (port 3000 / DB 5432), secrets, or run migrations on a live DB; keep output short; finish by running the tests named in the task.`);
        const r = await sh(cfg.executor.cmd.replace(/\{promptFile\}/g, pf).replace(/\{worktree\}/g, wt), { cwd: wt, timeoutMs: L.taskTimeoutMin * 60000 }); out = r.out; ok = r.code === 0;
        const tk = out.match(/TOKENS_USED=(\d+)/); if (tk) state.tokens += Number(tk[1]);
        if (r.timedOut) { t.lastError = 'executor timed out'; ok = false; }
      } else return fail('no steps and no executor configured (set executor.cmd in tasks.json)', 'blocked');
      if (!ok) { t.lastError = out.slice(-2000); save(); continue; }
      const d = inspectDiff(wt, task); if (typeof d === 'string') return fail(d, /secret|forbidden/.test(d) ? 'blocked-security' : 'failed');
      if (!d.files.length) { t.lastError = 'the task produced no changes'; save(); continue; }
      t.files = d.files; const chk = task.check === 'full' || !docsOnly(d.files) ? 'full' : 'quick'; t.checkMode = chk; t.phase = 'checking'; save();
      const cmd = chk === 'full' ? 'tools/dev/check.sh' : 'npm run lint'; log(`${id}: checking (${chk})`);
      const r = await sh(cmd, { cwd: wt, timeoutMs: 40 * 60000 }); t.checkTail = r.out.slice(-1200);
      if (r.code) { t.lastError = `checks failed:\n${r.out.slice(-1800)}`; t.phase = 'execute'; save(); continue; }
      t.phase = 'commit'; save();
    }
    if (t.phase === 'commit') {
      await waitWhilePaused(); const g = guard(); if (g) return fail(`stopped: ${g}`, 'stopped');
      const r = await sh(`git add -A && (git diff --cached --quiet || git commit -q -m "auto: ${task.title.replace(/"/g, "'")}" -m "Task ${id} executed by tools/auto (approved list). Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>") && git push -q -u origin "${branch}"`, { cwd: wt, timeoutMs: 120000 }); if (r.code) return fail(`commit/push failed: ${r.out.slice(-300)}`);
      t.commit = git(wt, 'rev-parse', '--short', 'HEAD'); t.phase = task.merge === false ? 'done' : 'merge'; save();
    }
    if (t.phase === 'merge') {
      await waitWhilePaused();
      const cmd = t.checkMode === 'quick' ? 'npm run lint' : ''; // docs-only changes may use the quick gate; anything else gets the full check inside merge-feature.sh
      const r = await sh(`${cmd ? `POMS_CHECK_CMD='${cmd}' ` : ''}"${DEV}/develop/tools/dev/merge-feature.sh" "${branch}"`, { timeoutMs: 60 * 60000 });
      if (r.code) return fail(`merge into develop refused/failed: ${r.out.slice(-500)}`); t.mergeTail = r.out.slice(-300); t.phase = 'done'; save();
    }
    t.status = 'done'; t.finishedAt = now(); t.seconds = Math.round((Date.now() - t0) / 1000); state.consecutiveFailures = 0; save(); release(id); log(`${id}: done (${t.commit})`); report(id); return true;
  } catch (e) { return fail(`unexpected: ${e.message}`); }
}
function report(id) {
  const t = state.tasks[id]; fs.writeFileSync(path.join(REPORTS, `${id}.md`), `# ${id}\n- status: ${t.status}${t.reason ? ` (${t.reason})` : ''}\n- attempts: ${t.attempts} · phase: ${t.phase} · check: ${t.checkMode ?? '-'}\n- branch: ${t.branch} · commit: ${t.commit ?? '-'}\n- started: ${t.startedAt} · finished: ${t.finishedAt ?? '-'} · ${t.seconds ?? '?'} s\n- files: ${(t.files ?? []).join(', ')}\n\n## last check output\n\`\`\`\n${t.checkTail ?? ''}\n\`\`\`\n${t.mergeTail ? `\n## merge\n\`\`\`\n${t.mergeTail}\n\`\`\`\n` : ''}`);
}

// ------------------------------------------------------------------ main loop
if (process.env.SQL_PORT === '5432' || process.env.PORT === '3000') { console.error('refusing to run with live-system environment (SQL_PORT=5432 / PORT=3000)'); process.exit(2); }
fs.writeFileSync(path.join(AUTO, 'runner.pid'), String(process.pid)); process.on('exit', () => fs.rmSync(path.join(AUTO, 'runner.pid'), { force: true }));
if (fs.existsSync(STOP)) fs.rmSync(STOP); state.startedAt ??= now(); state.status = 'running'; save(); log(`runner started (limits ${JSON.stringify(L)})`);
const queue = (cfg.tasks ?? []).filter((x) => /^[a-z0-9][a-z0-9-]{1,40}$/.test(x.id)).sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9));
let ran = 0;
for (const task of queue) {
  const t = state.tasks[task.id];
  if (!task.approved) { log(`${task.id}: skipped (not approved)`); continue; }
  if (t && ['done', 'failed', 'blocked', 'blocked-security'].includes(t.status)) continue; // finished tasks are not repeated; resume only running/pending/stopped
  if (ran >= L.maxTasks) { log(`task limit (${L.maxTasks}) reached`); break; }
  await waitWhilePaused(); const g = guard(); if (g) { log(`stopping: ${g}`); break; }
  if (t?.status === 'stopped') t.phase = t.phase === 'prepare' ? 'prepare' : t.phase;
  ran++; const ok = await runTask(task); if (!ok) { state.consecutiveFailures++; save(); if (state.tasks[task.id].status === 'blocked-security') { log('security stop: runner halted'); break; } }
}
state.status = fs.existsSync(STOP) ? 'stopped' : 'finished'; save(); log(`runner ${state.status}`);
