// Application version: written next to the server bundle at build time (version.json), otherwise read from package.json (development).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface VersionInfo { version: string; commit: string; builtAt: string; channel: string; minClient: string }
let cached: VersionInfo | null = null;
export function versionInfo(): VersionInfo {
  if (cached) return cached;
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const f of [path.join(here, 'version.json'), path.join(here, '..', 'version.json'), path.join(process.cwd(), 'version.json'), path.join(process.cwd(), 'app', 'version.json')]) {
    try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j.version) { cached = { version: String(j.version), commit: String(j.commit ?? ''), builtAt: String(j.builtAt ?? ''), channel: String(j.channel ?? 'prerelease'), minClient: String(j.minClient ?? '4.0.0') }; return cached; } } catch { /* next */ }
  }
  let v = '0.0.0'; try { v = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')).version || v; } catch { /* dev without package.json */ }
  cached = { version: process.env.POMS_VERSION || v, commit: process.env.POMS_COMMIT || '', builtAt: '', channel: 'dev', minClient: '4.0.0' };
  return cached;
}
export const APP_VERSION = () => versionInfo().version;

/** Semantic version compare with pre-release tags: 4.1.0-trial.2 > 4.1.0-trial.1 > 4.0.9; 4.1.0 > 4.1.0-trial.9. Returns -1 | 0 | 1. */
export function cmpVersion(a: string, b: string): number {
  const parse = (v: string) => { const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v.trim().replace(/^v/, '')); if (!m) return null; return { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] }; };
  const x = parse(a), y = parse(b); if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (!x.pre.length && !y.pre.length) return 0; if (!x.pre.length) return 1; if (!y.pre.length) return -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], r = y.pre[i]; if (p === undefined) return -1; if (r === undefined) return 1; if (p === r) continue;
    const pn = /^\d+$/.test(p), rn = /^\d+$/.test(r); if (pn && rn) return Number(p) < Number(r) ? -1 : 1; if (pn) return -1; if (rn) return 1; return p < r ? -1 : 1;
  }
  return 0;
}
