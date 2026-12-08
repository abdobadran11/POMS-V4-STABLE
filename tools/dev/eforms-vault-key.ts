// Administrator helper for the e-forms vault key (see server/eforms/vaultKeys.ts). It NEVER moves, rewrites or deletes a key and never prints one.
//   npx tsx tools/dev/eforms-vault-key.ts status         where the key lives and whether it is separated from the office data folder
//   npx tsx tools/dev/eforms-vault-key.ts copy-legacy    COPY the legacy <office>/.system_db/.eforms_key into the key directory (the legacy file stays; both keep opening the same credentials)
// Run with the same OFFICE_STORAGE_DIR / POMS_KEY_DIR as the server.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { keyDir } from '../../server/backupKeys.ts';
import { OFFICE_BASE_DIR } from '../../server/storage.ts';
import { describeVaultKey, vaultKeyRing } from '../../server/eforms/vaultKeys.ts';

const legacy = path.join(OFFICE_BASE_DIR, '.system_db', '.eforms_key'); const cmd = process.argv[2] ?? 'status';
if (cmd === 'status') { console.log(JSON.stringify({ ...describeVaultKey(), keys: vaultKeyRing().map((k) => ({ id: k.id, source: k.source })), legacyFile: fs.existsSync(legacy) }, null, 2)); }
else if (cmd === 'copy-legacy') {
  if (!fs.existsSync(legacy)) { console.error('no legacy key file here: nothing to copy'); process.exit(1); }
  const raw = fs.readFileSync(legacy, 'utf-8').trim(); if (raw.length < 32) { console.error('the legacy key file is not a valid key'); process.exit(1); }
  const id = crypto.createHash('sha256').update(crypto.scryptSync(raw, 'poms-eforms-vault-v1', 32)).digest('hex').slice(0, 8); const dir = keyDir(); const dest = path.join(dir, `eforms-${id}.key`);
  if (fs.existsSync(dest)) { console.log(`already copied (key id ${id}); the legacy file was left untouched`); process.exit(0); }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(dir, 0o700); } catch { /* not supported */ }
  fs.writeFileSync(dest, raw, { encoding: 'utf-8', mode: 0o600, flag: 'wx' }); console.log(`copied to ${dir} (key id ${id}); the legacy file was left untouched`);
} else { console.error('usage: eforms-vault-key.ts status|copy-legacy'); process.exit(2); }
