// A narrow fail-fast check of the actual staged install tree. Never print secret values.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2]);
const findings = [];
let files = 0;
function walk(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    const relative = path.relative(root, full).split(path.sep).join('/');
    if (item.isSymbolicLink()) { findings.push(relative + ' (symbolic link)'); continue; }
    if (item.isDirectory()) {
      if ((['.git', '.system_db', '.system_db_dms', 'pgdata'].includes(item.name.toLowerCase()) || relative.toLowerCase() === 'config') &&
          !relative.includes('/node_modules/')) findings.push(relative + ' (private directory)');
      walk(full);
      continue;
    }
    if (!item.isFile()) { findings.push(relative + ' (unexpected entry)'); continue; }
    files++;
    if (/^(?:\.env(?:\..*)?|poms\.env|pg-superuser\.txt|\.session_secret|\.backup_key)$/i.test(item.name) ||
        /\.(?:pfx|p12|key|sqlite3?|dump)$/i.test(item.name)) {
      findings.push(relative + ' (sensitive filename)');
    }
    if (!/\.(?:m?js|cjs|json|pem|ps1|txt|html|conf|ini|sql|xml|ya?ml)$/i.test(item.name)) continue;
    if (fs.statSync(full).size > 40 * 1024 * 1024) continue;
    const contents = fs.readFileSync(full, 'utf8');
    if (/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\s*[A-Za-z0-9+/]{36}/.test(contents) ||
        /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,}|sk-proj-[A-Za-z0-9_-]{40,})\b/.test(contents)) {
      findings.push(relative + ' (potential credential)');
    }
  }
}
walk(root);
if (findings.length) {
  for (const finding of findings) console.error(finding);
  throw new Error('Installer secret scan failed');
}
console.log('Installer staging scan: ' + files + ' files; no matching credential patterns or private files');
