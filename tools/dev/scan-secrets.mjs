// Pre-upload scan: secrets, office data and sensitive file names in (a) a tree, (b) the lines added by a commit range, (c) the whole history. Matches are MASKED in the output (never printed).
//   node tools/dev/scan-secrets.mjs tree <ref>          files of one commit      node tools/dev/scan-secrets.mjs range <rev-range>   added lines        node tools/dev/scan-secrets.mjs history   all added lines of all branches
// Exit 1 when a BLOCKING finding exists. Findings in tests / docs that are synthetic are reported as "review", not blocking, only if they match the allowlist below.
import { execFileSync, spawnSync } from 'node:child_process';
const [mode, arg] = process.argv.slice(2); const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 29 });
const NAME_BLOCK = /(^|\/)\.env($|\.(?!example$)[^/]*)|\.(pem|key|p12|pfx|pomsbak|dump|sqlite3?|pgdump|bak|exe|msi)$|(^|\/)(\.system_db|office-storage|\.dev-storage|pgdata|backups|encrypted_backups)(\/|$)|(^|\/)id_(rsa|ed25519)$|service[-_]?account.*\.json$/i;
const NAME_ALLOW = /^(tests\/e2e\/|docs\/|tools\/|windows\/installer\/.*\.nsi$)/; // test fixtures may be named like this but must be synthetic: still reported
const PATS = [
  ['private-key-block', new RegExp('-----BEGIN [A-Z ]*PRIV' + 'ATE KEY-----'), true]   /* assembled at run time so the pre-push guard does not flag this scanner itself */, ['github-token', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/, true], ['aws-key', /\bAKIA[0-9A-Z]{16}\b/, true],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{30,}/, true], ['slack-token', /\bxox[abprs]-[0-9A-Za-z-]{10,}/, true], ['llm-api-key', /\bsk-(ant-)?[A-Za-z0-9_-]{30,}/, true], ['stripe-live', /\b[sr]k_live_[0-9A-Za-z]{16,}/, true],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, true], ['service-account-json', /"private_key_id"\s*:\s*"[0-9a-f]{20,}"/, true],
  ['db-url-with-password', /\bpostgres(?:ql)?:\/\/[^:\s/@]+:(?!\$|<|\{|%|\*|x{3,}|password|change|secret|placeholder)[^@\s'"`]{6,}@(?!localhost|127\.0\.0\.1)/i, true],
  ['hardcoded-secret', /\b(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)\w*\s*[:=]\s*["'`](?![^"'`]*(\$\{|\$\(|<|change-me|placeholder|example|xxxx|your|test|synthetic|fake|dummy|generated|\.\.\.|process\.env|__))[A-Za-z0-9+/_=-]{16,}["'`]/i, false],
  ['egypt-national-id', /(?<![\d.])[23]\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{7}(?!\d)/, false], ['egypt-mobile', /(?<!\d)01[0125]\d{8}(?!\d)/, false],
  ['personal-email', /\b[A-Za-z0-9._%+-]+@(gmail|yahoo|hotmail|outlook|icloud)\.com\b/i, false],
];
const SYN = /^(tests\/|docs\/|tools\/(ui|dev|auto|legal)\/|windows\/|\.github\/|README|THIRD_PARTY|public\/assets)/;
const found = new Map(); const add = (kind, where, blocking, sample) => { const k = `${kind}|${where}`; const e = found.get(k) ?? { kind, where, blocking, n: 0, sample }; e.n++; found.set(k, e); };
const mask = (s) => s.length <= 8 ? '****' : `${s.slice(0, 4)}…(${s.length})`;
const scanText = (file, text, line0 = 1) => { const lines = text.split('\n'); for (let i = 0; i < lines.length; i++) { const L = lines[i]; if (L.length > 4000) continue; for (const [name, re, hard] of PATS) { const m = re.exec(L); if (!m) continue; const syn = SYN.test(file); add(name, file, hard && !syn || (hard && name === 'private-key-block' && !syn), `${file}:${line0 + i} ${mask(m[0])}`); } } };
if (mode === 'tree') {
  const files = git('ls-tree', '-r', '--name-only', '-z', arg).split('\0').filter(Boolean); let bytes = 0;
  for (const f of files) { if (NAME_BLOCK.test(f)) add('sensitive-file-name', f, !NAME_ALLOW.test(f), f); const size = Number(git('cat-file', '-s', `${arg}:${f}`)); bytes += size; if (size > 5 * 1024 * 1024) add('large-file', f, false, `${f} ${size}`); if (size > 2e6 || /\.(png|jpe?g|webp|woff2?|ico|pdf|zip|gz|node|exe)$/i.test(f)) continue; scanText(f, spawnSync('git', ['show', `${arg}:${f}`], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout ?? ''); }
  console.log(`tree ${arg}: ${files.length} files, ${(bytes / 1048576).toFixed(1)} MB`);
} else {
  const args = mode === 'history' ? ['log', '--all', '-p', '--no-color', '--format=@@@%h', '--diff-filter=AM'] : ['log', ...String(arg).split(/\s+/), '-p', '--no-color', '--format=@@@%h', '--diff-filter=AM']; let file = ''; let commits = 0; let ln = 0;
  for (const L of git(...args).split('\n')) { if (L.startsWith('@@@')) { commits++; continue; } if (L.startsWith('+++ b/')) { file = L.slice(6); if (NAME_BLOCK.test(file)) add('sensitive-file-name', file, !NAME_ALLOW.test(file), file); continue; } if (L.startsWith('@@')) { ln = Number(/\+(\d+)/.exec(L)?.[1] ?? 0) - 1; continue; } if (L.startsWith('+') && !L.startsWith('+++')) { ln++; if (file && !/\.(png|jpe?g|webp|woff2?|ico|pdf)$/i.test(file)) scanText(file, L.slice(1), ln); } else if (!L.startsWith('-')) ln++; }
  console.log(`${mode} ${arg ?? ''}: ${commits} commits`);
}
const all = [...found.values()]; const blocking = all.filter((f) => f.blocking);
const byKind = {}; for (const f of all) (byKind[f.kind] ??= { files: 0, hits: 0, blocking: 0 }, byKind[f.kind].files++, byKind[f.kind].hits += f.n, byKind[f.kind].blocking += f.blocking ? 1 : 0);
console.log('findings by kind (files / hits / blocking files):', JSON.stringify(byKind));
for (const f of blocking.slice(0, 30)) console.log(`BLOCKING ${f.kind} ×${f.n}  ${f.sample}`);
const review = all.filter((f) => !f.blocking && !['egypt-mobile', 'personal-email'].includes(f.kind)).slice(0, 15); for (const f of review) console.log(`review   ${f.kind} ×${f.n}  ${f.sample}`);
process.exit(blocking.length ? 1 : 0);
