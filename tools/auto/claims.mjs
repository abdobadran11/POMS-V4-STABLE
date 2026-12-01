// Shared claim registry so Claude, Codex and the auto-runner never edit the same files at the same time.
// CLI: node tools/auto/claims.mjs claim <agent> <task> <glob,glob> | list | release <task>      File: ~/POMS-Dev/claims.json
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const FILE = path.join(process.env.POMS_DEV_HOME || path.join(os.homedir(), 'POMS-Dev'), 'claims.json');
const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
const save = (c) => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(c, null, 2)); };
export const globToRe = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$');
const overlap = (a, b) => a.some((x) => b.some((y) => { const rx = globToRe(x); const ry = globToRe(y); return rx.test(y) || ry.test(x) || x === y || x.startsWith(y.replace(/\*+.*$/, '')) || y.startsWith(x.replace(/\*+.*$/, '')); }));
export function claim(agent, task, files) {
  const c = load().filter((x) => Date.now() - x.at < 24 * 3600e3); const clash = c.find((x) => x.task !== task && overlap(x.files, files));
  if (clash) return { ok: false, clash }; save([...c.filter((x) => x.task !== task), { agent, task, files, at: Date.now() }]); return { ok: true };
}
export const release = (task) => save(load().filter((x) => x.task !== task));
export const list = () => load();
if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, a, b, c] = process.argv.slice(2);
  if (cmd === 'claim') { const r = claim(a, b, (c || '').split(',').filter(Boolean)); console.log(r.ok ? 'claimed' : `CLASH with ${r.clash.agent}:${r.clash.task} (${r.clash.files.join(',')})`); process.exit(r.ok ? 0 : 1); }
  else if (cmd === 'release') { release(a); console.log('released'); } else console.log(JSON.stringify(list(), null, 2));
}
